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
	previous_advance_id: 12345,
	payment_method: 'transfer',
	currency: 'PLN',
	client_id: 42,
	services: { item: [{ name: 'Rozliczenie', quantity: 1, unit_net_price: 7000, tax_symbol: '23' }] },
	servicesJson: '',
	waitForCompletion: false,
};

// The advance VALID_CREATE_PARAMS settles, as Get returns it: one line, id 609974.
const ADVANCE = { id: 12345, kind: 'advance', services: [{ id: 609974, name: 'Zamowienie', unit_net_price: 50000 }] };

describe('final invoice via executeInvoiceTypeOperation', () => {
	it('throws for unsupported operation', async () => {
		const http = jest.fn();
		const ctx = ctxWith({}, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'final', 'bogus', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(/not supported/i);
	});

	describe('create', () => {
		it('final create requires previous_advance_id', async () => {
			const http = jest.fn();
			const ctx = ctxWith(
				{
					client_id: 1,
					services: { item: [{ name: 'A', unit_net_price: 100, tax_symbol: '23' }] },
					servicesJson: '',
					waitForCompletion: false,
				},
				http,
			);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'final', 'create', 0, 'https://api.infakt.pl/api/v3'),
			).rejects.toThrow(/previous_advance_id/i);
		});

		// Through /async/invoices.json inFakt refuses every final invoice with "previous_advance_id:
		// Proszę podać poprawny ID ostatniej zaliczki" (production, 2026-11-02).
		it('posts a final_invoice with previous_advance_id to /async/final_invoices.json', async () => {
			const http = jest.fn()
				.mockResolvedValueOnce(ADVANCE)
				.mockResolvedValue({ invoice_task_reference_number: 'ref-1' });
			const ctx = ctxWith(VALID_CREATE_PARAMS, http);
			await executeInvoiceTypeOperation.call(ctx, 'final', 'create', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[1][1];
			expect(opts.method).toBe('POST');
			expect(opts.url).toBe('https://api.infakt.pl/async/final_invoices.json');
			expect((opts.body as Record<string, unknown>).final_invoice).toEqual(
				expect.objectContaining({ previous_advance_id: 12345, client_id: 42 }),
			);
		});

		// inFakt keeps the lines of a final invoice only when one names the advance line it
		// continues (related_id); without that it silently swaps them all for the advance's lines.
		describe('lines and the advance', () => {
			const final = (http: jest.Mock) => {
				const call = http.mock.calls.find((c) => String(c[1].url).endsWith('/async/final_invoices.json'));
				return (call?.[1].body as Record<string, Record<string, unknown>>).final_invoice;
			};

			it('sends no lines when none are given, so inFakt takes the advance\'s', async () => {
				const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'ref-1' });
				const ctx = ctxWith({ ...VALID_CREATE_PARAMS, services: { item: [] } }, http);
				await executeInvoiceTypeOperation.call(ctx, 'final', 'create', 0, 'https://api.infakt.pl');
				expect(http).toHaveBeenCalledTimes(1);
				expect(final(http)).not.toHaveProperty('services');
			});

			it('links the lines by position to the advance\'s and sends extra lines as new', async () => {
				const http = jest.fn()
					.mockResolvedValueOnce(ADVANCE)
					.mockResolvedValue({ invoice_task_reference_number: 'ref-1' });
				const ctx = ctxWith({
					...VALID_CREATE_PARAMS,
					services: { item: [
						{ name: 'Usluga glowna', quantity: 1, unit_net_price: 60000, tax_symbol: '23' },
						{ name: 'Dodatkowa', quantity: 2, unit_net_price: 1000, tax_symbol: '8' },
					] },
				}, http);
				await executeInvoiceTypeOperation.call(ctx, 'final', 'create', 0, 'https://api.infakt.pl');
				expect(http.mock.calls[0][1]).toEqual(expect.objectContaining({ method: 'GET', url: 'https://api.infakt.pl/invoices/12345.json' }));
				const lines = final(http).services as Array<Record<string, unknown>>;
				expect(lines.map((l) => [l.name, l.related_id])).toEqual([['Usluga glowna', 609974], ['Dodatkowa', undefined]]);
			});

			it('sends lines that already name an advance line as they are', async () => {
				const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'ref-1' });
				const ctx = ctxWith({
					...VALID_CREATE_PARAMS,
					services: { item: [] },
					servicesJson: JSON.stringify([
						{ name: 'A', quantity: 1, unit_net_price: 100, tax_symbol: '23' },
						{ name: 'B', quantity: 1, unit_net_price: 100, tax_symbol: '23', related_id: 777 },
					]),
				}, http);
				await executeInvoiceTypeOperation.call(ctx, 'final', 'create', 0, 'https://api.infakt.pl');
				expect(http).toHaveBeenCalledTimes(1);
				const lines = final(http).services as Array<Record<string, unknown>>;
				expect(lines.map((l) => l.related_id)).toEqual([undefined, 777]);
			});

			it('says which advance is missing when its id is wrong', async () => {
				const http = jest.fn().mockRejectedValue({ httpCode: '404' });
				const ctx = ctxWith(VALID_CREATE_PARAMS, http);
				await expect(
					executeInvoiceTypeOperation.call(ctx, 'final', 'create', 0, 'https://api.infakt.pl'),
				).rejects.toThrow('Advance invoice 12345 not found');
			});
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
				executeInvoiceTypeOperation.call(ctx, 'final', 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Client ID or denormalized');
		});

		it('rejects invalid currency code', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ ...VALID_CREATE_PARAMS, currency: 'pl' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'final', 'create', 0, 'https://api.infakt.pl'),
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
				executeInvoiceTypeOperation.call(ctx, 'final', 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(NodeOperationError);
		});

		it('maps 401 to "Invalid API key"', async () => {
			const http = jest.fn().mockRejectedValue({ httpCode: '401' });
			const ctx = ctxWith(VALID_CREATE_PARAMS, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'final', 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Invalid API key');
		});
	});

	describe('getAsyncStatus', () => {
		it('calls GET /async/final_invoices/status/{ref}.json', async () => {
			const http = jest.fn().mockResolvedValue({ processing_code: 200 });
			const ctx = ctxWith({ asyncReference: 'r1' }, http);
			await executeInvoiceTypeOperation.call(ctx, 'final', 'getAsyncStatus', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1];
			expect(opts.url).toBe('https://api.infakt.pl/async/final_invoices/status/r1.json');
		});

		it('throws when reference empty', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ asyncReference: '' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'final', 'getAsyncStatus', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Async Reference is required');
		});
	});

	describe('get', () => {
		it('calls GET /final_invoices/{uuid}.json', async () => {
			const http = jest.fn().mockResolvedValue({});
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			await executeInvoiceTypeOperation.call(ctx, 'final', 'get', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1];
			expect(opts.url).toBe('https://api.infakt.pl/final_invoices/u1.json');
		});

		it('throws when UUID empty', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ invoiceUuid: '' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'final', 'get', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('UUID is required');
		});
	});

	describe('find', () => {
		it('lists /final_invoices.json, which holds final invoices only', async () => {
			const http = jest.fn().mockResolvedValue({ entities: [] });
			const ctx = ctxWith({ searchBy: 'all', returnAll: false, limit: 50, offset: 0 }, http);
			await executeInvoiceTypeOperation.call(ctx, 'final', 'find', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1];
			expect(opts.url).toBe('https://api.infakt.pl/final_invoices.json');
		});

		it('maps previous_advance_id search to ransack key', async () => {
			const http = jest.fn().mockResolvedValue({ entities: [] });
			const ctx = ctxWith({ searchBy: 'previous_advance_id', query: '12345', returnAll: false, limit: 50, offset: 0 }, http);
			await executeInvoiceTypeOperation.call(ctx, 'final', 'find', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1];
			expect((opts.qs as Record<string, unknown>)['q[previous_advance_id_eq]']).toBe('12345');
		});

		it('walks pages via returnAll=true', async () => {
			const page = (n: number): Record<string, unknown> => ({ entities: Array.from({ length: n }, (_, i) => ({ i })) });
			const http = jest.fn()
				.mockResolvedValueOnce(page(100))
				.mockResolvedValueOnce(page(5));
			const ctx = ctxWith({ searchBy: 'all', returnAll: true, limit: 0, offset: 0 }, http);
			const res = await executeInvoiceTypeOperation.call(ctx, 'final', 'find', 0, 'https://api.infakt.pl');
			expect((res as unknown[]).length).toBe(105);
		});
	});

	describe('update', () => {
		it('calls PUT /final_invoices/{uuid}.json with was_updated', async () => {
			const http = jest.fn().mockResolvedValue({});
			const ctx = ctxWith({ invoiceUuid: 'u1', notes: 'n', servicesJson: '' }, http);
			const result = await executeInvoiceTypeOperation.call(ctx, 'final', 'update', 0, 'https://api.infakt.pl');
			expect(result).toEqual(expect.objectContaining({ was_updated: true }));
			const opts = http.mock.calls.find((c) => c[1].method === 'PUT')![1];
			expect(opts.url).toBe('https://api.infakt.pl/final_invoices/u1.json');
			expect(opts.method).toBe('PUT');
		});
	});

	describe('delete', () => {
		it('calls DELETE and returns finalInvoiceUuid', async () => {
			const http = jest.fn().mockResolvedValue({});
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			const result = await executeInvoiceTypeOperation.call(ctx, 'final', 'delete', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ deleted: true, finalInvoiceUuid: 'u1' });
		});
	});

	describe('getPdf', () => {
		it('requests PDF with arraybuffer encoding and returns binary data', async () => {
			const http = jest.fn().mockResolvedValue(Buffer.from('%PDF-1.4', 'binary'));
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			const result = await executeInvoiceTypeOperation.call(ctx, 'final', 'getPdf', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1];
			expect(opts.url).toBe('https://api.infakt.pl/final_invoices/u1/pdf.json');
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
			const ctx = ctxWith({ invoiceUuid: 'u1', recipient: 'a@b.pl' }, http);
			await executeInvoiceTypeOperation.call(ctx, 'final', 'sendEmail', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1];
			expect(opts.url).toBe('https://api.infakt.pl/invoices/u1/deliver_via_email.json');
		});
	});

	describe('markPaid', () => {
		// Synchronous, as for advances: /final_invoices/{uuid}/paid.json answers
		// { uuid, number, status: 'success' } (production test account, 2026-11-02).
		it('calls the synchronous POST /final_invoices/{uuid}/paid.json', async () => {
			const http = jest.fn().mockResolvedValue({ uuid: 'u1', number: '1/RZL/11/2026', status: 'success' });
			const ctx = ctxWith({ invoiceUuid: 'u1', paidDate: '2026-05-19' }, http);
			const result = await executeInvoiceTypeOperation.call(ctx, 'final', 'markPaid', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1];
			expect(opts.url).toBe('https://api.infakt.pl/final_invoices/u1/paid.json');
			expect(result).toEqual({ uuid: 'u1', number: '1/RZL/11/2026', status: 'success' });
		});

		it('refuses getPaidStatus without calling the API - there is no task to look up', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'final', 'getPaidStatus', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(/not supported/i);
			expect(http).not.toHaveBeenCalled();
		});
	});

	describe('markAccounted', () => {
		it('calls PUT /invoices/{uuid}/mark_as_accounted.json', async () => {
			const http = jest.fn().mockResolvedValue({});
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			await executeInvoiceTypeOperation.call(ctx, 'final', 'markAccounted', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1];
			expect(opts.url).toBe('https://api.infakt.pl/invoices/u1/mark_as_accounted.json');
		});
	});
});
