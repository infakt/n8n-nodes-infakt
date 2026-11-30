import type { IExecuteFunctions } from 'n8n-workflow';
import { getAsyncTaskStatus, settleAsyncTask, submitAsyncTask, taskReference } from '../nodes/InFakt/asyncTask';

const BASE = 'https://api.sandbox-infakt.pl/api/v3';
const OPTS = { entityLabel: 'Invoice', scopes: 'api:invoices:write' };

function ctx(http: jest.Mock, params: Record<string, unknown> = {}): IExecuteFunctions {
	return {
		getNodeParameter: jest.fn((name: string, _i: number, fallback?: unknown) => (name in params ? params[name] : fallback)),
		getNode: jest.fn(() => ({ name: 'inFakt' })),
		helpers: { httpRequestWithAuthentication: http },
	} as unknown as IExecuteFunctions;
}

describe('taskReference', () => {
	it('takes the reference under any of the keys inFakt uses', () => {
		expect(taskReference({ invoice_task_reference_number: 'a' })).toBe('a');
		expect(taskReference({ reference_number: 'b' })).toBe('b');
		expect(taskReference({ ref: 'c' })).toBe('c');
		expect(taskReference({ invoice_task_reference_number: '' })).toBeUndefined();
	});
});

describe('submitAsyncTask', () => {
	const poll = { baseUrl: BASE, endpoint: 'invoices', wait: true };

	it('posts the task and polls its status until it is done', async () => {
		const http = jest
			.fn()
			.mockResolvedValueOnce({ invoice_task_reference_number: 'r1' })
			.mockResolvedValueOnce({ processing_code: 200, invoice_uuid: 'u1' });
		const result = await submitAsyncTask(ctx(http), `${BASE}/async/invoices.json`, { invoice: {} }, poll);
		expect(result).toEqual({ processing_code: 200, invoice_uuid: 'u1' });
		expect(http.mock.calls[0][1]).toMatchObject({ method: 'POST', url: `${BASE}/async/invoices.json` });
		expect(http.mock.calls[1][1]).toMatchObject({ method: 'GET', url: `${BASE}/async/invoices/status/r1.json` });
	});

	it('returns the queued task without polling when not asked to wait', async () => {
		const http = jest.fn().mockResolvedValueOnce({ invoice_task_reference_number: 'r1' });
		await submitAsyncTask(ctx(http), `${BASE}/async/invoices.json`, {}, { ...poll, wait: false });
		expect(http).toHaveBeenCalledTimes(1);
	});

	it('reads an empty answer as {} and does not poll without a reference', async () => {
		const http = jest.fn().mockResolvedValueOnce('');
		expect(await submitAsyncTask(ctx(http), `${BASE}/x/paid.json`, {}, poll)).toEqual({});
		expect(http).toHaveBeenCalledTimes(1);
	});
});

describe('settleAsyncTask', () => {
	it('fails the node on a refused task, waited for or not', async () => {
		const refused = { processing_code: 422, invoice_errors: { client_id: ['Proszę wybrać klienta.'] } };
		await expect(settleAsyncTask(ctx(jest.fn()), refused, false, OPTS, `${BASE}/invoices`)).rejects.toThrow();
	});

	it('reads the finished document back after a wait', async () => {
		const http = jest.fn().mockResolvedValueOnce({ uuid: 'u1', number: 'FV 1/2026' });
		const result = await settleAsyncTask(ctx(http), { processing_code: 200, invoice_uuid: 'u1' }, true, OPTS, `${BASE}/invoices`);
		expect(result).toMatchObject({ number: 'FV 1/2026', invoice_uuid: 'u1', processing_code: 200 });
		expect(http.mock.calls[0][1]).toMatchObject({ url: `${BASE}/invoices/u1.json` });
	});
});

describe('getAsyncTaskStatus', () => {
	it('requires a reference', async () => {
		await expect(getAsyncTaskStatus(ctx(jest.fn()), 0, BASE, 'invoices', jest.fn() as never)).rejects.toThrow(
			'Async Reference is required.',
		);
	});

	it('reports a refused task without failing', async () => {
		const status = { processing_code: 422, invoice_errors: { base: ['x'] } };
		const http = jest.fn().mockResolvedValueOnce(status);
		const result = await getAsyncTaskStatus(ctx(http, { asyncReference: ' r1 ' }), 0, BASE, 'invoices', jest.fn() as never);
		expect(result).toEqual(status);
		expect(http.mock.calls[0][1]).toMatchObject({ url: `${BASE}/async/invoices/status/r1.json` });
	});
});
