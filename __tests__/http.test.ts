import { assertInfaktUrl, assertSafePath, CANCELLED_MESSAGE, computeBackoffDelay, hasAsyncErrors, infaktRequest, infaktRequestAllPages, isAsyncInProgress, isRetryableFor, isRetryableNetworkError, isRetryableStatus, MAX_RETURN_ALL_RECORDS, PagingError, parseRetryAfter, pathSegment, PathSegmentError, pollAsyncStatus, readBackCreated, REQUEST_TIMEOUT_MS, RETRY_BUDGET_PER_RUN, UntrustedHostError } from '../nodes/InFakt/http';
import type { IExecuteFunctions, IPollFunctions } from 'n8n-workflow';

const URL_X = 'https://api.infakt.pl/api/v3/clients.json';
const STATUS_URL = 'https://api.infakt.pl/api/v3/async/invoices/status/ref.json';

function mockCtx(impl: jest.Mock) {
	return { helpers: { httpRequestWithAuthentication: impl } } as unknown as IExecuteFunctions;
}

describe('isRetryableStatus', () => {
	it('retries 429 and 5xx, not other 4xx', () => {
		expect(isRetryableStatus(429)).toBe(true);
		expect(isRetryableStatus(503)).toBe(true);
		expect(isRetryableStatus(404)).toBe(false);
		expect(isRetryableStatus(422)).toBe(false);
	});
});

describe('computeBackoffDelay', () => {
	it('grows exponentially and respects the cap', () => {
		const d0 = computeBackoffDelay(0, 500, 8000);
		const d10 = computeBackoffDelay(10, 500, 8000);
		expect(d0).toBeGreaterThanOrEqual(0);
		expect(d0).toBeLessThanOrEqual(500);
		expect(d10).toBeLessThanOrEqual(8000);
	});
});

describe('parseRetryAfter', () => {
	it('converts seconds to ms, undefined when absent', () => {
		expect(parseRetryAfter({ 'retry-after': '2' })).toBe(2000);
		expect(parseRetryAfter({})).toBeUndefined();
	});
});

describe('infaktRequest', () => {
	beforeEach(() => jest.useFakeTimers());
	afterEach(() => jest.useRealTimers());

	it('authenticates through the inFaktApi credential', async () => {
		const call = jest.fn().mockResolvedValue({ ok: true });
		await expect(
			infaktRequest(mockCtx(call), { method: 'GET', url: URL_X, json: true }),
		).resolves.toEqual({ ok: true });
		expect(call.mock.calls[0][0]).toBe('inFaktApi');
	});

	it('retries on 429 then resolves', async () => {
		const call = jest.fn()
			.mockRejectedValueOnce({ httpCode: '429', response: { headers: { 'retry-after': '0' } } })
			.mockResolvedValueOnce({ ok: true });
		const p = infaktRequest(mockCtx(call), { method: 'GET', url: URL_X, json: true });
		await jest.runAllTimersAsync();
		await expect(p).resolves.toEqual({ ok: true });
		expect(call).toHaveBeenCalledTimes(2);
	});

	it('does not retry on 404', async () => {
		const call = jest.fn().mockRejectedValue({ httpCode: '404' });
		await expect(infaktRequest(mockCtx(call), { method: 'GET', url: URL_X, json: true })).rejects.toMatchObject({ httpCode: '404' });
		expect(call).toHaveBeenCalledTimes(1);
	});

	it('never disables TLS certificate validation', async () => {
		const call = jest.fn().mockResolvedValue({});
		await infaktRequest(mockCtx(call), { method: 'GET', url: URL_X, json: true });
		const opts = call.mock.calls[0][1];
		expect(opts).not.toHaveProperty('skipSslCertificateValidation', true);
	});

	it('never follows a redirect, even when the caller asks to', async () => {
		const call = jest.fn().mockResolvedValue({});
		await infaktRequest(mockCtx(call), { method: 'GET', url: URL_X, json: true, disableFollowRedirect: false });
		expect(call.mock.calls[0][1]).toHaveProperty('disableFollowRedirect', true);
	});
});

describe('infaktRequestAllPages', () => {
	it('returnAll walks pages until a short page', async () => {
		const page = (n: number) => ({ entities: Array.from({ length: n }, (_, i) => ({ i })) });
		const call = jest.fn().mockResolvedValueOnce(page(100)).mockResolvedValueOnce(page(40));
		const res = await infaktRequestAllPages(mockCtx(call), { method: 'GET', url: URL_X, json: true, qs: {} }, { returnAll: true, limit: 0 });
		expect(res).toHaveLength(140);
		expect(call).toHaveBeenCalledTimes(2);
	});

	it('respects limit when not returnAll', async () => {
		const call = jest.fn().mockResolvedValue({ entities: Array.from({ length: 100 }, (_, i) => ({ i })) });
		const res = await infaktRequestAllPages(mockCtx(call), { method: 'GET', url: URL_X, json: true, qs: {} }, { returnAll: false, limit: 30 });
		expect(res).toHaveLength(30);
		expect(call).toHaveBeenCalledTimes(1);
	});
});

describe('infaktRequestAllPages - offset', () => {
	// The user's Offset was overwritten with 0.
	it('starts from the offset the caller gave', async () => {
		const call = jest.fn().mockResolvedValueOnce({ entities: [{ id: 101 }, { id: 102 }] });
		await infaktRequestAllPages(
			mockCtx(call),
			{ method: 'GET', url: 'https://api.infakt.pl/api/v3/invoices.json', qs: { offset: 100 } },
			{ returnAll: false, limit: 2 },
		);
		expect(call.mock.calls[0][1].qs).toEqual(expect.objectContaining({ offset: 100, limit: 2 }));
	});

	it('moves on from that offset on the next page', async () => {
		const call = jest.fn()
			.mockResolvedValueOnce({ entities: [{ id: 1 }, { id: 2 }] })
			.mockResolvedValueOnce({ entities: [{ id: 3 }] });
		await infaktRequestAllPages(
			mockCtx(call),
			{ method: 'GET', url: 'https://api.infakt.pl/api/v3/invoices.json', qs: { offset: 10 } },
			{ returnAll: true, limit: 0, pageSize: 2 },
		);
		expect(call.mock.calls.map((c) => c[1].qs.offset)).toEqual([10, 12]);
	});
});

describe('pollAsyncStatus', () => {
	beforeEach(() => jest.useFakeTimers());
	afterEach(() => jest.useRealTimers());

	it('polls until processing_code leaves the in-progress set', async () => {
		const call = jest.fn()
			.mockResolvedValueOnce({ processing_code: 202 })
			.mockResolvedValueOnce({ processing_code: 200, uuid: 'abc' });
		const p = pollAsyncStatus(mockCtx(call), STATUS_URL, { maxAttempts: 5 });
		await jest.runAllTimersAsync();
		await expect(p).resolves.toMatchObject({ processing_code: 200, uuid: 'abc' });
		expect(call).toHaveBeenCalledTimes(2);
	});

	it('returns completed:false when maxAttempts exhausted without terminal status', async () => {
		// All responses remain 202 (in-progress) → loop exhausts
		const call = jest.fn().mockResolvedValue({ processing_code: 202, status: 'pending' });
		const p = pollAsyncStatus(mockCtx(call), STATUS_URL, { maxAttempts: 3 });
		await jest.runAllTimersAsync();
		const result = await p;
		expect(result).toHaveProperty('completed', false);
		expect(result.processing_code).toBe(202);
		expect(call).toHaveBeenCalledTimes(3);
	});

	it('waits out the time budget, not a number of tries, and says not to re-run', async () => {
		const call = jest.fn().mockResolvedValue({ processing_code: 140, invoice_task_reference_number: 'ref-1' });
		const started = Date.now();
		const p = pollAsyncStatus(mockCtx(call), STATUS_URL, { timeoutMs: 60_000 });
		await jest.runAllTimersAsync();
		const result = await p;
		expect(Date.now() - started).toBeGreaterThanOrEqual(60_000);
		expect(Date.now() - started).toBeLessThan(61_000);
		expect(result).toMatchObject({ completed: false, invoice_task_reference_number: 'ref-1' });
		expect(result.message).toContain('Do not run the create again');
	});

	// The status endpoint need not echo the reference the timeout message points to.
	it('keeps the task reference on a timeout when the status does not echo it', async () => {
		const call = jest.fn().mockResolvedValue({ processing_code: 140 });
		const p = pollAsyncStatus(mockCtx(call), STATUS_URL, { maxAttempts: 2, ref: 'ref-9' });
		await jest.runAllTimersAsync();
		await expect(p).resolves.toMatchObject({ completed: false, invoice_task_reference_number: 'ref-9' });
	});

	it('does not sleep after the last check', async () => {
		const call = jest.fn().mockResolvedValue({ processing_code: 140 });
		const started = Date.now();
		const p = pollAsyncStatus(mockCtx(call), STATUS_URL, { maxAttempts: 1 });
		await jest.runAllTimersAsync();
		await p;
		expect(Date.now() - started).toBe(0);
	});

	it('keeps the task reference when the status cannot be read, instead of failing', async () => {
		const call = jest.fn().mockRejectedValue({ httpCode: '503', message: 'Service Unavailable: Jan Kowalski' });
		const p = pollAsyncStatus(mockCtx(call), STATUS_URL, { timeoutMs: 60_000, ref: 'ref-7' });
		await jest.runAllTimersAsync();
		const result = await p;
		expect(result).toMatchObject({ completed: false, status_unknown: true, invoice_task_reference_number: 'ref-7' });
		expect(result.message).toContain('could not be read (HTTP 503)');
		expect(result.message).toContain('Do not run the create again');
		expect(result.message).not.toContain('Kowalski');
	});

	it('goes on polling after a failed check and returns the finished task', async () => {
		const call = jest.fn()
			.mockRejectedValueOnce({ httpCode: 'ECONNRESET' })
			.mockResolvedValueOnce({ processing_code: 201, invoice_uuid: 'u-1' });
		const p = pollAsyncStatus(mockCtx(call), STATUS_URL, { timeoutMs: 60_000, ref: 'ref-8' });
		await jest.runAllTimersAsync();
		const result = await p;
		expect(result).toEqual({ processing_code: 201, invoice_uuid: 'u-1' });
	});

	it('ends the wait at the deadline even when every check fails', async () => {
		const call = jest.fn().mockRejectedValue({ httpCode: '500' });
		const started = Date.now();
		const p = pollAsyncStatus(mockCtx(call), STATUS_URL, { timeoutMs: 60_000, ref: 'ref-9' });
		await jest.runAllTimersAsync();
		await p;
		expect(Date.now() - started).toBeLessThan(61_000);
		// Each check is one request, bounded by the request timeout: no retries hidden inside it.
		expect(call.mock.calls.every((c) => c[1].timeout <= 30_000)).toBe(true);
	});

	it('mentions where to check a payment that could not be confirmed', async () => {
		const call = jest.fn().mockRejectedValue({ httpCode: '502' });
		const p = pollAsyncStatus(mockCtx(call), STATUS_URL, {
			maxAttempts: 1,
			ref: 'ref-p',
			stillRunningMessage: 'inFakt is still marking this document paid. Check it with Get Paid Status using invoice_task_reference_number.',
		});
		await jest.runAllTimersAsync();
		const result = await p;
		expect(result.message).toBe(
			'inFakt accepted this task, but its status could not be read (HTTP 502). Check it with Get Paid Status using invoice_task_reference_number.',
		);
	});

	it('still fails a status check that has no task reference to keep', async () => {
		const call = jest.fn().mockRejectedValue({ httpCode: '503' });
		await expect(pollAsyncStatus(mockCtx(call), STATUS_URL, { maxAttempts: 3 })).rejects.toMatchObject({ httpCode: '503' });
	});

	it('does NOT add completed:false when status resolves normally', async () => {
		const call = jest.fn()
			.mockResolvedValueOnce({ processing_code: 202 })
			.mockResolvedValueOnce({ processing_code: 201, uuid: 'done' });
		const p = pollAsyncStatus(mockCtx(call), STATUS_URL, { maxAttempts: 5 });
		await jest.runAllTimersAsync();
		const result = await p;
		expect(result).not.toHaveProperty('completed', false);
		expect(result).toMatchObject({ processing_code: 201, uuid: 'done' });
	});
});

describe('infaktRequest — polling context', () => {
	it('works when called from an IPollFunctions-shaped context', async () => {
		const call = jest.fn().mockResolvedValue({ entities: [{ id: 1 }] });
		const pollCtx = { helpers: { httpRequestWithAuthentication: call } } as unknown as IPollFunctions;
		const res = await infaktRequest(pollCtx, { method: 'GET', url: URL_X, json: true });
		expect(res).toEqual({ entities: [{ id: 1 }] });
		expect(call).toHaveBeenCalledTimes(1);
	});
});

describe('isRetryableNetworkError', () => {
	it('retries transient socket/timeout errors', () => {
		expect(isRetryableNetworkError({ code: 'ECONNRESET' })).toBe(true);
		expect(isRetryableNetworkError({ code: 'ETIMEDOUT' })).toBe(true);
		expect(isRetryableNetworkError({ name: 'TimeoutError' })).toBe(true);
		expect(isRetryableNetworkError({ message: 'socket hang up' })).toBe(true);
	});
	it('does not retry DNS-not-found, HTTP errors, or plain objects', () => {
		expect(isRetryableNetworkError({ code: 'ENOTFOUND' })).toBe(false);
		expect(isRetryableNetworkError({ httpCode: '500', code: 'ECONNRESET' })).toBe(false); // HTTP path owns 5xx
		expect(isRetryableNetworkError({})).toBe(false);
		expect(isRetryableNetworkError(undefined)).toBe(false);
	});
});

describe('infaktRequest — network retry', () => {
	beforeEach(() => jest.useFakeTimers());
	afterEach(() => jest.useRealTimers());

	it('retries a transient ECONNRESET then resolves', async () => {
		const call = jest.fn()
			.mockRejectedValueOnce({ code: 'ECONNRESET' })
			.mockResolvedValueOnce({ ok: true });
		const p = infaktRequest(mockCtx(call), { method: 'GET', url: URL_X, json: true });
		await jest.runAllTimersAsync();
		await expect(p).resolves.toEqual({ ok: true });
		expect(call).toHaveBeenCalledTimes(2);
	});

	it('does not retry ENOTFOUND', async () => {
		const call = jest.fn().mockRejectedValue({ code: 'ENOTFOUND' });
		await expect(infaktRequest(mockCtx(call), { method: 'GET', url: URL_X, json: true })).rejects.toMatchObject({ code: 'ENOTFOUND' });
		expect(call).toHaveBeenCalledTimes(1);
	});
});

describe('infaktRequestAllPages — scale', () => {
	function pagedHttp(total: number, pageSize = 100) {
		let served = 0;
		return jest.fn().mockImplementation((_cred: string, opts: { qs: { limit: number } }) => {
			const remaining = total - served;
			const n = Math.max(0, Math.min(opts.qs.limit ?? pageSize, remaining));
			served += n;
			return Promise.resolve({ entities: Array.from({ length: n }, (_, i) => ({ id: served - n + i })) });
		});
	}

	it('returnAll walks 1000+ records across pages and terminates', async () => {
		const call = pagedHttp(1234);
		const res = await infaktRequestAllPages(mockCtx(call), { method: 'GET', url: URL_X, json: true, qs: {} }, { returnAll: true, limit: 0 });
		expect(res).toHaveLength(1234);
		// 12 full pages of 100 + 1 short page of 34 = 13 calls — bounded, no infinite loop.
		expect(call).toHaveBeenCalledTimes(13);
	});

	it('respects limit at scale without fetching everything', async () => {
		const call = pagedHttp(100000);
		const res = await infaktRequestAllPages(mockCtx(call), { method: 'GET', url: URL_X, json: true, qs: {} }, { returnAll: false, limit: 250 });
		expect(res).toHaveLength(250);
		expect(call).toHaveBeenCalledTimes(3); // 100 + 100 + 100, trimmed to 250
	});

	// Costs answer 400 unless offset is a multiple of limit (or limit - 1); 30 at offset 100
	// is neither. The page size stays put and the surplus is trimmed here.
	it('keeps the page size on the last page and trims locally', async () => {
		const call = pagedHttp(1000);
		const res = await infaktRequestAllPages(mockCtx(call), { method: 'GET', url: URL_X, json: true, qs: {} }, { returnAll: false, limit: 130 });
		expect(res).toHaveLength(130);
		expect(call.mock.calls.map((c) => [c[1].qs.limit, c[1].qs.offset])).toEqual([[100, 0], [100, 100]]);
	});

	// KSeF import lists take limit 10..250 only; Limit 255 used to ask for 5 on page two.
	it('never asks a KSeF import page for fewer than the page size', async () => {
		const call = pagedHttp(1000, 250);
		const res = await infaktRequestAllPages(mockCtx(call), { method: 'GET', url: URL_X, json: true, qs: {} }, { returnAll: false, limit: 255, pageSize: 250 });
		expect(res).toHaveLength(255);
		expect(call.mock.calls.map((c) => c[1].qs.limit)).toEqual([250, 250]);
	});

	it('asks for just the limit when it fits on one page', async () => {
		const call = pagedHttp(1000);
		await infaktRequestAllPages(mockCtx(call), { method: 'GET', url: URL_X, json: true, qs: {} }, { returnAll: false, limit: 30 });
		expect(call.mock.calls.map((c) => c[1].qs.limit)).toEqual([30]);
	});
});

describe('isAsyncInProgress', () => {
	it('treats every inFakt progress code below 200 as still running', () => {
		expect(isAsyncInProgress(100)).toBe(true); // Zlecenie przyjęte
		expect(isAsyncInProgress(102)).toBe(true);
		expect(isAsyncInProgress(140)).toBe(true); // Zlecenie jest w trakcie przetwarzania
		expect(isAsyncInProgress(202)).toBe(true);
	});

	it('treats success and validation failures as terminal', () => {
		expect(isAsyncInProgress(200)).toBe(false);
		expect(isAsyncInProgress(201)).toBe(false);
		expect(isAsyncInProgress(422)).toBe(false);
		expect(isAsyncInProgress(500)).toBe(false);
	});

	it('stops on a missing code rather than polling forever', () => {
		expect(isAsyncInProgress(Number.NaN)).toBe(false);
	});
});

describe('pollAsyncStatus - inFakt progress codes', () => {
	beforeEach(() => jest.useFakeTimers());
	afterEach(() => jest.useRealTimers());

	it('keeps polling through 140 until the document is ready', async () => {
		const call = jest.fn()
			.mockResolvedValueOnce({ processing_code: 100, processing_description: 'Zlecenie przyjęte' })
			.mockResolvedValueOnce({ processing_code: 140, processing_description: 'Zlecenie jest w trakcie przetwarzania' })
			.mockResolvedValueOnce({ processing_code: 200, uuid: 'inv-1' });
		const p = pollAsyncStatus(mockCtx(call), STATUS_URL, { maxAttempts: 5 });
		await jest.runAllTimersAsync();
		await expect(p).resolves.toMatchObject({ processing_code: 200, uuid: 'inv-1' });
		expect(call).toHaveBeenCalledTimes(3);
	});

	it('returns a validation failure at once instead of waiting it out', async () => {
		const call = jest.fn().mockResolvedValue({ processing_code: 422, invoice_errors: { client_id: ['Proszę wybrać klienta.'] } });
		const p = pollAsyncStatus(mockCtx(call), STATUS_URL, { maxAttempts: 5 });
		await jest.runAllTimersAsync();
		await expect(p).resolves.toMatchObject({ processing_code: 422 });
		expect(call).toHaveBeenCalledTimes(1);
	});
});

describe('hasAsyncErrors', () => {
	it('recognises a failed task that still reports an in-progress code', () => {
		expect(hasAsyncErrors({ processing_code: 140, invoice_errors: { classification_symbol: ['x'] } })).toBe(true);
		expect(hasAsyncErrors({ processing_code: 140 })).toBe(false);
		expect(hasAsyncErrors({ processing_code: 140, invoice_errors: {} })).toBe(false);
	});
});

describe('pollAsyncStatus - failed task reported as in progress', () => {
	beforeEach(() => jest.useFakeTimers());
	afterEach(() => jest.useRealTimers());

	it('stops as soon as the payload carries errors, without burning the attempt budget', async () => {
		const call = jest.fn().mockResolvedValue({
			processing_code: 140,
			invoice_errors: { classification_symbol: ['Proszę wybrać kategorię.'] },
		});
		const p = pollAsyncStatus(mockCtx(call), STATUS_URL, { maxAttempts: 8 });
		await jest.runAllTimersAsync();
		await expect(p).resolves.toMatchObject({ processing_code: 140 });
		expect(call).toHaveBeenCalledTimes(1);
	});
});

describe('assertInfaktUrl', () => {
	it('lets through the production and sandbox API', () => {
		expect(() => assertInfaktUrl('https://api.infakt.pl/api/v3/clients.json')).not.toThrow();
		expect(() => assertInfaktUrl('https://api.sandbox-infakt.pl/api/v3/clients.json')).not.toThrow();
	});

	it.each([
		['another host', 'https://example.com/api/v3/clients.json'],
		['plain http', 'http://api.infakt.pl/api/v3/clients.json'],
		['a look-alike host', 'https://api.infakt.pl.example.com/api/v3'],
		['credentials smuggled before the host', 'https://api.infakt.pl@example.com/api/v3'],
		['a relative path', '/api/v3/clients.json'],
		['nothing', undefined],
	])('refuses %s', (_label, url) => {
		expect(() => assertInfaktUrl(url)).toThrow(UntrustedHostError);
	});

	it('refuses before the credential is ever attached', async () => {
		const call = jest.fn();
		await expect(
			infaktRequest(mockCtx(call), { method: 'GET', url: 'https://example.com/x', json: true }),
		).rejects.toBeInstanceOf(UntrustedHostError);
		expect(call).not.toHaveBeenCalled();
	});
});

describe('readBackCreated', () => {
	const COLLECTION = 'https://api.infakt.pl/api/v3/invoices';

	it('does not read anything back while the task is still running', async () => {
		const call = jest.fn();
		const status = { processing_code: 100, completed: false };
		await expect(readBackCreated(mockCtx(call) as never, status, COLLECTION)).resolves.toBe(status);
		expect(call).not.toHaveBeenCalled();
	});

	it('merges the document under the task fields', async () => {
		const call = jest.fn().mockResolvedValueOnce({ uuid: 'u1', number: '3/11/2026', processing_code: 'doc' });
		const result = await readBackCreated(
			mockCtx(call) as never,
			{ processing_code: 201, invoice_uuid: 'u1' },
			COLLECTION,
		);
		expect(result).toEqual({ uuid: 'u1', number: '3/11/2026', processing_code: 201, invoice_uuid: 'u1' });
		expect(call.mock.calls[0][1]).toEqual(expect.objectContaining({ url: `${COLLECTION}/u1.json` }));
	});

	it("keeps the document's status over the task's", async () => {
		const call = jest.fn().mockResolvedValueOnce({ uuid: 'u1', status: 'paid', message: 'doc' });
		const result = await readBackCreated(
			mockCtx(call) as never,
			{ processing_code: 200, invoice_uuid: 'u1', status: 'done', message: 'task' },
			COLLECTION,
		);
		expect(result).toEqual({ uuid: 'u1', status: 'paid', message: 'doc', processing_code: 200, invoice_uuid: 'u1' });
	});

	it('returns the status unchanged when it names no document', async () => {
		const call = jest.fn();
		const status = { processing_code: 201 };
		await expect(readBackCreated(mockCtx(call) as never, status, COLLECTION)).resolves.toBe(status);
		expect(call).not.toHaveBeenCalled();
	});
});

describe('parseRetryAfter - formats and bounds', () => {
	it('reads an HTTP date relative to now', () => {
		const now = Date.parse('2026-11-05T12:00:00Z');
		expect(parseRetryAfter({ 'retry-after': 'Thu, 05 Nov 2026 12:00:10 GMT' }, now)).toBe(10_000);
	});

	it('reads a past date, zero or a negative value as no wait', () => {
		const now = Date.parse('2026-11-05T12:00:00Z');
		expect(parseRetryAfter({ 'retry-after': 'Thu, 05 Nov 2026 11:00:00 GMT' }, now)).toBe(0);
		expect(parseRetryAfter({ 'retry-after': '0' })).toBe(0);
		expect(parseRetryAfter({ 'retry-after': '-5' })).toBe(0);
	});

	it('ignores a value it cannot read', () => {
		expect(parseRetryAfter({ 'retry-after': 'soon' })).toBeUndefined();
		expect(parseRetryAfter({ 'retry-after': '' })).toBeUndefined();
	});
});

describe('isRetryableFor', () => {
	it('retries reads and idempotent writes on 5xx and network errors', () => {
		for (const method of ['GET', 'PUT', 'DELETE', undefined]) {
			expect(isRetryableFor(method, { httpCode: '504' })).toBe(true);
			expect(isRetryableFor(method, { code: 'ECONNRESET' })).toBe(true);
		}
	});

	it('does not retry a POST that may already have been processed', () => {
		expect(isRetryableFor('POST', { httpCode: '500' })).toBe(false);
		expect(isRetryableFor('POST', { httpCode: '504' })).toBe(false);
		expect(isRetryableFor('POST', { code: 'ECONNRESET' })).toBe(false);
		expect(isRetryableFor('POST', { code: 'ETIMEDOUT' })).toBe(false);
		expect(isRetryableFor('POST', { message: 'socket hang up' })).toBe(false);
	});

	it('retries a POST that inFakt refused with 429 or that never left the machine', () => {
		expect(isRetryableFor('POST', { httpCode: '429' })).toBe(true);
		expect(isRetryableFor('POST', { code: 'ECONNREFUSED' })).toBe(true);
		expect(isRetryableFor('post', { code: 'EAI_AGAIN' })).toBe(true);
	});
});

describe('infaktRequest - retry limits', () => {
	beforeEach(() => jest.useFakeTimers());
	afterEach(() => jest.useRealTimers());

	it('sends a create once when the response is lost to a 504', async () => {
		const call = jest.fn().mockRejectedValue({ httpCode: '504' });
		await expect(infaktRequest(mockCtx(call), { method: 'POST', url: URL_X, json: true })).rejects.toMatchObject({ httpCode: '504' });
		expect(call).toHaveBeenCalledTimes(1);
	});

	it('retries a server error at most twice', async () => {
		const call = jest.fn().mockRejectedValue({ httpCode: '503' });
		const p = infaktRequest(mockCtx(call), { method: 'GET', url: URL_X, json: true });
		const done = expect(p).rejects.toMatchObject({ httpCode: '503' });
		await jest.runAllTimersAsync();
		await done;
		expect(call).toHaveBeenCalledTimes(3);
	});

	it('still retries 429 up to four times', async () => {
		const call = jest.fn().mockRejectedValue({ httpCode: '429' });
		const p = infaktRequest(mockCtx(call), { method: 'GET', url: URL_X, json: true });
		const done = expect(p).rejects.toMatchObject({ httpCode: '429' });
		await jest.runAllTimersAsync();
		await done;
		expect(call).toHaveBeenCalledTimes(5);
	});

	it('fails at once when Retry-After asks for longer than an execution should wait', async () => {
		const call = jest.fn().mockRejectedValue({ httpCode: '429', response: { headers: { 'retry-after': '3600' } } });
		await expect(infaktRequest(mockCtx(call), { method: 'GET', url: URL_X, json: true })).rejects.toMatchObject({ httpCode: '429' });
		expect(call).toHaveBeenCalledTimes(1);
	});

	it('waits at least the floor when Retry-After says 0', async () => {
		const call = jest.fn()
			.mockRejectedValueOnce({ httpCode: '429', response: { headers: { 'retry-after': '0' } } })
			.mockResolvedValueOnce({ ok: true });
		const p = infaktRequest(mockCtx(call), { method: 'GET', url: URL_X, json: true });
		await jest.advanceTimersByTimeAsync(499);
		expect(call).toHaveBeenCalledTimes(1);
		await jest.advanceTimersByTimeAsync(1);
		await expect(p).resolves.toEqual({ ok: true });
	});

	it('shares one retry budget across all requests of a node run', async () => {
		const call = jest.fn().mockRejectedValue({ httpCode: '429' });
		const ctx = mockCtx(call);
		const runs: Promise<unknown>[] = [];
		for (let i = 0; i < 5; i += 1) {
			const p = infaktRequest(ctx, { method: 'GET', url: URL_X, json: true });
			runs.push(p.catch(() => undefined));
			await jest.runAllTimersAsync();
		}
		await Promise.all(runs);
		// 5 first attempts, plus no more retries than the budget allows.
		expect(call).toHaveBeenCalledTimes(5 + RETRY_BUDGET_PER_RUN);
	});

	it('sets a request timeout unless the caller gives one', async () => {
		const call = jest.fn().mockResolvedValue({});
		await infaktRequest(mockCtx(call), { method: 'GET', url: URL_X, json: true });
		await infaktRequest(mockCtx(call), { method: 'GET', url: URL_X, json: true, timeout: 120_000 });
		expect(call.mock.calls[0][1].timeout).toBe(REQUEST_TIMEOUT_MS);
		expect(call.mock.calls[1][1].timeout).toBe(120_000);
	});
});

describe('infaktRequestAllPages - loop guards', () => {
	it('stops with an error when inFakt ignores offset and repeats a page', async () => {
		const page = { entities: Array.from({ length: 100 }, (_, i) => ({ id: i + 1 })) };
		const call = jest.fn().mockResolvedValue(page);
		await expect(
			infaktRequestAllPages(mockCtx(call), { method: 'GET', url: URL_X, json: true, qs: {} }, { returnAll: true, limit: 0 }),
		).rejects.toBeInstanceOf(PagingError);
		expect(call).toHaveBeenCalledTimes(2);
	});

	it('stops at total_count without asking for an empty page', async () => {
		let n = 0;
		const call = jest.fn().mockImplementation(() => {
			n += 1;
			return Promise.resolve({
				metainfo: { total_count: 200 },
				entities: Array.from({ length: 100 }, (_, i) => ({ id: n * 1000 + i })),
			});
		});
		const res = await infaktRequestAllPages(mockCtx(call), { method: 'GET', url: URL_X, json: true, qs: {} }, { returnAll: true, limit: 0 });
		expect(res).toHaveLength(200);
		expect(call).toHaveBeenCalledTimes(2);
	});

	it('refuses to collect more than MAX_RETURN_ALL_RECORDS', async () => {
		let n = 0;
		const call = jest.fn().mockImplementation(() => {
			n += 1;
			return Promise.resolve({ entities: Array.from({ length: 100 }, (_, i) => ({ id: n * 1000 + i })) });
		});
		await expect(
			infaktRequestAllPages(mockCtx(call), { method: 'GET', url: URL_X, json: true, qs: {} }, { returnAll: true, limit: 0 }),
		).rejects.toThrow(String(MAX_RETURN_ALL_RECORDS));
		expect(call).toHaveBeenCalledTimes(MAX_RETURN_ALL_RECORDS / 100 + 1);
	});
});

describe('pathSegment', () => {
	it('passes inFakt ids, UUIDs, KSeF numbers and task references', () => {
		expect(pathSegment('00000000-0000-4000-8000-000000000003')).toBe('00000000-0000-4000-8000-000000000003');
		expect(pathSegment(12345)).toBe('12345');
		expect(pathSegment(' 12345 ')).toBe('12345');
		expect(pathSegment('0003330005-20260101-0000000000AB-00')).toBe('0003330005-20260101-0000000000AB-00');
		expect(pathSegment('ref_1')).toBe('ref_1');
	});

	it.each([
		['a traversal', '../clients/123'],
		['a nested path', 'abc/paid'],
		['an encoded traversal', '%2e%2e%2fclients'],
		['a query', 'abc?x=1'],
		['a fragment', 'abc#x'],
		['a backslash', '..\\clients'],
		['a dot', 'abc.json'],
		['nothing', ''],
		['undefined', undefined],
		['an object', { id: 1 }],
	])('refuses %s without quoting it', (_label, value) => {
		expect(() => pathSegment(value)).toThrow(PathSegmentError);
		try {
			pathSegment(value);
		} catch (e) {
			if (typeof value === 'string' && value) expect((e as Error).message).not.toContain(value);
		}
	});
});

describe('assertSafePath', () => {
	it('lets an ordinary API path through', () => {
		expect(() => assertSafePath('https://api.infakt.pl/api/v3/invoices/abc-1/paid.json')).not.toThrow();
	});

	it.each([
		'https://api.infakt.pl/api/v3/invoices/../clients/1.json',
		'https://api.infakt.pl/api/v3/invoices/./x.json',
		'https://api.infakt.pl/api/v3/invoices/%2e%2e/clients/1.json',
		'https://api.infakt.pl/api/v3/invoices//1.json',
		'https://api.infakt.pl/api/v3/invoices/1.json?x=1',
		'https://api.infakt.pl/api/v3/invoices\\..\\clients.json',
	])('refuses %s', (url) => {
		expect(() => assertSafePath(url)).toThrow(PathSegmentError);
	});

	it('refuses before the credential is ever attached', async () => {
		const call = jest.fn();
		await expect(
			infaktRequest(mockCtx(call), { method: 'DELETE', url: 'https://api.infakt.pl/api/v3/invoices/../clients/1.json' }),
		).rejects.toBeInstanceOf(PathSegmentError);
		expect(call).not.toHaveBeenCalled();
	});
});

describe('pollAsyncStatus - cancelled execution', () => {
	beforeEach(() => jest.useFakeTimers());
	afterEach(() => jest.useRealTimers());

	function cancellableCtx(call: jest.Mock, signal: AbortSignal) {
		return {
			helpers: { httpRequestWithAuthentication: call },
			getExecutionCancelSignal: () => signal,
		} as unknown as IExecuteFunctions;
	}

	it('stops waiting as soon as the execution is cancelled', async () => {
		const controller = new AbortController();
		const call = jest.fn().mockResolvedValue({ processing_code: 100 });
		const p = pollAsyncStatus(cancellableCtx(call, controller.signal), STATUS_URL, { timeoutMs: 60_000 });
		const outcome = expect(p).rejects.toThrow(CANCELLED_MESSAGE);
		await jest.advanceTimersByTimeAsync(10);
		controller.abort();
		await outcome;
		expect(call).toHaveBeenCalledTimes(1);
	});

	it('does not wait at all when the execution is already cancelled', async () => {
		const controller = new AbortController();
		controller.abort();
		const call = jest.fn().mockResolvedValue({ processing_code: 100 });
		await expect(pollAsyncStatus(cancellableCtx(call, controller.signal), STATUS_URL)).rejects.toThrow(CANCELLED_MESSAGE);
	});
});
