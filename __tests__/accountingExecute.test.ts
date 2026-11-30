/* eslint-disable @typescript-eslint/no-explicit-any */
import { executeAccountingOperation } from '../nodes/InFakt/AccountingExecute';
import type { IExecuteFunctions } from 'n8n-workflow';

function mockCtx(params: Record<string, unknown>, httpImpl: jest.Mock) {
	return {
		getNodeParameter: (name: string, _i: number, fallback?: unknown) =>
			name in params ? params[name] : fallback,
		getNode: () => ({ name: 'inFakt' }),
		helpers: { httpRequestWithAuthentication: httpImpl },
	} as unknown as IExecuteFunctions;
}

const BASE = 'https://api.infakt.pl/api/v3';

describe('accounting — list', () => {
	it('lists JPK V7 files with Return All across pages', async () => {
		const page = (n: number) => ({ entities: Array.from({ length: n }, (_, i) => ({ id: i })) });
		const http = jest.fn().mockResolvedValueOnce(page(100)).mockResolvedValueOnce(page(7));
		const ctx = mockCtx({ returnAll: true, limit: 50 }, http);
		const res = (await executeAccountingOperation.call(ctx, 'jpkV7', 'list', 0, BASE)) as any[];
		expect(res).toHaveLength(107);
		expect(http.mock.calls[0][1].url).toBe(`${BASE}/saf_v7_files.json`);
	});

	it('routes incomeTax list to /income_taxes.json and passes order', async () => {
		const http = jest.fn().mockResolvedValue({ entities: [] });
		const ctx = mockCtx({ returnAll: false, limit: 50, order: 'period desc' }, http);
		await executeAccountingOperation.call(ctx, 'incomeTax', 'list', 0, BASE);
		expect(http.mock.calls[0][1].url).toBe(`${BASE}/income_taxes.json`);
		expect(http.mock.calls[0][1].qs.order).toBe('period desc');
	});
});

describe('accounting — get', () => {
	it('GETs /insurance_fees/{id}.json', async () => {
		const http = jest.fn().mockResolvedValue({ id: 42, paid: false });
		const ctx = mockCtx({ recordId: '42' }, http);
		const res = await executeAccountingOperation.call(ctx, 'zus', 'get', 0, BASE);
		expect(res).toEqual({ id: 42, paid: false });
		expect(http.mock.calls[0][1].url).toBe(`${BASE}/insurance_fees/42.json`);
		expect(http.mock.calls[0][1].method).toBe('GET');
	});

	it('throws when recordId is missing', async () => {
		const ctx = mockCtx({ recordId: '' }, jest.fn());
		await expect(executeAccountingOperation.call(ctx, 'zus', 'get', 0, BASE)).rejects.toThrow(/Record ID is required/);
	});
});

describe('accounting — markPaid', () => {
	it('POSTs /saf_v7_files/{id}/paid.json and returns the response body', async () => {
		const http = jest.fn().mockResolvedValue({ id: 9, paid: true });
		const ctx = mockCtx({ recordId: '9' }, http);
		const res = await executeAccountingOperation.call(ctx, 'jpkV7', 'markPaid', 0, BASE);
		expect(res).toEqual({ id: 9, paid: true });
		expect(http.mock.calls[0][1].method).toBe('POST');
		expect(http.mock.calls[0][1].url).toBe(`${BASE}/saf_v7_files/9/paid.json`);
	});

	it('falls back to a synthetic body when the API returns nothing', async () => {
		const http = jest.fn().mockResolvedValue('');
		const ctx = mockCtx({ recordId: '9' }, http);
		const res = (await executeAccountingOperation.call(ctx, 'jpkV7', 'markPaid', 0, BASE)) as any;
		expect(res).toEqual({ recordId: '9', markedPaid: true });
	});

	it('throws when recordId is missing', async () => {
		const ctx = mockCtx({ recordId: '' }, jest.fn());
		await expect(executeAccountingOperation.call(ctx, 'jpkV7', 'markPaid', 0, BASE)).rejects.toThrow(/Record ID is required/);
	});
});

describe('accounting — unknown operation', () => {
	it('throws on an unknown operation', async () => {
		const ctx = mockCtx({}, jest.fn());
		await expect(executeAccountingOperation.call(ctx, 'zus', 'bogus', 0, BASE)).rejects.toThrow(/Unknown accounting operation/);
	});
});

describe('accounting — parameters fed by expressions', () => {
	it('accepts a numeric Record ID', async () => {
		const http = jest.fn().mockResolvedValue({ id: 77 });
		const ctx = mockCtx({ recordId: 77 }, http);
		await executeAccountingOperation.call(ctx, 'incomeTax', 'get', 0, BASE);
		expect(http.mock.calls[0][1].url).toBe(`${BASE}/income_taxes/77.json`);
	});

	it('still reports the missing field when Record ID is null', async () => {
		const ctx = mockCtx({ recordId: null }, jest.fn());
		await expect(executeAccountingOperation.call(ctx, 'zus', 'get', 0, BASE)).rejects.toThrow(/Record ID is required/);
	});
});
