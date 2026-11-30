import type { IExecuteFunctions, INode } from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';
import {
	executeInternalInvoiceOperation,
	handleApiError,
} from '../nodes/InFakt/InternalInvoiceExecute';
import { internalInvoiceDescription } from '../nodes/InFakt/InternalInvoiceDescription';
import { mockExecuteCtx } from './mockExecuteContext';

const MOCK_NODE: INode = {
	id: 'test-node',
	name: 'Test Node',
	type: '@infakt/n8n-nodes-infakt.inFakt',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

function createMockContext(overrides: {
	params?: Record<string, unknown>;
	httpResponse?: unknown;
	httpError?: unknown;
}): IExecuteFunctions {
	const { params = {}, httpResponse = {}, httpError } = overrides;
	const httpMock = httpError
		? jest.fn().mockRejectedValue(httpError)
		: jest.fn().mockResolvedValue(httpResponse);

	return {
		getNodeParameter: jest.fn((name: string, _index: number, fallback?: unknown) => {
			return name in params ? params[name] : fallback ?? '';
		}),
		getNode: jest.fn(() => MOCK_NODE),
		helpers: {
			httpRequestWithAuthentication: httpMock,
		},
	} as unknown as IExecuteFunctions;
}

const VALID_CREATE_PARAMS = {
	transaction_kind_symbol: 'free_transfer_of_goods',
	currency: 'PLN',
	invoice_date: '2026-05-20',
	sale_date: '2026-05-20',
	services: { item: [{ tax_symbol: '23', net_price: 10000 }] },
};

describe('internal invoice handleApiError', () => {
	it('throws with "Internal Invoice not found" for 404', () => {
		expect(() => handleApiError({ httpCode: '404' }, MOCK_NODE)).toThrow('Internal Invoice not found');
	});
	it('throws with internal_invoices scope hint for 403', () => {
		expect(() => handleApiError({ httpCode: '403' }, MOCK_NODE)).toThrow(
			'api:invoices:read, api:invoices:write',
		);
	});
	it('throws generic NodeApiError for unknown status', () => {
		expect(() => handleApiError({ httpCode: '429' }, MOCK_NODE)).toThrow(NodeApiError);
	});
});

describe('executeInternalInvoiceOperation', () => {
	it('throws for unknown operation', async () => {
		const ctx = createMockContext({});
		await expect(
			executeInternalInvoiceOperation.call(ctx, 'bogus', 0, 'https://api.infakt.pl'),
		).rejects.toThrow('Unknown internal invoice operation: bogus');
	});

	describe('create', () => {
		it('refuses a line value that is not a whole number of grosze', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, servicesJson: '[{"tax_symbol":"23","net_price":"99.90"}]' },
			});
			await expect(executeInternalInvoiceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl')).rejects.toThrow(
				'Service #1: Net Price (net_price) must be a whole number of grosze',
			);
		});

		it('with Wait For Completion polls the task and returns the created invoice', async () => {
			const httpMock = jest
				.fn()
				.mockResolvedValueOnce({ invoice_task_reference_number: 'ref-fw', processing_code: 100 })
				.mockResolvedValueOnce({ processing_code: 201, invoice_uuid: 'fw-1' })
				.mockResolvedValueOnce({ uuid: 'fw-1', number: '1/FW/11/2026' });
			const ctx = createMockContext({ params: { ...VALID_CREATE_PARAMS, waitForCompletion: true } });
			(ctx.helpers as unknown as { httpRequestWithAuthentication: jest.Mock }).httpRequestWithAuthentication =
				httpMock;

			const result = await executeInternalInvoiceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl');

			expect(result).toEqual(expect.objectContaining({ number: '1/FW/11/2026', invoice_uuid: 'fw-1' }));
			expect(httpMock.mock.calls[1][1]).toEqual(
				expect.objectContaining({ url: 'https://api.infakt.pl/async/internal_invoices/status/ref-fw.json' }),
			);
			expect(httpMock.mock.calls[2][1]).toEqual(
				expect.objectContaining({ url: 'https://api.infakt.pl/internal_invoices/fw-1.json' }),
			);
		});

		it('with Wait For Completion fails the node when inFakt refuses the invoice', async () => {
			const httpMock = jest
				.fn()
				.mockResolvedValueOnce({ invoice_task_reference_number: 'ref-fw', processing_code: 100 })
				.mockResolvedValueOnce({ processing_code: 422, invoice_errors: { services: ['Błąd'] } });
			const ctx = createMockContext({ params: { ...VALID_CREATE_PARAMS, waitForCompletion: true } });
			(ctx.helpers as unknown as { httpRequestWithAuthentication: jest.Mock }).httpRequestWithAuthentication =
				httpMock;

			await expect(
				executeInternalInvoiceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(NodeApiError);
		});

		it('calls POST /async/internal_invoices.json with envelope { internal_invoice }', async () => {
			const ctx = createMockContext({
				params: VALID_CREATE_PARAMS,
				httpResponse: { invoice_task_reference_number: 'ref-1', processing_code: 100 },
			});
			const result = await executeInternalInvoiceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl');
			expect(result).toEqual(expect.objectContaining({ invoice_task_reference_number: 'ref-1' }));
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'POST',
					url: 'https://api.infakt.pl/async/internal_invoices.json',
					body: expect.objectContaining({
						internal_invoice: expect.objectContaining({
							transaction_kind_symbol: 'free_transfer_of_goods',
							services: [{ tax_symbol: '23', net_price: 10000 }],
						}),
					}),
				}),
			);
		});

		it('does not send a kind field (endpoint already disambiguates)', async () => {
			const ctx = createMockContext({
				params: VALID_CREATE_PARAMS,
				httpResponse: { invoice_task_reference_number: 'ref-1' },
			});
			await executeInternalInvoiceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			const body = httpMock.mock.calls[0][1].body;
			expect(body.internal_invoice.kind).toBeUndefined();
		});

		// Without itemIndex n8n could not say which item carried the broken JSON.
		it('names the item whose Services JSON does not parse', async () => {
			const ctx = createMockContext({ params: { ...VALID_CREATE_PARAMS, servicesJson: '[{' } });
			const error = await executeInternalInvoiceOperation
				.call(ctx, 'create', 2, 'https://api.infakt.pl')
				.catch((e: unknown) => e);
			expect(error).toMatchObject({
				message: 'Services JSON (servicesJson) must be a valid JSON array.',
				context: { itemIndex: 2 },
			});
		});

		it('throws when transaction_kind_symbol missing', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, transaction_kind_symbol: '' },
			});
			await expect(
				executeInternalInvoiceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Transaction Kind is required');
		});

		it('throws when transaction_kind_symbol not in allowed list', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, transaction_kind_symbol: 'bogus_kind' },
			});
			await expect(
				executeInternalInvoiceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(/Invalid Transaction Kind \(transaction_kind_symbol\) "bogus_kind"/);
		});

		it('throws when services empty', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, services: { item: [] } },
			});
			await expect(
				executeInternalInvoiceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('At least one service');
		});

		it('throws when a line has no rate', async () => {
			// inFakt: "Stawka VAT nie może być pusta" - reachable through JSON, where there is no default.
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, services: { item: [] }, servicesJson: '[{"net_price":100}]' },
			});
			await expect(
				executeInternalInvoiceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Tax Symbol (tax_symbol) is required');
		});

		it('throws when a line has no value', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, services: { item: [{ tax_symbol: '23' }] } },
			});
			await expect(
				executeInternalInvoiceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Net Price (net_price) or Gross Price (gross_price)');
		});

		it('explains why a unit price is not enough', async () => {
			// The shape every other invoice type takes - and the one inFakt refuses here.
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, services: { item: [] }, servicesJson: '[{"tax_symbol":"23","unit_net_price":10000,"quantity":2}]' },
			});
			await expect(
				executeInternalInvoiceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Unit Net Price (unit_net_price) is not accepted');
		});

		it.each([
			['net_price', { tax_symbol: '8', net_price: 5000 }],
			['gross_price', { tax_symbol: '8', gross_price: 5400 }],
		])('accepts a line valued by %s', async (_label, line) => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, services: { item: [line] } },
				httpResponse: { invoice_task_reference_number: 'ref-1' },
			});
			await executeInternalInvoiceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl');
			const body = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].body;
			expect(body.internal_invoice.services).toEqual([line]);
		});

		it('sends only what inFakt keeps on a line', async () => {
			// Name, quantity, unit and the rest are dropped by inFakt - sending them would suggest
			// they mean something. A line pasted from a VAT invoice is trimmed to rate and value.
			const ctx = createMockContext({
				params: {
					...VALID_CREATE_PARAMS,
					services: { item: [] },
					servicesJson: '[{"name":"X","quantity":3,"unit":"szt.","pkwiu":"1","discount":5,"tax_symbol":"23","net_price":3000}]',
				},
				httpResponse: { invoice_task_reference_number: 'ref-1' },
			});
			await executeInternalInvoiceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl');
			const body = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].body;
			expect(body.internal_invoice.services).toEqual([{ tax_symbol: '23', net_price: 3000 }]);
		});

		// inFakt drops both without a word, so the node no longer offers or sends them.
		it('sends no sale date and no currency', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, currency: 'EUR', sale_date: '2026-05-01' },
				httpResponse: { invoice_task_reference_number: 'ref-1', processing_code: 100 },
			});
			await executeInternalInvoiceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl');
			const body = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].body;
			expect(body.internal_invoice).not.toHaveProperty('currency');
			expect(body.internal_invoice).not.toHaveProperty('sale_date');
		});

		it('maps 401 to "Invalid API key"', async () => {
			const ctx = createMockContext({
				params: VALID_CREATE_PARAMS,
				httpError: { httpCode: '401' },
			});
			await expect(
				executeInternalInvoiceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Invalid API key');
		});
	});

	describe('getAsyncStatus', () => {
		it('calls GET /async/internal_invoices/status/{ref}.json', async () => {
			const ctx = createMockContext({
				params: { asyncReference: 'r1' },
				httpResponse: { processing_code: 200 },
			});
			await executeInternalInvoiceOperation.call(ctx, 'getAsyncStatus', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					url: 'https://api.infakt.pl/async/internal_invoices/status/r1.json',
				}),
			);
		});

		it('throws when reference empty', async () => {
			const ctx = createMockContext({ params: { asyncReference: '' } });
			await expect(
				executeInternalInvoiceOperation.call(ctx, 'getAsyncStatus', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Async Reference is required');
		});
	});

	describe('get', () => {
		it('calls GET /internal_invoices/{uuid}.json', async () => {
			const ctx = createMockContext({
				params: { internalInvoiceUuid: 'u1' },
				httpResponse: { uuid: 'u1' },
			});
			await executeInternalInvoiceOperation.call(ctx, 'get', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({ url: 'https://api.infakt.pl/internal_invoices/u1.json' }),
			);
		});

		it('throws when UUID empty', async () => {
			const ctx = createMockContext({ params: { internalInvoiceUuid: '' } });
			await expect(
				executeInternalInvoiceOperation.call(ctx, 'get', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Internal Invoice UUID is required');
		});

		it('maps 404 to "Internal Invoice not found"', async () => {
			const ctx = createMockContext({
				params: { internalInvoiceUuid: 'x' },
				httpError: { httpCode: '404' },
			});
			await expect(
				executeInternalInvoiceOperation.call(ctx, 'get', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Internal Invoice not found');
		});
	});

	describe('find', () => {
		it('calls GET /internal_invoices.json with first-page query params', async () => {
			const ctx = createMockContext({
				params: { searchBy: 'all', limit: 50 },
				httpResponse: { entities: [] },
			});
			await executeInternalInvoiceOperation.call(ctx, 'find', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					url: 'https://api.infakt.pl/internal_invoices.json',
					qs: expect.objectContaining({ limit: 50, offset: 0 }),
				}),
			);
		});

		it('does NOT add kind_eq filter (endpoint already scopes to internal)', async () => {
			const ctx = createMockContext({
				params: { searchBy: 'all', limit: 10, offset: 0 },
				httpResponse: { entities: [] },
			});
			await executeInternalInvoiceOperation.call(ctx, 'find', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			const qs = httpMock.mock.calls[0][1].qs;
			expect(qs['q[kind_eq]']).toBeUndefined();
		});

		it('refuses a transaction kind search - inFakt ignores the filter and would list everything', async () => {
			const ctx = createMockContext({
				params: {
					searchBy: 'transaction_kind_symbol',
					query: 'free_transfer_of_goods',
					limit: 10,
					offset: 0,
				},
				httpResponse: { entities: [] },
			});
			await expect(executeInternalInvoiceOperation.call(ctx, 'find', 0, 'https://api.infakt.pl')).rejects.toThrow(
				/Unknown Search By "transaction_kind_symbol"/,
			);
			expect(ctx.helpers.httpRequestWithAuthentication).not.toHaveBeenCalled();
		});

		it('returns empty array when entities missing', async () => {
			const ctx = createMockContext({
				params: { searchBy: 'all', limit: 50, offset: 0 },
				httpResponse: {},
			});
			const result = await executeInternalInvoiceOperation.call(ctx, 'find', 0, 'https://api.infakt.pl');
			expect(result).toEqual([]);
		});

		it('find walks all pages when Return All is set', async () => {
			const http = jest.fn()
				.mockResolvedValueOnce({ entities: Array.from({ length: 100 }, (_, i) => ({ id: i })) })
				.mockResolvedValueOnce({ entities: [{ id: 100 }] });
			const ctx = mockExecuteCtx(MOCK_NODE, { searchBy: 'all', returnAll: true, limit: 50 }, http);
			const res = (await executeInternalInvoiceOperation.call(ctx, 'find', 0, 'https://api.infakt.pl')) as unknown[];
			expect(res).toHaveLength(101);
			expect(http.mock.calls[0][1].url).toBe('https://api.infakt.pl/internal_invoices.json');
			expect(http.mock.calls[1][1].qs.offset).toBe(100);
		});
	});

	describe('update', () => {
		it('calls PUT /internal_invoices/{uuid}.json and adds was_updated', async () => {
			const ctx = createMockContext({
				params: { internalInvoiceUuid: 'u1', notes: 'updated' },
				httpResponse: { uuid: 'u1' },
			});
			const result = await executeInternalInvoiceOperation.call(ctx, 'update', 0, 'https://api.infakt.pl');
			expect(result).toEqual(expect.objectContaining({ was_updated: true }));
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'PUT',
					url: 'https://api.infakt.pl/internal_invoices/u1.json',
					body: expect.objectContaining({
						internal_invoice: expect.objectContaining({ notes: 'updated' }),
					}),
				}),
			);
		});

		it('does not require services on update', async () => {
			const ctx = createMockContext({
				params: { internalInvoiceUuid: 'u1', notes: 'updated' },
				httpResponse: {},
			});
			await expect(
				executeInternalInvoiceOperation.call(ctx, 'update', 0, 'https://api.infakt.pl'),
			).resolves.toBeDefined();
		});

		it('throws when UUID empty', async () => {
			const ctx = createMockContext({ params: { internalInvoiceUuid: '' } });
			await expect(
				executeInternalInvoiceOperation.call(ctx, 'update', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Internal Invoice UUID is required');
		});
	});

	describe('delete', () => {
		it('calls DELETE /internal_invoices/{uuid}.json and returns internalInvoiceUuid', async () => {
			const ctx = createMockContext({ params: { internalInvoiceUuid: 'u1' }, httpResponse: {} });
			const result = await executeInternalInvoiceOperation.call(ctx, 'delete', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ deleted: true, internalInvoiceUuid: 'u1' });
		});

		it('throws when UUID empty', async () => {
			const ctx = createMockContext({ params: { internalInvoiceUuid: '' } });
			await expect(
				executeInternalInvoiceOperation.call(ctx, 'delete', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Internal Invoice UUID is required');
		});
	});

	describe('getNextNumber', () => {
		it('calls GET /internal_invoices/next_number.json with optional date qs', async () => {
			const ctx = createMockContext({
				params: { nextNumberDate: '2026-05-20' },
				httpResponse: { next_number: 'FW/1/05/2026' },
			});
			await executeInternalInvoiceOperation.call(ctx, 'getNextNumber', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'GET',
					url: 'https://api.infakt.pl/internal_invoices/next_number.json',
					qs: expect.objectContaining({ date: '2026-05-20' }),
				}),
			);
		});

		it('omits date qs when not provided', async () => {
			const ctx = createMockContext({ params: {}, httpResponse: { next_number: 'FW/1/05/2026' } });
			await executeInternalInvoiceOperation.call(ctx, 'getNextNumber', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			const qs = httpMock.mock.calls[0][1].qs;
			expect(qs.date).toBeUndefined();
		});
	});

	describe('markAccounted', () => {
		it('calls PUT /internal_invoices/{uuid}/mark_as_accounted.json', async () => {
			const ctx = createMockContext({ params: { internalInvoiceUuid: 'u1' }, httpResponse: {} });
			await executeInternalInvoiceOperation.call(ctx, 'markAccounted', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'PUT',
					url: 'https://api.infakt.pl/internal_invoices/u1/mark_as_accounted.json',
				}),
			);
		});

		it('throws when UUID empty', async () => {
			const ctx = createMockContext({ params: { internalInvoiceUuid: '' } });
			await expect(
				executeInternalInvoiceOperation.call(ctx, 'markAccounted', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Internal Invoice UUID is required');
		});
	});
});

// Update drops the lines, so it must not offer a line input that it then ignores.
describe('internal invoice Update form', () => {
	it('offers no line input on Update', () => {
		const onUpdate = internalInvoiceDescription
			.filter((p) => (p.displayOptions?.show?.operation as string[] | undefined)?.includes('update'))
			.map((p) => p.name);
		expect(onUpdate).not.toContain('servicesJson');
		expect(onUpdate).not.toContain('services');
		expect(onUpdate).toContain('notes');
	});
});
