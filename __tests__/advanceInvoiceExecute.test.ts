import type { IExecuteFunctions, INode } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { executeInvoiceTypeOperation } from '../nodes/InFakt/InvoiceExecute';

const MOCK_NODE: INode = {
	id: 'test-node',
	name: 'Test Node',
	type: '@infakt/n8n-nodes-infakt.inFakt',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

function ctxWith(paramMap: Record<string, unknown>, httpMock: jest.Mock): IExecuteFunctions {
	return {
		getNode: () => MOCK_NODE,
		getNodeParameter: (name: string, _i: number, def?: unknown) =>
			name in paramMap ? paramMap[name] : def,
		helpers: {
			httpRequestWithAuthentication: httpMock,
			prepareBinaryData: jest.fn(async (buffer: Buffer, fileName: string, mimeType: string) => ({
				data: buffer.toString('base64'),
				mimeType,
				fileName,
			})),
		},
	} as unknown as IExecuteFunctions;
}

const VALID_CREATE_PARAMS = {
	payment_method: 'transfer',
	currency: 'PLN',
	client_id: 42,
	advance_price: 1500,
	services: { item: [{ name: 'Zaliczka', quantity: 1, unit_net_price: 3000, tax_symbol: '23' }] },
	servicesJson: '',
	waitForCompletion: false,
};

describe('advance invoice via executeInvoiceTypeOperation', () => {
	it('throws for unsupported operation', async () => {
		const http = jest.fn();
		const ctx = ctxWith({}, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'advance', 'bogus', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(/not supported/i);
	});

	describe('create', () => {
		// Through /async/invoices.json inFakt drops advance_price and issues an advance for 0
		// (production, 2026-11-02); the advance collection keeps it.
		it('posts an advance_invoice with its amount to /async/advance_invoices.json', async () => {
			const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'ref-1', processing_code: 100 });
			const ctx = ctxWith(VALID_CREATE_PARAMS, http);
			const result = await executeInvoiceTypeOperation.call(ctx, 'advance', 'create', 0, 'https://api.infakt.pl');
			expect(result).toEqual(expect.objectContaining({ invoice_task_reference_number: 'ref-1' }));
			const opts = http.mock.calls[0][1];
			expect(opts.method).toBe('POST');
			expect(opts.url).toBe('https://api.infakt.pl/async/advance_invoices.json');
			expect((opts.body as Record<string, Record<string, unknown>>).advance_invoice.kind).toBeUndefined();
			expect((opts.body as Record<string, unknown>).advance_invoice).toEqual(
				expect.objectContaining({
					advance_price: 1500,
					payment_method: 'transfer',
					client_id: 42,
					services: expect.arrayContaining([expect.objectContaining({ name: 'Zaliczka' })]),
				}),
			);
		});

		// inFakt ignores sale_date on an advance; the day the advance came in is advance_date.
		it('sends the Advance Date as advance_date and never a sale date', async () => {
			const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'ref-1' });
			const ctx = ctxWith({ ...VALID_CREATE_PARAMS, advance_date: '2026-11-10', sale_date: '2026-11-12' }, http);
			await executeInvoiceTypeOperation.call(ctx, 'advance', 'create', 0, 'https://api.infakt.pl');
			const advance = (http.mock.calls[0][1].body as Record<string, Record<string, unknown>>).advance_invoice;
			expect(advance.advance_date).toBe('2026-11-10');
			expect(advance).not.toHaveProperty('sale_date');
		});

		it('leaves out a kind left over from the form', async () => {
			const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'ref-1' });
			const ctx = ctxWith({ ...VALID_CREATE_PARAMS, kind: 'proforma' }, http);
			await executeInvoiceTypeOperation.call(ctx, 'advance', 'create', 0, 'https://api.infakt.pl');
			const body = http.mock.calls[0][1].body as Record<string, Record<string, unknown>>;
			expect(body.advance_invoice.kind).toBeUndefined();
		});

		it('refuses an advance without its amount before calling the API', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ ...VALID_CREATE_PARAMS, advance_price: 0 }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'advance', 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(/advance_price/);
			expect(http).not.toHaveBeenCalled();
		});

		it('throws when services empty', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ ...VALID_CREATE_PARAMS, services: { item: [] } }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'advance', 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('At least one service');
		});

		it('throws when service missing name', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ ...VALID_CREATE_PARAMS, services: { item: [{ unit_net_price: 100 }] } }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'advance', 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Name (name) is required');
		});

		it('throws when service missing price', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ ...VALID_CREATE_PARAMS, services: { item: [{ name: 'X' }] } }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'advance', 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Unit Net Price (unit_net_price) or Gross Price (gross_price)');
		});

		it('throws when no client_id and no denormalized client', async () => {
			const http = jest.fn();
			const ctx = ctxWith(
				{
					...VALID_CREATE_PARAMS,
					client_id: 0,
					services: { item: [{ name: 'X', unit_net_price: 100 }] },
				},
				http,
			);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'advance', 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Client ID or denormalized');
		});

		it('rejects invalid currency code', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ ...VALID_CREATE_PARAMS, currency: 'pl' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'advance', 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Currency code');
		});

		it('rejects invalid NIP for PL', async () => {
			const http = jest.fn();
			const ctx = ctxWith(
				{
					...VALID_CREATE_PARAMS,
					client_id: 0,
					client_company_name: 'X',
					client_country: 'PL',
					client_tax_code: '1234567890',
				},
				http,
			);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'advance', 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(NodeOperationError);
		});

		it('maps 401 to "Invalid API key"', async () => {
			const http = jest.fn().mockRejectedValue({ httpCode: '401' });
			const ctx = ctxWith(VALID_CREATE_PARAMS, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'advance', 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Invalid API key');
		});
	});

	describe('getAsyncStatus', () => {
		it('calls GET /async/advance_invoices/status/{ref}.json', async () => {
			const http = jest.fn().mockResolvedValue({ processing_code: 200 });
			const ctx = ctxWith({ asyncReference: 'r1' }, http);
			await executeInvoiceTypeOperation.call(ctx, 'advance', 'getAsyncStatus', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1];
			expect(opts.url).toBe('https://api.infakt.pl/async/advance_invoices/status/r1.json');
		});

		it('throws when reference empty', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ asyncReference: '' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'advance', 'getAsyncStatus', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Async Reference is required');
		});
	});

	describe('get', () => {
		it('calls GET /advance_invoices/{uuid}.json', async () => {
			const http = jest.fn().mockResolvedValue({ uuid: 'u1' });
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			await executeInvoiceTypeOperation.call(ctx, 'advance', 'get', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1];
			expect(opts.url).toBe('https://api.infakt.pl/advance_invoices/u1.json');
		});

		it('throws when UUID empty', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ invoiceUuid: '' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'advance', 'get', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('UUID is required');
		});

		it('maps 404 to "Advance Invoice not found"', async () => {
			const http = jest.fn().mockRejectedValue({ httpCode: '404' });
			const ctx = ctxWith({ invoiceUuid: 'x' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'advance', 'get', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Advance Invoice not found');
		});
	});

	describe('find', () => {
		it('lists /advance_invoices.json, which holds advances only', async () => {
			const http = jest.fn().mockResolvedValue({ entities: [] });
			const ctx = ctxWith({ searchBy: 'all', returnAll: false, limit: 50, offset: 0 }, http);
			await executeInvoiceTypeOperation.call(ctx, 'advance', 'find', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1];
			expect(opts.url).toBe('https://api.infakt.pl/advance_invoices.json');
		});

		it('advance find walks pages via returnAll=true', async () => {
			const page = (n: number): Record<string, unknown> => ({ entities: Array.from({ length: n }, (_, i) => ({ i })) });
			const http = jest.fn()
				.mockResolvedValueOnce(page(100))
				.mockResolvedValueOnce(page(5));
			const ctx = ctxWith({ searchBy: 'all', returnAll: true, limit: 0, offset: 0, order: 'invoice_date desc' }, http);
			const res = await executeInvoiceTypeOperation.call(ctx, 'advance', 'find', 0, 'https://api.infakt.pl/api/v3');
			expect((res as unknown[]).length).toBe(105);
		});

		it('returns empty array when entities missing', async () => {
			const http = jest.fn().mockResolvedValue({});
			const ctx = ctxWith({ searchBy: 'all', returnAll: false, limit: 50, offset: 0 }, http);
			const result = await executeInvoiceTypeOperation.call(ctx, 'advance', 'find', 0, 'https://api.infakt.pl');
			expect(result).toEqual([]);
		});
	});

	describe('update', () => {
		// PUT /invoices/{uuid}.json resets an advance's amount to 0 whatever is sent, and so does
		// PUT /advance_invoices/{uuid}.json when advance_price is left out (production, 2026-11-02).
		// An amount left at 0 in the form means "keep it", so the node reads it and sends it back.
		it('carries the current amount over when the update does not set one', async () => {
			const http = jest.fn()
				.mockResolvedValueOnce({ uuid: 'u1', advance_price: 6150 })
				.mockResolvedValueOnce({ uuid: 'u1' });
			const ctx = ctxWith({ invoiceUuid: 'u1', notes: 'n', advance_price: 0, servicesJson: '' }, http);
			const result = await executeInvoiceTypeOperation.call(ctx, 'advance', 'update', 0, 'https://api.infakt.pl');
			expect(result).toEqual(expect.objectContaining({ was_updated: true }));
			const [get, put] = http.mock.calls.map((c) => c[1]);
			expect(get).toEqual(expect.objectContaining({ method: 'GET', url: 'https://api.infakt.pl/advance_invoices/u1.json' }));
			expect(put.url).toBe('https://api.infakt.pl/advance_invoices/u1.json');
			expect(put.method).toBe('PUT');
			expect(put.body).toEqual({ advance_invoice: { notes: 'n', advance_price: 6150 } });
		});

		it('sends a new amount when one is given', async () => {
			const http = jest.fn().mockResolvedValue({ uuid: 'u1' });
			const ctx = ctxWith({ invoiceUuid: 'u1', advance_price: 2000, servicesJson: '' }, http);
			await executeInvoiceTypeOperation.call(ctx, 'advance', 'update', 0, 'https://api.infakt.pl');
			// One read, for the state of the invoice - the amount is already in hand.
			expect(http).toHaveBeenCalledTimes(2);
			expect(http.mock.calls.find((c) => c[1].method === 'PUT')![1].body).toEqual({ advance_invoice: { advance_price: 2000 } });
		});

		it('throws when UUID empty', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ invoiceUuid: '', servicesJson: '' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'advance', 'update', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('UUID is required');
		});
	});

	describe('delete', () => {
		it('calls DELETE /invoices/{uuid}.json and returns advanceInvoiceUuid', async () => {
			const http = jest.fn().mockResolvedValue({});
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			const result = await executeInvoiceTypeOperation.call(ctx, 'advance', 'delete', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ deleted: true, advanceInvoiceUuid: 'u1' });
		});
	});

	describe('getPdf', () => {
		it('requests PDF with arraybuffer encoding and returns binary data', async () => {
			const http = jest.fn().mockResolvedValue(Buffer.from('%PDF-1.4', 'binary'));
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			const result = await executeInvoiceTypeOperation.call(ctx, 'advance', 'getPdf', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1];
			expect(opts.url).toBe('https://api.infakt.pl/advance_invoices/u1/pdf.json');
			expect(opts.encoding).toBe('arraybuffer');
			expect(result).toEqual(
				expect.objectContaining({
					json: expect.objectContaining({ invoiceUuid: 'u1' }),
					binary: expect.objectContaining({ data: expect.anything() }),
				}),
			);
		});
	});

	describe('sendEmail', () => {
		it('calls POST /invoices/{uuid}/deliver_via_email.json', async () => {
			const http = jest.fn().mockResolvedValue({});
			const ctx = ctxWith({ invoiceUuid: 'u1', recipient: 'a@b.pl', sendCopy: true }, http);
			await executeInvoiceTypeOperation.call(ctx, 'advance', 'sendEmail', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1];
			expect(opts.url).toBe('https://api.infakt.pl/invoices/u1/deliver_via_email.json');
			expect((opts.body as Record<string, unknown>).recipient).toBe('a@b.pl');
		});

		it('rejects invalid email', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ invoiceUuid: 'u1', recipient: 'bogus' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'advance', 'sendEmail', 0, 'https://api.infakt.pl'),
			).rejects.toThrow();
		});
	});

	describe('markPaid', () => {
		// The async route answers 404 for an advance; /advance_invoices/{uuid}/paid.json marks it
		// at once (production test account, 2026-11-02).
		it('calls the synchronous POST /advance_invoices/{uuid}/paid.json and reports the result', async () => {
			const http = jest.fn().mockResolvedValue(undefined);
			const ctx = ctxWith({ invoiceUuid: 'u1', paidDate: '2026-05-19' }, http);
			const result = await executeInvoiceTypeOperation.call(ctx, 'advance', 'markPaid', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1];
			expect(opts.url).toBe('https://api.infakt.pl/advance_invoices/u1/paid.json');
			expect(opts.method).toBe('POST');
			expect(opts.body).toEqual(expect.objectContaining({ paid_date: '2026-05-19' }));
			expect(result).toEqual({ uuid: 'u1', status: 'paid' });
		});

		// inFakt refuses with HTTP 200 and status "failure"; number is "" for an unknown uuid.
		it.each(['advance', 'final', 'margin', 'corrective'])('fails the %s item when inFakt answers status failure', async (type) => {
			const http = jest.fn().mockResolvedValue({ uuid: 'u1', number: '', status: 'failure' });
			const ctx = ctxWith({ invoiceUuid: 'u1', paidDate: '2026-05-19' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, type, 'markPaid', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(/did not mark u1 as paid/);
		});

		it('names the document number in the refusal when inFakt gives one', async () => {
			const http = jest.fn().mockResolvedValue({ uuid: 'u1', number: '3/ZAL/11/2026', status: 'failure' });
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'advance', 'markPaid', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(/did not mark 3\/ZAL\/11\/2026 as paid/);
		});

		it('passes a success answer through', async () => {
			const http = jest.fn().mockResolvedValue({ uuid: 'u1', number: '3/ZAL/11/2026', status: 'success' });
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			const result = await executeInvoiceTypeOperation.call(ctx, 'advance', 'markPaid', 0, 'https://api.infakt.pl');
			expect(result).toMatchObject({ uuid: 'u1', number: '3/ZAL/11/2026', status: 'success' });
		});

		it('refuses getPaidStatus without calling the API - there is no task to look up', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'advance', 'getPaidStatus', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(/not supported/i);
			expect(http).not.toHaveBeenCalled();
		});
	});

	describe('markAccounted', () => {
		// /advance_invoices/{uuid}/mark_as_accounted.json is a 404 - this one lives under /invoices.
		it('calls PUT /invoices/{uuid}/mark_as_accounted.json', async () => {
			const http = jest.fn().mockResolvedValue({});
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			await executeInvoiceTypeOperation.call(ctx, 'advance', 'markAccounted', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1];
			expect(opts.url).toBe('https://api.infakt.pl/invoices/u1/mark_as_accounted.json');
		});
	});
});

describe('next number for the series numbered on their own collections', () => {
	// Sandbox-verified: /advance_invoices/next_number.json answers with the ZAL series, and the
	// corrective and final routes answer with theirs. They take no kind - the route already says
	// which series is meant - so sending one would be noise at best.
	it.each([
		['advance', 'advance_invoices'],
		['corrective', 'corrective_invoices'],
		['final', 'final_invoices'],
	])('%s asks /%s/next_number.json without a kind', async (type, endpoint) => {
		const http = jest.fn().mockResolvedValue({ next_number: '3/ZAL/09/2026' });
		const ctx = ctxWith({ nextNumberDate: '2026-09-16' }, http);
		await executeInvoiceTypeOperation.call(ctx, type, 'getNextNumber', 0, 'https://api.infakt.pl');
		const opts = http.mock.calls[0][1];
		expect(opts.url).toBe(`https://api.infakt.pl/${endpoint}/next_number.json`);
		expect(opts.qs).toEqual({ date: '2026-09-16' });
	});

	it('leaves the VAT invoice on the shared route, asked by kind', async () => {
		const http = jest.fn().mockResolvedValue({ next_number: '5/09/2026' });
		const ctx = ctxWith({ nextNumberKind: 'proforma' }, http);
		await executeInvoiceTypeOperation.call(ctx, 'vat', 'getNextNumber', 0, 'https://api.infakt.pl');
		const opts = http.mock.calls[0][1];
		expect(opts.url).toBe('https://api.infakt.pl/invoices/next_number.json');
		expect(opts.qs).toMatchObject({ kind: 'proforma' });
	});
});
