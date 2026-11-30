import { NodeApiError } from 'n8n-workflow';
import type { IExecuteFunctions, INode } from 'n8n-workflow';
import { infaktRequest, isRetryableFor, isRetryableNetworkError } from '../nodes/InFakt/http';

// n8n's httpRequestWithAuthentication wraps every failure in a NodeApiError. These tests build
// the wrapper the way n8n does, from an error shaped like axios's, instead of a plain object.

const URL_X = 'https://api.infakt.pl/api/v3/clients.json';
const node = { name: 'inFakt', type: 'inFakt', typeVersion: 1, position: [0, 0], parameters: {} } as unknown as INode;

class AxiosError extends Error {
	constructor(
		message: string,
		public code?: string,
		public response?: { status: number; headers: Record<string, string>; data?: unknown },
	) {
		super(message);
	}
}

function wrapped(message: string, code?: string, response?: AxiosError['response']): NodeApiError {
	return new NodeApiError(node, new AxiosError(message, code, response) as never);
}

function mockCtx(impl: jest.Mock) {
	return { helpers: { httpRequestWithAuthentication: impl } } as unknown as IExecuteFunctions;
}

describe('errors as n8n wraps them', () => {
	beforeEach(() => jest.useFakeTimers());
	afterEach(() => jest.useRealTimers());

	it('sees a reset connection behind the NodeApiError', () => {
		const error = wrapped('socket hang up', 'ECONNRESET');
		// n8n files the socket's code where an HTTP status would go.
		expect(error.httpCode).toBe('ECONNRESET');
		expect(isRetryableNetworkError(error)).toBe(true);
		expect(isRetryableFor('GET', error)).toBe(true);
	});

	it('still does not resend a POST whose connection reset after it was sent', () => {
		expect(isRetryableFor('POST', wrapped('socket hang up', 'ECONNRESET'))).toBe(false);
	});

	it('resends a POST that never left the machine', () => {
		expect(isRetryableFor('POST', wrapped('connect ECONNREFUSED', 'ECONNREFUSED'))).toBe(true);
	});

	it('leaves an HTTP response error to the status rules', () => {
		const error = wrapped('Request failed with status code 404', 'ERR_BAD_REQUEST', { status: 404, headers: {} });
		expect(error.httpCode).toBe('404');
		expect(isRetryableNetworkError(error)).toBe(false);
		expect(isRetryableFor('GET', error)).toBe(false);
	});

	it('retries a GET after a reset connection', async () => {
		const call = jest.fn().mockRejectedValueOnce(wrapped('socket hang up', 'ECONNRESET')).mockResolvedValueOnce({ ok: true });
		const p = infaktRequest(mockCtx(call), { method: 'GET', url: URL_X, json: true });
		await jest.runAllTimersAsync();
		await expect(p).resolves.toEqual({ ok: true });
		expect(call).toHaveBeenCalledTimes(2);
	});

	it('reads Retry-After from the wrapped response', async () => {
		const limited = wrapped('Request failed with status code 429', 'ERR_BAD_REQUEST', {
			status: 429,
			headers: { 'retry-after': '3' },
		});
		const call = jest.fn().mockRejectedValueOnce(limited).mockResolvedValueOnce({ ok: true });
		const p = infaktRequest(mockCtx(call), { method: 'GET', url: URL_X, json: true });
		await jest.advanceTimersByTimeAsync(2900);
		expect(call).toHaveBeenCalledTimes(1);
		await jest.advanceTimersByTimeAsync(200);
		await expect(p).resolves.toEqual({ ok: true });
		expect(call).toHaveBeenCalledTimes(2);
	});

	it('fails at once when the wrapped Retry-After asks for too long a wait', async () => {
		const limited = wrapped('Request failed with status code 429', 'ERR_BAD_REQUEST', {
			status: 429,
			headers: { 'retry-after': '3600' },
		});
		const call = jest.fn().mockRejectedValue(limited);
		await expect(infaktRequest(mockCtx(call), { method: 'GET', url: URL_X, json: true })).rejects.toBe(limited);
		expect(call).toHaveBeenCalledTimes(1);
	});
});
