import type { IExecuteFunctions, INode } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { executeInvoiceTypeOperation } from '../nodes/InFakt/InvoiceExecute';
import { invoiceDescription } from '../nodes/InFakt/InvoiceDescription';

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
	currency: 'EUR',
	country: 'DE',
	issue_date: '2026-05-20',
	service_date: '2026-05-20',
	payment_date: '2026-05-20',
	client_first_name: 'Hans',
	client_last_name: 'Schmidt',
	sale_type: 'service',
	service_type: 'broadcasting',
	service_place_primary: 'billing_address',
	tax_rate: 19,
	services: { item: [{ name: 'OSS service', quantity: 1, unit_net_price: 10000, tax_rate: 19 }] },
	servicesJson: '',
	waitForCompletion: false,
};

// ---------------------------------------------------------------------------
// OSS-specific validations (gated cfg.type === 'oss')
// ---------------------------------------------------------------------------

describe('OSS invoice validations via executeInvoiceTypeOperation', () => {
	it('rejects sale_type=goods', async () => {
		const http = jest.fn();
		const ctx = ctxWith({
			country: 'DE', client_first_name: 'J', client_last_name: 'K',
			service_type: 'electronic', service_place_primary: 'DE',
			tax_rate: 19, sale_type: 'goods',
			services: { item: [{ name: 'A', unit_net_price: 100, tax_rate: 19 }] },
			servicesJson: '',
		}, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl/api/v3'),
		).rejects.toThrow(/sale_type|service/i);
	});

	it('rejects invalid service_type (not in allowed enum)', async () => {
		const http = jest.fn();
		const ctx = ctxWith({
			...VALID_CREATE_PARAMS,
			service_type: 'invalid_type',
		}, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl/api/v3'),
		).rejects.toThrow(/service_type|broadcasting|electronic|telecommunications/i);
	});

	it('rejects non-numeric tax_rate', async () => {
		const http = jest.fn();
		const ctx = ctxWith({
			...VALID_CREATE_PARAMS,
			tax_rate: 'not-a-number',
		}, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl/api/v3'),
		).rejects.toThrow(/tax_rate/i);
	});

	it('rejects service_date in the future (after today)', async () => {
		const http = jest.fn();
		const ctx = ctxWith({
			...VALID_CREATE_PARAMS,
			service_date: '2099-12-31',
		}, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl/api/v3'),
		).rejects.toThrow(/Service Date \(service_date\) 2099-12-31 cannot be in the future/);
	});

	// sale_date is not an OSS field; inFakt dropped it and dated the service today.
	it('sends the date as service_date, never sale_date', async () => {
		const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'r' });
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, service_date: '2026-05-18' }, http);
		await executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl/api/v3');
		const body = (http.mock.calls[0][1].body as Record<string, Record<string, unknown>>).oss_invoice;
		expect(body.service_date).toBe('2026-05-18');
		expect(body).not.toHaveProperty('sale_date');
	});

	it('leaves the payment date to inFakt to check', async () => {
		// inFakt wants it no later than the service date; the node does not duplicate that rule.
		for (const payment_date of ['2026-05-01', '2026-05-30']) {
			const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'r' });
			const ctx = ctxWith({ ...VALID_CREATE_PARAMS, service_date: '2026-05-20', payment_date }, http);
			await executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl/api/v3');
			expect(http).toHaveBeenCalled();
		}
	});

	it('accepts all three valid service_type values', async () => {
		for (const svc of ['broadcasting', 'electronic', 'telecommunications']) {
			const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'r' });
			const ctx = ctxWith({ ...VALID_CREATE_PARAMS, service_type: svc }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl/api/v3'),
			).resolves.toMatchObject({ invoice_task_reference_number: 'r' });
		}
	});
});

// ---------------------------------------------------------------------------
// create — full behaviour
// ---------------------------------------------------------------------------

describe('OSS create via executeInvoiceTypeOperation', () => {
	it('calls POST /async/oss_invoices.json with oss_invoice envelope', async () => {
		const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'ref-1' });
		const ctx = ctxWith(VALID_CREATE_PARAMS, http);

		const result = await executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl');
		expect(result).toMatchObject({ invoice_task_reference_number: 'ref-1' });

		const opts = http.mock.calls[0][1] as { method: string; url: string; body: Record<string, unknown> };
		expect(opts.method).toBe('POST');
		expect(opts.url).toBe('https://api.infakt.pl/async/oss_invoices.json');
		expect(opts.body).toHaveProperty('oss_invoice');
		expect(opts.body.oss_invoice).toMatchObject({
			country: 'DE',
			currency: 'EUR',
			client_first_name: 'Hans',
			client_last_name: 'Schmidt',
			sale_type: 'service',
			service_type: 'broadcasting',
			service_place_primary: 'billing_address',
			tax_rate: 19,
		});
	});

	it('OSS create uses OSS service fields (tax_rate present, tax_symbol absent)', async () => {
		const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'r' });
		const ctx = ctxWith(VALID_CREATE_PARAMS, http);
		await executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl/api/v3');
		const body = http.mock.calls[0][1].body as { oss_invoice: { services: Array<Record<string, unknown>> } };
		const svc = body.oss_invoice.services[0];
		expect(svc).toHaveProperty('tax_rate');
		expect(svc).not.toHaveProperty('tax_symbol');
	});

	it('omits empty optional fields from payload', async () => {
		const http = jest.fn().mockResolvedValue({});
		const ctx = ctxWith(VALID_CREATE_PARAMS, http);
		await executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl');
		const body = http.mock.calls[0][1].body as { oss_invoice: Record<string, unknown> };
		expect(body.oss_invoice).not.toHaveProperty('client_email');
		expect(body.oss_invoice).not.toHaveProperty('notes');
	});

	it('throws when client_first_name missing (required on create)', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, client_first_name: '' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(NodeOperationError);
	});

	it('throws when client_last_name missing (required on create)', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, client_last_name: '' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(NodeOperationError);
	});

	it('throws when country missing (required on create)', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, country: '' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(NodeOperationError);
	});

	it('throws when service_type missing (required on create)', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, service_type: '' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(NodeOperationError);
	});

	it('throws when sale_type missing (regression: required on create)', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, sale_type: '' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(/sale type is required/i);
	});

	it('throws when client_email is malformed (regression: format validation)', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, client_email: 'not-an-email' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(/email/i);
	});

	it('throws when tax_rate missing (required on create)', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, tax_rate: '' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(NodeOperationError);
	});

	it('throws when services empty', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, services: { item: [] } }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl'),
		).rejects.toThrow('At least one service');
	});

	it('rejects invalid currency code', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, currency: 'eu' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl'),
		).rejects.toThrow('Currency code');
	});

	it('rejects invalid country code', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, country: 'Germany' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(NodeOperationError);
	});

	it('maps 401 to "Invalid API key"', async () => {
		const http = jest.fn().mockRejectedValue({ httpCode: '401' });
		const ctx = ctxWith(VALID_CREATE_PARAMS, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl'),
		).rejects.toThrow('Invalid API key');
	});
});

// ---------------------------------------------------------------------------
// getAsyncStatus
// ---------------------------------------------------------------------------

describe('OSS getAsyncStatus via executeInvoiceTypeOperation', () => {
	it('calls GET /async/oss_invoices/status/{ref}.json', async () => {
		const http = jest.fn().mockResolvedValue({ processing_code: 200 });
		const ctx = ctxWith({ asyncReference: 'r1' }, http);
		await executeInvoiceTypeOperation.call(ctx, 'oss', 'getAsyncStatus', 0, 'https://api.infakt.pl');
		expect(http.mock.calls[0][1].url).toBe('https://api.infakt.pl/async/oss_invoices/status/r1.json');
	});

	it('throws when asyncReference empty', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ asyncReference: '' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'getAsyncStatus', 0, 'https://api.infakt.pl'),
		).rejects.toThrow('Async Reference');
	});
});

// ---------------------------------------------------------------------------
// get
// ---------------------------------------------------------------------------

describe('OSS get via executeInvoiceTypeOperation', () => {
	it('calls GET /oss_invoices/{uuid}.json', async () => {
		const http = jest.fn().mockResolvedValue({});
		const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
		await executeInvoiceTypeOperation.call(ctx, 'oss', 'get', 0, 'https://api.infakt.pl');
		expect(http.mock.calls[0][1].url).toBe('https://api.infakt.pl/oss_invoices/u1.json');
	});

	it('throws when UUID empty', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ invoiceUuid: '' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'get', 0, 'https://api.infakt.pl'),
		).rejects.toThrow('Invoice OSS UUID is required');
	});
});

// ---------------------------------------------------------------------------
// find
// ---------------------------------------------------------------------------

describe('OSS find via executeInvoiceTypeOperation', () => {
	it('returns entities array from response', async () => {
		const http = jest.fn().mockResolvedValue({ entities: [{ id: 1 }, { id: 2 }], metainfo: { count: 2, total_count: 2 } });
		const ctx = ctxWith({ searchBy: 'all', limit: 50, offset: 0, returnAll: false }, http);
		const result = await executeInvoiceTypeOperation.call(ctx, 'oss', 'find', 0, 'https://api.infakt.pl');
		expect(result).toEqual([{ id: 1 }, { id: 2 }]);
	});

	it('refuses a country search - inFakt has none that works', async () => {
		// q[country_eq] is recognised and matches nothing, whatever value it is given; the other
		// spellings are unknown keys, and an unknown key returns the whole collection. Either way
		// the answer is wrong, so the form does not offer the search and an old workflow is told.
		const http = jest.fn().mockResolvedValue({ entities: [], metainfo: { count: 0, total_count: 0 } });
		const ctx = ctxWith({ searchBy: 'country', query: 'DE', limit: 50, offset: 0, returnAll: false }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'find', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(/cannot be searched by "country"/);
		expect(http).not.toHaveBeenCalled();
	});

	// q[service_type_eq] is keyed by the enum's position, not by the name the document reports:
	// sending 'electronic' matches nothing at all, which is how the search looked broken.
	it.each([
		['electronic', '1'],
		['broadcasting', '2'],
		['telecommunications', '3'],
		['Broadcasting', '2'],
		['  electronic  ', '1'],
	])('searches service_type %s as %s', async (query, expected) => {
		const http = jest.fn().mockResolvedValue({ entities: [], metainfo: { count: 0, total_count: 0 } });
		const ctx = ctxWith({ searchBy: 'service_type', query, limit: 50, offset: 0, returnAll: false }, http);
		await executeInvoiceTypeOperation.call(ctx, 'oss', 'find', 0, 'https://api.infakt.pl');
		expect(http.mock.calls[0][1].qs).toMatchObject({ 'q[service_type_eq]': expected });
	});

	it('passes an unrecognised service_type through untouched', async () => {
		// Someone who already knows the numbering, or a value inFakt adds later, is not helped by
		// having their query silently replaced with nothing.
		const http = jest.fn().mockResolvedValue({ entities: [], metainfo: { count: 0, total_count: 0 } });
		const ctx = ctxWith({ searchBy: 'service_type', query: '4', limit: 50, offset: 0, returnAll: false }, http);
		await executeInvoiceTypeOperation.call(ctx, 'oss', 'find', 0, 'https://api.infakt.pl');
		expect(http.mock.calls[0][1].qs).toMatchObject({ 'q[service_type_eq]': '4' });
	});

	it('leaves the other collections searching by name', async () => {
		// Only this one filter is keyed by position - /invoices answers q[kind_eq]=advance
		// correctly, and translating there would break it.
		const http = jest.fn().mockResolvedValue({ entities: [], metainfo: { count: 0, total_count: 0 } });
		const ctx = ctxWith({ searchBy: 'kind', query: 'advance', limit: 50, offset: 0, returnAll: false }, http);
		await executeInvoiceTypeOperation.call(ctx, 'advance', 'find', 0, 'https://api.infakt.pl');
		expect(http.mock.calls[0][1].qs).toMatchObject({ 'q[kind_eq]': 'advance' });
	});
});

// ---------------------------------------------------------------------------
// delete
// ---------------------------------------------------------------------------

describe('OSS delete via executeInvoiceTypeOperation', () => {
	it('calls DELETE and returns ossInvoiceUuid', async () => {
		const http = jest.fn().mockResolvedValue({});
		const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
		const result = await executeInvoiceTypeOperation.call(ctx, 'oss', 'delete', 0, 'https://api.infakt.pl');
		expect(result).toEqual({ deleted: true, ossInvoiceUuid: 'u1' });
	});
});

// ---------------------------------------------------------------------------
// getPdf
// ---------------------------------------------------------------------------

describe('OSS getPdf via executeInvoiceTypeOperation', () => {
	const PDF_BUFFER = Buffer.from('%PDF-1.4 fake', 'binary');

	it('requests PDF with arraybuffer encoding and returns binary data', async () => {
		const http = jest.fn().mockResolvedValue(PDF_BUFFER);
		const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
		const result = await executeInvoiceTypeOperation.call(ctx, 'oss', 'getPdf', 0, 'https://api.infakt.pl');
		expect(http.mock.calls[0][1].url).toBe('https://api.infakt.pl/oss_invoices/u1/pdf.json');
		expect(http.mock.calls[0][1].encoding).toBe('arraybuffer');
		expect(result).toMatchObject({
			json: expect.objectContaining({
				invoiceUuid: 'u1',
				mimeType: 'application/pdf',
			}),
			binary: expect.objectContaining({ data: expect.anything() }),
		});
	});
});

// ---------------------------------------------------------------------------
// sendEmail
// ---------------------------------------------------------------------------

describe('OSS sendEmail via executeInvoiceTypeOperation', () => {
	it('calls POST /oss_invoices/{uuid}/deliver_via_email.json', async () => {
		const http = jest.fn().mockResolvedValue({});
		const ctx = ctxWith({ invoiceUuid: 'u1', recipient: 'hans@example.de' }, http);
		await executeInvoiceTypeOperation.call(ctx, 'oss', 'sendEmail', 0, 'https://api.infakt.pl');
		expect(http.mock.calls[0][1].url).toBe('https://api.infakt.pl/oss_invoices/u1/deliver_via_email.json');
	});

	it('rejects invalid recipient email', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ invoiceUuid: 'u1', recipient: 'bad' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'sendEmail', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(NodeOperationError);
	});
});

// ---------------------------------------------------------------------------
// Operations not supported by OSS
// ---------------------------------------------------------------------------

describe('OSS unsupported operations', () => {
	it('rejects update (not in OSS operations)', async () => {
		const http = jest.fn();
		const ctx = ctxWith({}, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'update', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(/not supported/i);
	});

	it('rejects markPaid (not in OSS operations)', async () => {
		const http = jest.fn();
		const ctx = ctxWith({}, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'markPaid', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(/not supported/i);
	});

	it('rejects markAccounted (not in OSS operations)', async () => {
		const http = jest.fn();
		const ctx = ctxWith({}, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'oss', 'markAccounted', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(/not supported/i);
	});
});

describe('the destination VAT rate', () => {
	// inFakt applies the rate stated on the line. A document-level rate with bare lines gives
	// an invoice with VAT of zero - sandbox-verified: net 10000, tax 0, gross 10000.
	it('copies the document rate onto a line that does not state one', async () => {
		const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'ref-1' });
		const ctx = ctxWith(
			{
				...VALID_CREATE_PARAMS,
				tax_rate: '19',
				services: { item: [{ name: 'Usługa', quantity: 1, unit_net_price: 10000 }] },
				servicesJson: '',
			},
			http,
		);
		await executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl');
		const body = http.mock.calls[0][1].body as { oss_invoice: { services: Array<Record<string, unknown>> } };
		expect(body.oss_invoice.services[0].tax_rate).toBe('19');
	});

	it('leaves a line that states its own rate alone', async () => {
		const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'ref-1' });
		const ctx = ctxWith(
			{
				...VALID_CREATE_PARAMS,
				tax_rate: '19',
				services: { item: [{ name: 'Usługa', quantity: 1, unit_net_price: 10000, tax_rate: '21' }] },
				servicesJson: '',
			},
			http,
		);
		await executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl');
		const body = http.mock.calls[0][1].body as { oss_invoice: { services: Array<Record<string, unknown>> } };
		expect(body.oss_invoice.services[0].tax_rate).toBe('21');
	});

	it('fills lines handed in as JSON as well', async () => {
		const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'ref-1' });
		const ctx = ctxWith(
			{
				...VALID_CREATE_PARAMS,
				tax_rate: '19',
				servicesJson: '[{"name":"Usługa","quantity":1,"unit_net_price":10000}]',
			},
			http,
		);
		await executeInvoiceTypeOperation.call(ctx, 'oss', 'create', 0, 'https://api.infakt.pl');
		const body = http.mock.calls[0][1].body as { oss_invoice: { services: Array<Record<string, unknown>> } };
		expect(body.oss_invoice.services[0].tax_rate).toBe('19');
	});
});

describe('OSS languages', () => {
	const localeFor = (operation: string) =>
		invoiceDescription.find(
			(p) => p.name === 'locale'
				&& (p.displayOptions?.show?.operation as string[] | undefined)?.includes(operation)
				&& (p.displayOptions?.show?.invoiceType as string[] | undefined)?.includes('oss'),
		);
	const values = (operation: string) =>
		((localeFor(operation)?.options ?? []) as Array<{ value: string }>).map((o) => o.value);

	it('offers no Polish + English for the e-mail - inFakt refuses it', () => {
		expect(values('sendEmail')).toEqual(['pl', 'en']);
	});

	it('keeps Polish + English for the PDF, with a note that inFakt refuses it', () => {
		expect(values('getPdf')).toContain('pe');
		expect(localeFor('getPdf')?.description).toMatch(/refuses Polish \+ English/);
	});
});
