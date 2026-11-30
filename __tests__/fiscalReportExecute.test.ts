import type { IExecuteFunctions, INode } from 'n8n-workflow';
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
		},
	} as unknown as IExecuteFunctions;
}

const VALID_CREATE_PARAMS = {
	currency: 'PLN',
	invoice_date: '2026-05-20',
	sale_date: '2026-05-20',
	services: { item: [{ name: 'Sprzedaż 23%', quantity: 1, gross_price: 12300, tax_symbol: '23' }] },
	servicesJson: '',
	waitForCompletion: false,
};

describe('fiscal report via executeInvoiceTypeOperation', () => {
	it('throws for unsupported operation', async () => {
		const http = jest.fn();
		const ctx = ctxWith({}, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'fiscal', 'bogus', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(/not supported/i);
	});

	describe('create', () => {
		it('fiscal create posts to /async/fiscal_reports.json with fiscal_report envelope and requires services', async () => {
			const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'r' });
			const ctx = ctxWith(
				{
					services: { item: [{ name: 'Sprzedaż 23%', gross_price: 12300, tax_symbol: '23' }] },
					servicesJson: '',
					waitForCompletion: false,
				},
				http,
			);
			await executeInvoiceTypeOperation.call(ctx, 'fiscal', 'create', 0, 'https://api.infakt.pl/api/v3');
			const opts = http.mock.calls[0][1];
			expect(opts.url).toBe('https://api.infakt.pl/api/v3/async/fiscal_reports.json');
			expect(((opts.body as Record<string, unknown>).fiscal_report as Record<string, unknown[]>).services).toHaveLength(1);
		});

		it('calls POST /async/fiscal_reports.json with { fiscal_report } envelope', async () => {
			const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'ref-1', processing_code: 100 });
			const ctx = ctxWith(VALID_CREATE_PARAMS, http);
			const result = await executeInvoiceTypeOperation.call(ctx, 'fiscal', 'create', 0, 'https://api.infakt.pl');
			expect(result).toEqual(expect.objectContaining({ invoice_task_reference_number: 'ref-1' }));
			const opts = http.mock.calls[0][1];
			expect(opts.method).toBe('POST');
			expect(opts.url).toBe('https://api.infakt.pl/async/fiscal_reports.json');
			expect((opts.body as Record<string, unknown>).fiscal_report).toEqual(
				expect.objectContaining({
					services: expect.arrayContaining([expect.objectContaining({ name: 'Sprzedaż 23%' })]),
				}),
			);
		});

		it('does NOT require a client (no client_id field in fiscal config)', async () => {
			const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'ref-1' });
			// No client_id, no client_company_name, no client_last_name — should succeed
			const ctx = ctxWith(VALID_CREATE_PARAMS, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'fiscal', 'create', 0, 'https://api.infakt.pl'),
			).resolves.toBeDefined();
		});

		it('throws when services empty', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ ...VALID_CREATE_PARAMS, services: { item: [] } }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'fiscal', 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('At least one service');
		});

		it('throws when service missing name', async () => {
			const http = jest.fn();
			const ctx = ctxWith(
				{ ...VALID_CREATE_PARAMS, services: { item: [{ gross_price: 100 }] } },
				http,
			);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'fiscal', 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Name (name) is required');
		});

		it('rejects a line priced by net alone - the endpoint prices a report by gross', async () => {
			// The API answers this with "Cena netto musi być różna od zera", which names neither
			// the line nor the field, so the node has to be the one that explains it.
			const http = jest.fn();
			const ctx = ctxWith(
				{
					...VALID_CREATE_PARAMS,
					services: { item: [{ name: 'Sprzedaż 23%', quantity: 1, unit_net_price: 10000, tax_symbol: '23' }] },
				},
				http,
			);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'fiscal', 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(/Gross Price \(gross_price\) is required/);
			expect(http).not.toHaveBeenCalled();
		});

		it('never sends a net unit price on a fiscal line, even when one is typed in', async () => {
			// unit_net_price is not part of the fiscal line schema; sending it would be ignored
			// by the API while looking, in the workflow, as though it had been applied.
			const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'ref-1' });
			const ctx = ctxWith(
				{
					...VALID_CREATE_PARAMS,
					services: { item: [{ name: 'Sprzedaż 23%', quantity: 1, gross_price: 12300, unit_net_price: 10000, tax_symbol: '23' }] },
				},
				http,
			);
			await executeInvoiceTypeOperation.call(ctx, 'fiscal', 'create', 0, 'https://api.infakt.pl');
			const body = http.mock.calls[0][1].body as { fiscal_report: { services: Array<Record<string, unknown>> } };
			expect(body.fiscal_report.services[0]).not.toHaveProperty('unit_net_price');
			expect(body.fiscal_report.services[0].gross_price).toBe(12300);
		});

		it('rejects a line without a VAT rate before calling the API', async () => {
			// inFakt answers "Stawka VAT nie może być pusta" without naming the line (sandbox, 2026-11-05).
			const http = jest.fn();
			const ctx = ctxWith(
				{ ...VALID_CREATE_PARAMS, services: { item: [{ name: 'Sprzedaż', gross_price: 12300 }] } },
				http,
			);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'fiscal', 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Service #1: Tax Symbol (tax_symbol) is required on a fiscal report line');
			expect(http).not.toHaveBeenCalled();
		});

		it('throws when service missing price', async () => {
			const http = jest.fn();
			const ctx = ctxWith(
				{ ...VALID_CREATE_PARAMS, services: { item: [{ name: 'X' }] } },
				http,
			);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'fiscal', 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(/Gross Price \(gross_price\) is required/);
		});

		// inFakt drops both without a word, so the node no longer offers or sends them.
		it('sends no sale date and no currency', async () => {
			const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'ref-1', processing_code: 100 });
			const ctx = ctxWith({ ...VALID_CREATE_PARAMS, currency: 'EUR', sale_date: '2026-05-01' }, http);
			await executeInvoiceTypeOperation.call(ctx, 'fiscal', 'create', 0, 'https://api.infakt.pl');
			const report = (http.mock.calls[0][1].body as Record<string, Record<string, unknown>>).fiscal_report;
			expect(report).not.toHaveProperty('currency');
			expect(report).not.toHaveProperty('sale_date');
		});

		it('maps 401 to "Invalid API key"', async () => {
			const http = jest.fn().mockRejectedValue({ httpCode: '401' });
			const ctx = ctxWith(VALID_CREATE_PARAMS, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'fiscal', 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Invalid API key');
		});
	});

	describe('getAsyncStatus', () => {
		it('calls GET /async/fiscal_reports/status/{ref}.json', async () => {
			const http = jest.fn().mockResolvedValue({ processing_code: 200 });
			const ctx = ctxWith({ asyncReference: 'r1' }, http);
			await executeInvoiceTypeOperation.call(ctx, 'fiscal', 'getAsyncStatus', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1];
			expect(opts.url).toBe('https://api.infakt.pl/async/fiscal_reports/status/r1.json');
		});

		it('throws when reference empty', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ asyncReference: '' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'fiscal', 'getAsyncStatus', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Async Reference is required');
		});
	});

	describe('get', () => {
		it('calls GET /fiscal_reports/{uuid}.json', async () => {
			const http = jest.fn().mockResolvedValue({ uuid: 'u1' });
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			await executeInvoiceTypeOperation.call(ctx, 'fiscal', 'get', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1];
			expect(opts.url).toBe('https://api.infakt.pl/fiscal_reports/u1.json');
		});

		it('throws when UUID empty', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ invoiceUuid: '' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'fiscal', 'get', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('UUID is required');
		});

		it('maps 404 to "Fiscal Report not found"', async () => {
			const http = jest.fn().mockRejectedValue({ httpCode: '404' });
			const ctx = ctxWith({ invoiceUuid: 'x' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'fiscal', 'get', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Fiscal Report not found');
		});
	});

	describe('find', () => {
		it('calls GET /fiscal_reports.json with limit/offset', async () => {
			const http = jest.fn().mockResolvedValue({ entities: [] });
			const ctx = ctxWith({ searchBy: 'all', returnAll: false, limit: 50, offset: 0 }, http);
			await executeInvoiceTypeOperation.call(ctx, 'fiscal', 'find', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1];
			expect(opts.url).toBe('https://api.infakt.pl/fiscal_reports.json');
			expect((opts.qs as Record<string, unknown>).limit).toBe(50);
		});

		it('does NOT add kind_eq filter (endpoint already scopes to fiscal)', async () => {
			const http = jest.fn().mockResolvedValue({ entities: [] });
			const ctx = ctxWith({ searchBy: 'all', returnAll: false, limit: 10, offset: 0 }, http);
			await executeInvoiceTypeOperation.call(ctx, 'fiscal', 'find', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1];
			expect((opts.qs as Record<string, unknown>)['q[kind_eq]']).toBeUndefined();
		});

		// inFakt ignores q[sale_date_*] on fiscal reports and returns the whole list.
		it('refuses a sale date search kept in an old workflow instead of returning everything', async () => {
			const http = jest.fn().mockResolvedValue({ entities: [] });
			const ctx = ctxWith({ searchBy: 'sale_date_from', query: '2026-05-01', returnAll: false, limit: 10, offset: 0 }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'fiscal', 'find', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(/cannot be searched by "sale_date_from"/);
			expect(http).not.toHaveBeenCalled();
		});

		// n8n hands a hidden Query over empty; the reason must still be the criterion, not the query.
		it('names the criterion, not the empty query, when the form no longer shows the query', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ searchBy: 'sale_date_from', query: '', returnAll: false, limit: 10, offset: 0 }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'fiscal', 'find', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(/cannot be searched by "sale_date_from"/);
		});

		it('maps invoice_date_from search to Ransack key', async () => {
			const http = jest.fn().mockResolvedValue({ entities: [] });
			const ctx = ctxWith({ searchBy: 'invoice_date_from', query: '2026-05-01', returnAll: false, limit: 10, offset: 0 }, http);
			await executeInvoiceTypeOperation.call(ctx, 'fiscal', 'find', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1];
			expect((opts.qs as Record<string, unknown>)['q[invoice_date_gteq]']).toBe('2026-05-01');
		});

		it('returns empty array when entities missing', async () => {
			const http = jest.fn().mockResolvedValue({});
			const ctx = ctxWith({ searchBy: 'all', returnAll: false, limit: 50, offset: 0 }, http);
			const result = await executeInvoiceTypeOperation.call(ctx, 'fiscal', 'find', 0, 'https://api.infakt.pl');
			expect(result).toEqual([]);
		});
	});

	describe('delete', () => {
		it('calls DELETE /fiscal_reports/{uuid}.json and returns fiscalReportUuid', async () => {
			const http = jest.fn().mockResolvedValue({});
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			const result = await executeInvoiceTypeOperation.call(ctx, 'fiscal', 'delete', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ deleted: true, fiscalReportUuid: 'u1' });
			const opts = http.mock.calls[0][1];
			expect(opts.url).toBe('https://api.infakt.pl/fiscal_reports/u1.json');
		});

		it('throws when UUID empty', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ invoiceUuid: '' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'fiscal', 'delete', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('UUID is required');
		});
	});
});
