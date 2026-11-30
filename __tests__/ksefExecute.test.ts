/* eslint-disable @typescript-eslint/no-explicit-any */
import { executeKsefOperation } from '../nodes/InFakt/KsefExecute';
import { resetKsefLimiters } from '../nodes/InFakt/http';
import type { IExecuteFunctions } from 'n8n-workflow';

function mockCtx(params: Record<string, unknown>, httpImpl: jest.Mock, helpers: Record<string, unknown> = {}) {
	return {
		getNodeParameter: (name: string, _i: number, fallback?: unknown) =>
			name in params ? params[name] : fallback,
		getNode: () => ({ name: 'inFakt' }),
		helpers: { httpRequestWithAuthentication: httpImpl, ...helpers },
	} as unknown as IExecuteFunctions;
}

const BASE = 'https://api.infakt.pl/api/v3';
const RANGE = { dateFrom: '2026-01-01', dateTo: '2026-03-31' };

beforeEach(() => {
	// ksefLimiter is a process-global singleton; give every test a fresh hour.
	resetKsefLimiters();
});

describe('ksef - checkIntegration', () => {
	it('GETs /ksef2/integration.json', async () => {
		const http = jest.fn().mockResolvedValue({ active: true });
		const ctx = mockCtx({}, http);
		const res = await executeKsefOperation.call(ctx, 'checkIntegration', 0, BASE);
		expect(res).toEqual({ active: true });
		expect(http.mock.calls[0][1].url).toBe(`${BASE}/ksef2/integration.json`);
		expect(http.mock.calls[0][1].method).toBe('GET');
	});
});

describe('ksef - importIncomes / importCosts', () => {
	it('imports incomes from /ksef2/import/incomes.json with Return All, 250 a page', async () => {
		const page = (n: number) => ({ metainfo: {}, entities: Array.from({ length: n }, (_, i) => ({ ksef_number: `K${i}` })) });
		const http = jest.fn().mockResolvedValueOnce(page(250)).mockResolvedValueOnce(page(3));
		const ctx = mockCtx({ returnAll: true, ...RANGE }, http);
		const res = (await executeKsefOperation.call(ctx, 'importIncomes', 0, BASE)) as any[];
		expect(res).toHaveLength(253);
		expect(http.mock.calls[0][1].url).toBe(`${BASE}/ksef2/import/incomes.json`);
		expect(http.mock.calls[0][1].qs.limit).toBe(250);
		expect(http.mock.calls[1][1].qs.offset).toBe(250);
	});

	it('imports costs from /ksef2/import/costs.json with the date range and order', async () => {
		const http = jest.fn().mockResolvedValue({ metainfo: {}, entities: [] });
		const ctx = mockCtx({ returnAll: false, limit: 50, ...RANGE, order: 'Asc' }, http);
		await executeKsefOperation.call(ctx, 'importCosts', 0, BASE);
		const qs = http.mock.calls[0][1].qs;
		expect(http.mock.calls[0][1].url).toBe(`${BASE}/ksef2/import/costs.json`);
		expect(qs['q[invoice_date_gteq]']).toBe('2026-01-01');
		expect(qs['q[invoice_date_lteq]']).toBe('2026-03-31');
		expect(qs.order).toBe('Asc');
		expect(qs.limit).toBe(50);
	});

	it('defaults the order to Desc, since inFakt refuses a listing without one', async () => {
		const http = jest.fn().mockResolvedValue({ metainfo: {}, entities: [] });
		await executeKsefOperation.call(mockCtx({ ...RANGE }, http), 'importIncomes', 0, BASE);
		expect(http.mock.calls[0][1].qs.order).toBe('Desc');
	});

	// inFakt takes 10 to 250 records a page and refuses anything smaller.
	it('asks for at least 10 records and cuts the answer down to a smaller Limit', async () => {
		const entities = Array.from({ length: 10 }, (_, i) => ({ ksef_number: `K${i}` }));
		const http = jest.fn().mockResolvedValue({ metainfo: {}, entities });
		const ctx = mockCtx({ returnAll: false, limit: 3, ...RANGE }, http);
		const res = (await executeKsefOperation.call(ctx, 'importIncomes', 0, BASE)) as any[];
		expect(http.mock.calls[0][1].qs.limit).toBe(10);
		expect(res).toHaveLength(3);
	});

	it('refuses to spend a request without the date range', async () => {
		const http = jest.fn();
		const ctx = mockCtx({ dateFrom: '2026-01-01', dateTo: '' }, http);
		await expect(executeKsefOperation.call(ctx, 'importCosts', 0, BASE)).rejects.toThrow(/Date From and Invoice Date To are both required/);
		expect(http).not.toHaveBeenCalled();
	});

	it('fails at once with the wait when the 6-an-hour budget is spent, incomes and costs together', async () => {
		const http = jest.fn().mockResolvedValue({ metainfo: {}, entities: [] });
		for (let i = 0; i < 3; i++) {
			await executeKsefOperation.call(mockCtx({ ...RANGE }, http), 'importIncomes', 0, BASE);
			await executeKsefOperation.call(mockCtx({ ...RANGE }, http), 'importCosts', 0, BASE);
		}
		await expect(executeKsefOperation.call(mockCtx({ ...RANGE }, http), 'importIncomes', 0, BASE))
			.rejects.toThrow(/KSeF import limit reached.*next one is possible in about 60 min/);
		expect(http).toHaveBeenCalledTimes(6);
	});

	it('passes inFakt\'s own reason through when the account has no integration', async () => {
		const http = jest.fn().mockRejectedValue({
			httpCode: '422',
			response: { body: { result: 'error', data: null, _meta: { message: 'Brak aktywnej integracji z KSeF na koncie użytkownika.', code: 422, reason: 'integration_missing', errors: null } } },
		});
		await expect(executeKsefOperation.call(mockCtx({ ...RANGE }, http), 'importIncomes', 0, BASE))
			.rejects.toThrow('Validation error: Brak aktywnej integracji z KSeF na koncie użytkownika.');
	});
});

describe('ksef - importByNumber', () => {
	it('returns xml content as text by default', async () => {
		const http = jest.fn().mockResolvedValue('<Invoice/>');
		const ctx = mockCtx({ ksefNumber: 'KSEF-123' }, http);
		const res = (await executeKsefOperation.call(ctx, 'importByNumber', 0, BASE)) as any;
		expect(http.mock.calls[0][1].url).toBe(`${BASE}/ksef2/import/KSEF-123.json`);
		expect(http.mock.calls[0][1].qs.file_format).toBe('xml');
		expect(res).toEqual({ ksefNumber: 'KSEF-123', fileFormat: 'xml', content: '<Invoice/>' });
	});

	it('returns pdf as a binary item', async () => {
		const http = jest.fn().mockResolvedValue(Buffer.from('PDFBYTES'));
		const prepareBinaryData = jest.fn().mockResolvedValue({ data: 'b64', mimeType: 'application/pdf', fileName: 'KSEF-123.pdf' });
		const ctx = mockCtx({ ksefNumber: 'KSEF-123', fileFormat: 'pdf' }, http, { prepareBinaryData });
		const res = (await executeKsefOperation.call(ctx, 'importByNumber', 0, BASE)) as any;
		expect(http.mock.calls[0][1].encoding).toBe('arraybuffer');
		expect(http.mock.calls[0][1].qs.file_format).toBe('pdf');
		expect(res.binary.data).toEqual({ data: 'b64', mimeType: 'application/pdf', fileName: 'KSEF-123.pdf' });
		expect(res.json).toEqual({ ksefNumber: 'KSEF-123', fileFormat: 'pdf', filename: 'KSEF-123.pdf' });
	});

	// Fetching by number does not count against the six an hour.
	it('is not counted against the import budget', async () => {
		const http = jest.fn().mockResolvedValue('<Invoice/>');
		for (let i = 0; i < 8; i++) {
			await executeKsefOperation.call(mockCtx({ ksefNumber: 'K' }, http), 'importByNumber', 0, BASE);
		}
		expect(http).toHaveBeenCalledTimes(8);
	});

	it('throws when ksefNumber is missing', async () => {
		const ctx = mockCtx({ ksefNumber: '' }, jest.fn());
		await expect(executeKsefOperation.call(ctx, 'importByNumber', 0, BASE)).rejects.toThrow(/KSeF Number is required/);
	});
});

describe('ksef - getDocumentStatus', () => {
	it('GETs /ksef2/documents/{uuid}/status.json', async () => {
		const http = jest.fn().mockResolvedValue({ status: 'success', ksef_number: 'KSEF-9' });
		const ctx = mockCtx({ documentUuid: 'abc-uuid' }, http);
		const res = await executeKsefOperation.call(ctx, 'getDocumentStatus', 0, BASE);
		expect(res).toEqual({ status: 'success', ksef_number: 'KSEF-9' });
		expect(http.mock.calls[0][1].url).toBe(`${BASE}/ksef2/documents/abc-uuid/status.json`);
	});

	it('throws when documentUuid is missing', async () => {
		const ctx = mockCtx({ documentUuid: '' }, jest.fn());
		await expect(executeKsefOperation.call(ctx, 'getDocumentStatus', 0, BASE)).rejects.toThrow(/Document UUID is required/);
	});
});

describe('ksef - sendBatch', () => {
	it('POSTs the uuids as an array and returns the per-document statuses', async () => {
		const answer = { entities: [{ invoice_uuid: 'a', status: 'sent' }, { invoice_uuid: 'b', status: 'rejected' }] };
		const http = jest.fn().mockResolvedValue(answer);
		const ctx = mockCtx({ uuids: 'a, b ,c' }, http);
		const res = await executeKsefOperation.call(ctx, 'sendBatch', 0, BASE);
		expect(res).toEqual(answer);
		expect(http.mock.calls[0][1].method).toBe('POST');
		expect(http.mock.calls[0][1].url).toBe(`${BASE}/ksef2/documents/send.json`);
		expect(http.mock.calls[0][1].body).toEqual({ uuids: ['a', 'b', 'c'] });
	});

	it('accepts the uuids as an array an expression produced', async () => {
		const http = jest.fn().mockResolvedValue({ entities: [] });
		await executeKsefOperation.call(mockCtx({ uuids: ['a', 'b'] }, http), 'sendBatch', 0, BASE);
		expect(http.mock.calls[0][1].body).toEqual({ uuids: ['a', 'b'] });
	});

	it('is not throttled - the hourly limit is the import listings\' only', async () => {
		const http = jest.fn().mockResolvedValue({ entities: [] });
		for (let i = 0; i < 8; i++) {
			await executeKsefOperation.call(mockCtx({ uuids: 'a' }, http), 'sendBatch', 0, BASE);
		}
		expect(http).toHaveBeenCalledTimes(8);
	});

	it('throws when no uuids are given', async () => {
		const ctx = mockCtx({ uuids: '' }, jest.fn());
		await expect(executeKsefOperation.call(ctx, 'sendBatch', 0, BASE)).rejects.toThrow(/at least one document UUID/i);
	});
});

describe('ksef - unknown operation', () => {
	it('throws on an unknown operation, Cancel Export included', async () => {
		const ctx = mockCtx({}, jest.fn());
		await expect(executeKsefOperation.call(ctx, 'bogus', 0, BASE)).rejects.toThrow(/Unknown ksef operation/);
		await expect(executeKsefOperation.call(ctx, 'cancelExport', 0, BASE)).rejects.toThrow(/Unknown ksef operation/);
	});
});
