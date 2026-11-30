/* eslint-disable @typescript-eslint/no-explicit-any */
import { USER_AGENT } from '../nodes/InFakt/http';
import { executeCostOperation } from '../nodes/InFakt/CostExecute';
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

describe('cost — get', () => {
	it('GETs /documents/costs/{uuid}.json', async () => {
		const http = jest.fn().mockResolvedValue({ uuid: 'abc', gross_price: 12300 });
		const ctx = mockCtx({ costUuid: 'abc' }, http);
		const res = await executeCostOperation.call(ctx, 'get', 0, BASE);
		expect(res).toEqual({ uuid: 'abc', gross_price: 12300 });
		expect(http.mock.calls[0][1].url).toBe(`${BASE}/documents/costs/abc.json`);
		expect(http.mock.calls[0][1].method).toBe('GET');
	});

	it('throws when costUuid is missing', async () => {
		const ctx = mockCtx({ costUuid: '' }, jest.fn());
		await expect(executeCostOperation.call(ctx, 'get', 0, BASE)).rejects.toThrow(/Cost UUID is required/);
	});
});

describe('cost — list', () => {
	it('lists with Return All across pages (entities envelope)', async () => {
		const page = (n: number) => ({ entities: Array.from({ length: n }, (_, i) => ({ uuid: `c${i}` })) });
		const http = jest.fn().mockResolvedValueOnce(page(100)).mockResolvedValueOnce(page(5));
		const ctx = mockCtx({ returnAll: true, limit: 50 }, http);
		const res = (await executeCostOperation.call(ctx, 'list', 0, BASE)) as any[];
		expect(res).toHaveLength(105);
		expect(http.mock.calls[0][1].url).toBe(`${BASE}/documents/costs.json`);
	});

	it('passes order into the query string when set', async () => {
		const http = jest.fn().mockResolvedValue({ entities: [] });
		const ctx = mockCtx({ returnAll: false, limit: 50, order: 'issue_date desc' }, http);
		await executeCostOperation.call(ctx, 'list', 0, BASE);
		expect(http.mock.calls[0][1].qs.order).toBe('issue_date desc');
	});
});

describe('cost — upload', () => {
	function uploadCtx(params: Record<string, unknown>, http: jest.Mock) {
		const helpers = {
			assertBinaryData: jest.fn().mockReturnValue({ fileName: 'scan.pdf', mimeType: 'application/pdf' }),
			getBinaryDataBuffer: jest.fn().mockResolvedValue(Buffer.from('PDFDATA')),
		};
		return mockCtx(params, http, helpers);
	}

	const ACCEPTED = {
		entities: [
			{ success: true, name: 'scan.pdf', document_scan_uuid: 'scan-1', download_url: '/app/uploads/x' },
		],
	};

	it('POSTs multipart to /documents/costs/upload.json under the uploads[] field', async () => {
		const http = jest.fn().mockResolvedValue(ACCEPTED);
		const ctx = uploadCtx({ binaryPropertyName: 'data' }, http);
		await executeCostOperation.call(ctx, 'upload', 0, BASE);

		const opts = http.mock.calls[0][1];
		expect(opts.method).toBe('POST');
		expect(opts.url).toBe(`${BASE}/documents/costs/upload.json`);
		expect(Buffer.isBuffer(opts.body)).toBe(true);
		expect(String(opts.headers['Content-Type'])).toMatch(/^multipart\/form-data; boundary=/);
		expect(opts.body.toString('utf8')).toContain('name="uploads[]"; filename="scan.pdf"');
		expect(opts.json).toBeUndefined(); // multipart must not be sent as application/json
	});

	it('returns the accepted file with its uuid, ready for Get and Download File', async () => {
		const http = jest.fn().mockResolvedValue(ACCEPTED);
		const ctx = uploadCtx({ binaryPropertyName: 'data' }, http);
		const res = await executeCostOperation.call(ctx, 'upload', 0, BASE);
		expect(res).toEqual({ ...ACCEPTED.entities[0], uuid: 'scan-1', was_created: true });
	});

	it('parses a string JSON response body', async () => {
		const http = jest.fn().mockResolvedValue(JSON.stringify(ACCEPTED));
		const ctx = uploadCtx({ binaryPropertyName: 'data' }, http);
		const res = (await executeCostOperation.call(ctx, 'upload', 0, BASE)) as any;
		expect(res.uuid).toBe('scan-1');
	});

	it('fails when inFakt accepted no file - it answers 201 with an empty list', async () => {
		const http = jest.fn().mockResolvedValue({ entities: [] });
		const ctx = uploadCtx({ binaryPropertyName: 'data' }, http);
		await expect(executeCostOperation.call(ctx, 'upload', 0, BASE)).rejects.toThrow(/accepted no file/);
	});

	it('fails when inFakt refused the file', async () => {
		const http = jest.fn().mockResolvedValue({ entities: [{ success: false, name: 'scan.pdf' }] });
		const ctx = uploadCtx({ binaryPropertyName: 'data' }, http);
		await expect(executeCostOperation.call(ctx, 'upload', 0, BASE)).rejects.toThrow('inFakt refused the uploaded file.');
	});

	it('uses the fileName override when provided', async () => {
		const http = jest.fn().mockResolvedValue(ACCEPTED);
		const ctx = uploadCtx({ binaryPropertyName: 'data', fileName: 'invoice-2026.png' }, http);
		await executeCostOperation.call(ctx, 'upload', 0, BASE);
		expect(http.mock.calls[0][1].body.toString('utf8')).toContain('filename="invoice-2026.png"');
	});
});

describe('cost — downloadFile', () => {
	const COST = {
		uuid: 'abc',
		attachments: [
			{ file_name: 'scan.pdf', file_url: 'https://bucket.s3.example.com/scan?sig=1' },
			{ file_name: 'photo.jpg', file_url: 'https://bucket.s3.example.com/photo?sig=2' },
		],
	};

	function downloadCtx(cost: unknown) {
		const http = jest.fn().mockResolvedValue(cost);
		const plainHttp = jest.fn().mockImplementation(async (opts: { url: string }) => ({
			body: Buffer.from(`bytes of ${opts.url}`),
			headers: { 'content-type': opts.url.includes('photo') ? 'image/jpeg' : 'application/pdf' },
		}));
		const prepareBinaryData = jest.fn(async (_buf: Buffer, fileName: string, mimeType: string) => ({
			fileName,
			mimeType,
		}));
		const ctx = mockCtx({ costUuid: 'abc' }, http, { httpRequest: plainHttp, prepareBinaryData });
		return { ctx, http, plainHttp };
	}

	it('reads the cost, then fetches every attachment as binary data', async () => {
		const { ctx, http, plainHttp } = downloadCtx(COST);
		const res = (await executeCostOperation.call(ctx, 'downloadFile', 0, BASE)) as any;

		expect(http.mock.calls[0][1].url).toBe(`${BASE}/documents/costs/abc.json`);
		expect(plainHttp).toHaveBeenCalledTimes(2);
		expect(plainHttp.mock.calls[0][0]).toMatchObject({
			method: 'GET',
			url: 'https://bucket.s3.example.com/scan?sig=1',
			encoding: 'arraybuffer',
			returnFullResponse: true,
		});
		expect(res.binary.data).toEqual({ fileName: 'scan.pdf', mimeType: 'application/pdf' });
		expect(res.binary.data_1).toEqual({ fileName: 'photo.jpg', mimeType: 'image/jpeg' });
		expect(res.json).toEqual({ uuid: 'abc', files: ['scan.pdf', 'photo.jpg'] });
	});

	it('never sends the inFakt API key to the file host', async () => {
		const { ctx, http, plainHttp } = downloadCtx(COST);
		await executeCostOperation.call(ctx, 'downloadFile', 0, BASE);
		expect(http).toHaveBeenCalledTimes(1); // the authenticated call is the Get only
		for (const [opts] of plainHttp.mock.calls) expect(opts.headers).toEqual({ 'User-Agent': USER_AGENT });
	});

	it('fails by name when the cost has no file attached', async () => {
		const { ctx } = downloadCtx({ uuid: 'abc', attachments: [] });
		await expect(executeCostOperation.call(ctx, 'downloadFile', 0, BASE)).rejects.toThrow(/has no file attached/);
	});

	it('throws when costUuid is missing', async () => {
		const ctx = mockCtx({ costUuid: '' }, jest.fn());
		await expect(executeCostOperation.call(ctx, 'downloadFile', 0, BASE)).rejects.toThrow(/Cost UUID is required/);
	});
});

describe('cost — unknown operation', () => {
	it('throws on an unknown operation', async () => {
		const ctx = mockCtx({}, jest.fn());
		await expect(executeCostOperation.call(ctx, 'bogus', 0, BASE)).rejects.toThrow(/Unknown cost operation/);
	});
});

describe('cost — parameters fed by expressions', () => {
	it('accepts a Cost UUID that is not a string', async () => {
		const http = jest.fn().mockResolvedValue({ uuid: '42' });
		const ctx = mockCtx({ costUuid: 42 }, http);
		await executeCostOperation.call(ctx, 'get', 0, BASE);
		expect(http.mock.calls[0][1].url).toBe(`${BASE}/documents/costs/42.json`);
	});

	it('still reports the missing field when Cost UUID is null', async () => {
		const ctx = mockCtx({ costUuid: null }, jest.fn());
		await expect(executeCostOperation.call(ctx, 'get', 0, BASE)).rejects.toThrow(/Cost UUID is required/);
	});
});

describe('cost - downloadFile refuses links outside public https storage', () => {
	it.each([
		['plain http', 'http://bucket.s3.example.com/scan'],
		['the cloud metadata address', 'https://169.254.169.254/latest/meta-data/'],
		['an IPv6 literal', 'https://[::1]/x'],
		['localhost', 'https://localhost/x'],
		['a single-label host', 'https://intranet/x'],
		['credentials in the link', 'https://user:pass@bucket.s3.example.com/x'],
		['a file URL', 'file:///etc/passwd'],
		['nothing', undefined],
	])('%s', async (_label, fileUrl) => {
		const http = jest.fn().mockResolvedValue({ uuid: 'abc', attachments: [{ file_name: 'a.pdf', file_url: fileUrl }] });
		const plainHttp = jest.fn();
		const ctx = mockCtx({ costUuid: 'abc' }, http, { httpRequest: plainHttp, prepareBinaryData: jest.fn() });
		await expect(executeCostOperation.call(ctx, 'downloadFile', 0, BASE)).rejects.toThrow(/file link/);
		expect(plainHttp).not.toHaveBeenCalled();
	});
});

// A redirect followed by the helper would skip the host check, so every hop is checked.
describe('cost - downloadFile follows redirects only to public https storage', () => {
	function redirectCtx(responses: unknown[]) {
		const http = jest.fn().mockResolvedValue({
			uuid: 'abc',
			attachments: [{ file_name: 'a.pdf', file_url: 'https://bucket.s3.example.com/a?sig=1' }],
		});
		const plainHttp = jest.fn();
		for (const r of responses) plainHttp.mockResolvedValueOnce(r);
		const prepareBinaryData = jest.fn(async (_buf: Buffer, fileName: string, mimeType: string) => ({ fileName, mimeType }));
		return { ctx: mockCtx({ costUuid: 'abc' }, http, { httpRequest: plainHttp, prepareBinaryData }), plainHttp };
	}
	const file = { statusCode: 200, body: Buffer.from('pdf'), headers: { 'content-type': 'application/pdf' } };

	it('asks the helper not to follow redirects itself', async () => {
		const { ctx, plainHttp } = redirectCtx([file]);
		await executeCostOperation.call(ctx, 'downloadFile', 0, BASE);
		expect(plainHttp.mock.calls[0][0]).toMatchObject({ disableFollowRedirect: true });
	});

	it('follows a redirect to another public https host', async () => {
		const { ctx, plainHttp } = redirectCtx([
			{ statusCode: 302, body: Buffer.alloc(0), headers: { location: 'https://cdn.example.com/a.pdf' } },
			file,
		]);
		const res = (await executeCostOperation.call(ctx, 'downloadFile', 0, BASE)) as any;
		expect(plainHttp.mock.calls[1][0].url).toBe('https://cdn.example.com/a.pdf');
		expect(res.binary.data).toEqual({ fileName: 'a.pdf', mimeType: 'application/pdf' });
	});

	it('refuses a redirect to the cloud metadata address', async () => {
		const { ctx, plainHttp } = redirectCtx([
			{ statusCode: 302, body: Buffer.alloc(0), headers: { location: 'http://169.254.169.254/latest/meta-data/' } },
		]);
		await expect(executeCostOperation.call(ctx, 'downloadFile', 0, BASE)).rejects.toThrow(/file link/);
		expect(plainHttp).toHaveBeenCalledTimes(1);
	});

	it('gives up after a few redirects', async () => {
		const hop = { statusCode: 301, body: Buffer.alloc(0), headers: { location: 'https://cdn.example.com/again' } };
		const { ctx, plainHttp } = redirectCtx([hop, hop, hop, hop, hop]);
		await expect(executeCostOperation.call(ctx, 'downloadFile', 0, BASE)).rejects.toThrow(/kept redirecting/);
		expect(plainHttp).toHaveBeenCalledTimes(4);
	});

	it('reports an error status from the file host', async () => {
		const { ctx } = redirectCtx([{ statusCode: 403, body: Buffer.alloc(0), headers: {} }]);
		await expect(executeCostOperation.call(ctx, 'downloadFile', 0, BASE)).rejects.toThrow(/answered 403/);
	});
});
