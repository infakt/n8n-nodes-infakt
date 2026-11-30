import type { IExecuteFunctions, INode } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { executeInvoiceTypeOperation } from '../nodes/InFakt/InvoiceExecute';
import { pairCorrectionLines } from '../nodes/InFakt/mappers';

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

// The invoice being corrected, as GET /invoices/{id}.json returns it.
const ORIGINAL = {
	id: 12345,
	uuid: 'orig-uuid-1',
	number: '2/11/2026',
	invoice_date: '2026-11-02',
	client_id: 77,
	services: [
		{ id: 1, name: 'Correction line', tax_symbol: '23', unit: 'szt.', quantity: 1, unit_net_price: 8000, net_price: 8000, gross_price: 9840 },
	],
};

// Answers the lookup of the original with ORIGINAL and every other call with `response`.
function routed(response: unknown): jest.Mock {
	return jest.fn(async (_cred: string, opts: { method: string; url: string }) =>
		opts.method === 'GET' && /\/invoices\/\d+\.json$/.test(opts.url) ? ORIGINAL : response,
	);
}

function postBody(http: jest.Mock): Record<string, unknown> {
	const call = http.mock.calls.find((c) => c[1].method === 'POST');
	return (call![1].body as Record<string, Record<string, unknown>>).corrective_invoice;
}

// Valid params for a corrective create
const VALID_CREATE_PARAMS = {
	parent_id: 12345,
	correction_reason: 'mistake',
	payment_method: 'transfer',
	currency: 'PLN',
	client_id: 42,
	services: {
		item: [
			{ name: 'Correction line', quantity: 1, unit_net_price: 5000, tax_symbol: '23' },
		],
	},
	servicesJson: '',
	waitForCompletion: false,
};

// ---------------------------------------------------------------------------
// Corrective-specific validations (NEW — these must fail before implementation)
// ---------------------------------------------------------------------------

describe('corrective invoice validations via executeInvoiceTypeOperation', () => {
	it('corrective create rejects missing correction_reason', async () => {
		const http = jest.fn();
		const ctx = ctxWith({
			parent_id: 99,
			services: { item: [{ name: 'A', unit_net_price: 100, tax_symbol: '23' }] },
			servicesJson: '',
		}, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'corrective', 'create', 0, 'https://api.infakt.pl/api/v3'),
		).rejects.toThrow(/correction_reason/i);
	});

	it('corrective create rejects invalid correction_reason value', async () => {
		const http = jest.fn();
		const ctx = ctxWith({
			parent_id: 99,
			correction_reason: 'invalid_value',
			client_id: 42,
			services: { item: [{ name: 'A', unit_net_price: 100, tax_symbol: '23' }] },
			servicesJson: '',
		}, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'corrective', 'create', 0, 'https://api.infakt.pl/api/v3'),
		).rejects.toThrow(/"mistake" or "other"/i);
	});

	it('corrective create requires confirmation_date when confirmation=true', async () => {
		const http = jest.fn();
		const ctx = ctxWith({
			parent_id: 99,
			correction_reason: 'mistake',
			confirmation: true,
			client_id: 42,
			services: { item: [{ name: 'A', unit_net_price: 100, tax_symbol: '23' }] },
			servicesJson: '',
		}, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'corrective', 'create', 0, 'https://api.infakt.pl/api/v3'),
		).rejects.toThrow(/Confirmation Date/i);
	});

	// Through /invoices with kind vat_correction inFakt issues a plain VAT invoice instead.
	it('corrective create posts a corrective_invoice with no kind', async () => {
		const http = routed({ invoice_task_reference_number: 'r' });
		const ctx = ctxWith({
			parent_id: 99,
			correction_reason: 'mistake',
			client_id: 1,
			services: { item: [{ name: 'A', unit_net_price: 100, tax_symbol: '23', quantity: 1 }] },
			servicesJson: '',
			waitForCompletion: false,
		}, http);
		await executeInvoiceTypeOperation.call(ctx, 'corrective', 'create', 0, 'https://api.infakt.pl/api/v3');
		expect(postBody(http).kind).toBeUndefined();
	});

	it('corrective create with confirmation=true and confirmation_date succeeds', async () => {
		const http = routed({ invoice_task_reference_number: 'r2' });
		const ctx = ctxWith({
			...VALID_CREATE_PARAMS,
			confirmation: true,
			confirmation_date: '2024-09-15',
		}, http);
		const result = await executeInvoiceTypeOperation.call(ctx, 'corrective', 'create', 0, 'https://api.infakt.pl/api/v3');
		expect(result).toMatchObject({ invoice_task_reference_number: 'r2' });
	});
});

// ---------------------------------------------------------------------------
// create — full behaviour
// ---------------------------------------------------------------------------

describe('corrective create via executeInvoiceTypeOperation', () => {
	it('reads the original and posts to /async/corrective_invoices.json linked by its uuid', async () => {
		const http = routed({ invoice_task_reference_number: 'abc-123', processing_code: 100 });
		const ctx = ctxWith(VALID_CREATE_PARAMS, http);

		const result = await executeInvoiceTypeOperation.call(ctx, 'corrective', 'create', 0, 'https://api.infakt.pl');
		expect(result).toMatchObject({ invoice_task_reference_number: 'abc-123' });

		expect(http.mock.calls[0][1]).toMatchObject({ method: 'GET', url: 'https://api.infakt.pl/invoices/12345.json' });
		const opts = http.mock.calls[1][1];
		expect(opts.method).toBe('POST');
		expect(opts.url).toBe('https://api.infakt.pl/async/corrective_invoices.json');
		const body = postBody(http);
		expect(body).toMatchObject({
			corrected_invoice_number: '2/11/2026',
			corrected_invoice_uuid: 'orig-uuid-1',
			corrected_invoice_date: '2026-11-02',
			correction_reason: 'mistake',
			payment_method: 'transfer',
			client_id: 42,
		});
		// The uuid is what links the correction (inFakt sets parent_id from it); parent_id itself
		// is not a field inFakt takes on create.
		expect(body.parent_id).toBeUndefined();
	});

	it('names the original, not the correction, when the original is not found', async () => {
		const http = jest.fn().mockRejectedValue({ httpCode: '404' });
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, parent_id: 999999999 }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'corrective', 'create', 0, 'https://api.infakt.pl'),
		).rejects.toThrow('Original invoice 999999999 not found');
		expect(http).toHaveBeenCalledTimes(1);
	});

	// inFakt refuses a correction unless each line comes as it was and as it should be.
	it('pairs every line with the line of the original it corrects', async () => {
		const http = routed({ invoice_task_reference_number: 'r' });
		const ctx = ctxWith(VALID_CREATE_PARAMS, http);

		await executeInvoiceTypeOperation.call(ctx, 'corrective', 'create', 0, 'https://api.infakt.pl');
		expect(postBody(http).services).toEqual([
			{ name: 'Correction line', tax_symbol: '23', unit: 'szt.', quantity: 1, unit_net_price: 8000, group: 1, correction: false },
			{ name: 'Correction line', tax_symbol: '23', quantity: 1, unit_net_price: 5000, group: 1, correction: true },
		]);
	});

	it('posts to the async task route and polls the correction task list', async () => {
		const http = jest.fn(async (_c: string, opts: { method: string; url: string }) => {
			if (opts.method === 'GET' && opts.url.endsWith('/invoices/12345.json')) return ORIGINAL;
			if (opts.method === 'POST') return { invoice_task_reference_number: 'ref-1' };
			return { processing_code: 200, invoice_uuid: 'corr-1' };
		});
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, waitForCompletion: true }, http);

		await executeInvoiceTypeOperation.call(ctx, 'corrective', 'create', 0, 'https://api.infakt.pl');
		expect(http.mock.calls[2][1].url).toBe('https://api.infakt.pl/async/corrective_invoices/status/ref-1.json');
	});

	it('throws when parent_id missing (required on create)', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, parent_id: 0 }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'corrective', 'create', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(NodeOperationError);
	});

	it('throws when correction_reason missing', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, correction_reason: '' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'corrective', 'create', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(/correction_reason/i);
	});

	it('throws when correction_reason is not "mistake" or "other"', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, correction_reason: 'invalid' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'corrective', 'create', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(/"mistake" or "other"/i);
	});

	it('throws when confirmation=true but confirmation_date is missing', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, confirmation: true, confirmation_date: '' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'corrective', 'create', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(/Confirmation Date/i);
	});

	it('accepts confirmation=true with confirmation_date', async () => {
		const http = routed({ invoice_task_reference_number: 'r' });
		const ctx = ctxWith({
			...VALID_CREATE_PARAMS,
			confirmation: true,
			confirmation_date: '2024-09-15',
		}, http);
		const result = await executeInvoiceTypeOperation.call(ctx, 'corrective', 'create', 0, 'https://api.infakt.pl');
		expect(result).toMatchObject({ invoice_task_reference_number: 'r' });

		expect(postBody(http)).toMatchObject({
			confirmation: true,
			confirmation_date: '2024-09-15',
		});
	});

	it('throws when services is empty', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, services: { item: [] } }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'corrective', 'create', 0, 'https://api.infakt.pl'),
		).rejects.toThrow('At least one service');
	});

	it('throws when service is missing name', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, services: { item: [{ unit_net_price: 100 }] } }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'corrective', 'create', 0, 'https://api.infakt.pl'),
		).rejects.toThrow('Name (name) is required');
	});

	it('takes the client from the original when none is given', async () => {
		const http = routed({ invoice_task_reference_number: 'r' });
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, client_id: 0 }, http);

		await executeInvoiceTypeOperation.call(ctx, 'corrective', 'create', 0, 'https://api.infakt.pl');
		expect(postBody(http).client_id).toBe(77);
	});

	it('rejects invalid currency code', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, currency: 'pl' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'corrective', 'create', 0, 'https://api.infakt.pl'),
		).rejects.toThrow('Currency code');
	});

	it('rejects invalid NIP for PL client', async () => {
		const http = jest.fn();
		const ctx = ctxWith({
			...VALID_CREATE_PARAMS,
			client_id: 0,
			client_company_name: 'Acme',
			client_country: 'PL',
			client_tax_code: '1234567890',
		}, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'corrective', 'create', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(NodeOperationError);
	});
});

// ---------------------------------------------------------------------------
// getAsyncStatus
// ---------------------------------------------------------------------------

describe('corrective getAsyncStatus', () => {
	it('calls GET /async/corrective_invoices/status/{ref}.json', async () => {
		const http = jest.fn().mockResolvedValue({ processing_code: 200, invoice_uuid: 'corr-1' });
		const ctx = ctxWith({ asyncReference: 'ref-uuid-1' }, http);

		const result = await executeInvoiceTypeOperation.call(ctx, 'corrective', 'getAsyncStatus', 0, 'https://api.infakt.pl');
		expect(result).toEqual({ processing_code: 200, invoice_uuid: 'corr-1' });

		const opts = http.mock.calls[0][1];
		expect(opts.method).toBe('GET');
		expect(opts.url).toBe('https://api.infakt.pl/async/corrective_invoices/status/ref-uuid-1.json');
	});

	it('throws when reference is empty', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ asyncReference: '' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'corrective', 'getAsyncStatus', 0, 'https://api.infakt.pl'),
		).rejects.toThrow('Async Reference is required');
	});
});

// ---------------------------------------------------------------------------
// get
// ---------------------------------------------------------------------------

describe('corrective get', () => {
	it('calls GET /corrective_invoices/{uuid}.json', async () => {
		const http = jest.fn().mockResolvedValue({ uuid: 'corr-uuid', status: 'draft' });
		const ctx = ctxWith({ invoiceUuid: 'corr-uuid' }, http);

		const result = await executeInvoiceTypeOperation.call(ctx, 'corrective', 'get', 0, 'https://api.infakt.pl');
		expect(result).toEqual({ uuid: 'corr-uuid', status: 'draft' });

		const opts = http.mock.calls[0][1];
		expect(opts.method).toBe('GET');
		expect(opts.url).toBe('https://api.infakt.pl/corrective_invoices/corr-uuid.json');
	});

	it('throws when UUID empty', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ invoiceUuid: '' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'corrective', 'get', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(/UUID is required/);
	});
});

// ---------------------------------------------------------------------------
// find — the correction collection holds nothing but corrections
// ---------------------------------------------------------------------------

describe('corrective find', () => {
	it('calls GET /corrective_invoices.json and returns entities', async () => {
		const http = jest.fn().mockResolvedValue({ entities: [{ uuid: 'a' }, { uuid: 'b' }], count: 2, size: 2 });
		const ctx = ctxWith({ searchBy: 'all', limit: 50, offset: 0, returnAll: false }, http);

		const result = await executeInvoiceTypeOperation.call(ctx, 'corrective', 'find', 0, 'https://api.infakt.pl');
		expect(result).toEqual([{ uuid: 'a' }, { uuid: 'b' }]);

		const opts = http.mock.calls[0][1];
		expect(opts.method).toBe('GET');
		expect(opts.url).toBe('https://api.infakt.pl/corrective_invoices.json');
		expect((opts.qs as Record<string, unknown>).limit).toBe(50);
		// Corrections have a collection of their own, and those issued before the uuid link carry no
		// parent_id, so filtering on it would hide them.
		expect((opts.qs as Record<string, string>)['q[parent_id_not_null]']).toBeUndefined();
	});
});

// ---------------------------------------------------------------------------
// update
// ---------------------------------------------------------------------------

describe('corrective update', () => {
	it('calls PUT /corrective_invoices/{uuid}.json and adds was_updated flag', async () => {
		const http = jest.fn().mockResolvedValue({ uuid: 'corr-uuid' });
		const ctx = ctxWith({ invoiceUuid: 'corr-uuid', notes: 'updated', servicesJson: '' }, http);

		const result = await executeInvoiceTypeOperation.call(ctx, 'corrective', 'update', 0, 'https://api.infakt.pl');
		expect(result).toMatchObject({ uuid: 'corr-uuid', was_updated: true });

		const opts = http.mock.calls.find((c) => c[1].method === 'PUT')![1];
		expect(opts.method).toBe('PUT');
		expect(opts.url).toBe('https://api.infakt.pl/corrective_invoices/corr-uuid.json');
		expect((opts.body as Record<string, Record<string, unknown>>).corrective_invoice).toMatchObject({ notes: 'updated' });
	});

	// New lines pair up with the correction's own "as it was" lines, kept in group order.
	it('pairs new lines with the lines the correction already holds as they were', async () => {
		const http = jest.fn(async (_c: string, opts: { method: string; body?: unknown }) =>
			opts.method === 'GET'
				? { services: [
					{ name: 'B', tax_symbol: '8', quantity: 2, unit_net_price: 5000, group: 2, correction: false },
					{ name: 'A', tax_symbol: '23', quantity: 1, unit_net_price: 10000, group: 1, correction: false },
					{ name: 'A', tax_symbol: '23', quantity: 1, unit_net_price: 8000, group: 1, correction: true },
				] }
				: { uuid: 'corr-uuid' },
		);
		const ctx = ctxWith({
			invoiceUuid: 'corr-uuid',
			servicesJson: JSON.stringify([{ name: 'A', tax_symbol: '23', quantity: 1, unit_net_price: 7000 }]),
		}, http);

		await executeInvoiceTypeOperation.call(ctx, 'corrective', 'update', 0, 'https://api.infakt.pl');
		const put = http.mock.calls.find((c) => c[1].method === 'PUT')![1];
		const services = (put.body as Record<string, Record<string, Array<Record<string, unknown>>>>).corrective_invoice.services;
		expect(services.map((s) => [s.name, s.group, s.correction, s.quantity, s.unit_net_price])).toEqual([
			['A', 1, false, 1, 10000],
			['A', 1, true, 1, 7000],
			['B', 2, false, 2, 5000],
			['B', 2, true, 0, 5000],
		]);
	});

	it('throws when UUID empty', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ invoiceUuid: '', servicesJson: '' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'corrective', 'update', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(/UUID is required/);
	});

	it('does not require services on update', async () => {
		const http = jest.fn().mockResolvedValue({});
		const ctx = ctxWith({ invoiceUuid: 'corr-uuid', servicesJson: '' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'corrective', 'update', 0, 'https://api.infakt.pl'),
		).resolves.toBeDefined();
	});
});

// ---------------------------------------------------------------------------
// delete
// ---------------------------------------------------------------------------

describe('corrective delete', () => {
	it('calls DELETE /corrective_invoices/{uuid}.json and returns deletion summary', async () => {
		const http = jest.fn().mockResolvedValue({});
		const ctx = ctxWith({ invoiceUuid: 'corr-uuid' }, http);

		const result = await executeInvoiceTypeOperation.call(ctx, 'corrective', 'delete', 0, 'https://api.infakt.pl');
		// deleteKey = 'correctiveInvoiceUuid' in config
		expect(result).toMatchObject({ deleted: true, correctiveInvoiceUuid: 'corr-uuid' });

		const opts = http.mock.calls[0][1];
		expect(opts.method).toBe('DELETE');
		expect(opts.url).toBe('https://api.infakt.pl/corrective_invoices/corr-uuid.json');
	});
});

// ---------------------------------------------------------------------------
// getPdf
// ---------------------------------------------------------------------------

describe('corrective getPdf', () => {
	it('requests PDF with arraybuffer encoding', async () => {
		const http = jest.fn().mockResolvedValue(Buffer.from('%PDF-1.4', 'binary'));
		const ctx = ctxWith({ invoiceUuid: 'corr-uuid', documentType: 'duplicate', locale: 'en' }, http);

		const result = await executeInvoiceTypeOperation.call(ctx, 'corrective', 'getPdf', 0, 'https://api.infakt.pl');
		expect(result).toMatchObject({
			json: expect.objectContaining({ filename: 'corrective-invoice-corr-uuid.pdf' }),
			binary: expect.objectContaining({ data: expect.anything() }),
		});

		const opts = http.mock.calls[0][1];
		expect(opts.method).toBe('GET');
		expect(opts.url).toBe('https://api.infakt.pl/corrective_invoices/corr-uuid/pdf.json');
		expect((opts.qs as Record<string, string>).document_type).toBe('duplicate');
		expect((opts.qs as Record<string, string>).locale).toBe('en');
		expect(opts.encoding).toBe('arraybuffer');
	});

	it('defaults to original/pl when params omitted', async () => {
		const http = jest.fn().mockResolvedValue(Buffer.from('%PDF-1.4', 'binary'));
		const ctx = ctxWith({ invoiceUuid: 'corr-uuid' }, http);

		await executeInvoiceTypeOperation.call(ctx, 'corrective', 'getPdf', 0, 'https://api.infakt.pl');
		const opts = http.mock.calls[0][1];
		expect((opts.qs as Record<string, string>).document_type).toBe('original');
		expect((opts.qs as Record<string, string>).locale).toBe('pl');
	});
});

// ---------------------------------------------------------------------------
// sendEmail
// ---------------------------------------------------------------------------

describe('corrective sendEmail', () => {
	it('calls POST /corrective_invoices/{uuid}/deliver_via_email.json', async () => {
		const http = jest.fn().mockResolvedValue({ delivered: true });
		const ctx = ctxWith({
			invoiceUuid: 'corr-uuid',
			printType: 'original',
			locale: 'pl',
			recipient: 'foo@bar.com',
			sendCopy: true,
		}, http);

		const result = await executeInvoiceTypeOperation.call(ctx, 'corrective', 'sendEmail', 0, 'https://api.infakt.pl');
		expect(result).toEqual({ delivered: true, sent: true, correctiveInvoiceUuid: 'corr-uuid' });

		const opts = http.mock.calls[0][1];
		expect(opts.method).toBe('POST');
		expect(opts.url).toBe('https://api.infakt.pl/corrective_invoices/corr-uuid/deliver_via_email.json');
		expect((opts.body as Record<string, unknown>).print_type).toBe('original');
		expect((opts.body as Record<string, unknown>).recipient).toBe('foo@bar.com');
		expect((opts.body as Record<string, unknown>).send_copy).toBe(true);
	});

	it('rejects invalid recipient email', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ invoiceUuid: 'corr-uuid', recipient: 'not-an-email' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'corrective', 'sendEmail', 0, 'https://api.infakt.pl'),
		).rejects.toThrow();
	});
});

// ---------------------------------------------------------------------------
// markPaid
// ---------------------------------------------------------------------------

describe('corrective markPaid', () => {
	// The async route answers 404 for a correction; its own collection marks it at once with a 204.
	it('calls POST /corrective_invoices/{uuid}/paid.json', async () => {
		const http = jest.fn().mockResolvedValue(undefined);
		const ctx = ctxWith({
			invoiceUuid: 'corr-uuid',
			paidDate: '2024-09-20',
			allowCorrection: true,
		}, http);

		const result = await executeInvoiceTypeOperation.call(ctx, 'corrective', 'markPaid', 0, 'https://api.infakt.pl');
		expect(result).toEqual({ uuid: 'corr-uuid', status: 'paid' });

		const opts = http.mock.calls[0][1];
		expect(opts.method).toBe('POST');
		expect(opts.url).toBe('https://api.infakt.pl/corrective_invoices/corr-uuid/paid.json');
		expect((opts.body as Record<string, unknown>).paid_date).toBe('2024-09-20');
		expect((opts.body as Record<string, unknown>).allow_correction).toBe(true);
	});

	it('throws when UUID empty', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ invoiceUuid: '' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'corrective', 'markPaid', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(/UUID is required/);
	});
});

// ---------------------------------------------------------------------------
// markAccounted
// ---------------------------------------------------------------------------

// inFakt has no accounting route for a correction - both collections answer 404.
describe('corrective markAccounted and getPaidStatus', () => {
	it.each(['markAccounted', 'getPaidStatus'])('refuses %s', async (op) => {
		const http = jest.fn();
		const ctx = ctxWith({ invoiceUuid: 'corr-uuid' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'corrective', op, 0, 'https://api.infakt.pl'),
		).rejects.toThrow(/not supported/);
		expect(http).not.toHaveBeenCalled();
	});
});

describe('pairCorrectionLines', () => {
	const before = [
		{ id: 1, name: 'A', tax_symbol: '23', quantity: 1, unit_net_price: 10000, gross_price: 12300 },
		{ id: 2, name: 'B', tax_symbol: '8', quantity: 2, unit_net_price: 5000, gross_price: 10800 },
	];

	it('sends a line left out with quantity 0 and pairs a new line with an empty one', () => {
		const lines = pairCorrectionLines(before.slice(0, 1), [
			{ name: 'A', tax_symbol: '23', quantity: 1, unit_net_price: 9000 },
			{ name: 'C', tax_symbol: '23', quantity: 3, unit_net_price: 100 },
		]);
		expect(lines).toEqual([
			{ name: 'A', tax_symbol: '23', quantity: 1, unit_net_price: 10000, group: 1, correction: false },
			{ name: 'A', tax_symbol: '23', quantity: 1, unit_net_price: 9000, group: 1, correction: true },
			{ name: 'C', tax_symbol: '23', quantity: 0, unit_net_price: 100, group: 2, correction: false },
			{ name: 'C', tax_symbol: '23', quantity: 3, unit_net_price: 100, group: 2, correction: true },
		]);
		expect(pairCorrectionLines(before, [before[0]]).slice(2)).toEqual([
			expect.objectContaining({ name: 'B', group: 2, correction: false, quantity: 2 }),
			expect.objectContaining({ name: 'B', group: 2, correction: true, quantity: 0 }),
		]);
	});

	it('passes lines that already say how they pair through untouched', () => {
		const given = [{ name: 'A', group: 1, correction: false }, { name: 'A', group: 1, correction: true }];
		expect(pairCorrectionLines(before, given)).toBe(given);
	});
});
