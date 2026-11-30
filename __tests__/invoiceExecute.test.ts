import type { IExecuteFunctions, INode } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import { executeInvoiceTypeOperation, handleApiError } from '../nodes/InFakt/InvoiceExecute';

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
			prepareBinaryData: jest.fn(async (buffer: Buffer, fileName: string, mimeType: string) => ({
				data: buffer.toString('base64'),
				mimeType,
				fileName,
			})),
		},
	} as unknown as IExecuteFunctions;
}

// ---------------------------------------------------------------------------
// A parameter that resolves to undefined must not crash the node
// ---------------------------------------------------------------------------

describe('string parameters that arrive as undefined', () => {
	// A node fed from a previous step gets its UUID through an expression, and an expression
	// over a failed or empty item resolves to undefined rather than to the field default. The
	// node used to call .trim() on that and fail with "Cannot read properties of undefined
	// (reading 'trim')", which names neither the field nor the node.
	it.each([
		['get', 'vat'],
		['delete', 'vat'],
		['getPdf', 'vat'],
		['markPaid', 'vat'],
		['get', 'corrective'],
		['get', 'advance'],
		['get', 'final'],
	])('%s on %s says which field is missing', async (operation, invoiceType) => {
		const ctx = createMockContext({ params: { invoiceUuid: undefined } });
		await expect(
			executeInvoiceTypeOperation.call(ctx, invoiceType, operation, 0, 'https://api.infakt.pl'),
		).rejects.toThrow(/UUID is required/i);
	});

	it('an undefined async reference is named too', async () => {
		const ctx = createMockContext({ params: { asyncReference: undefined } });
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'vat', 'getAsyncStatus', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(/reference/i);
	});

	it('an undefined servicesJson falls back to the services collection', async () => {
		const ctx = createMockContext({
			params: {
				servicesJson: undefined,
				services: { item: [{ name: 'Konsultacja', unit_net_price: 10000, tax_symbol: '23' }] },
				client_id: 42,
				kind: 'vat',
			},
			httpResponse: { invoice_task_reference_number: 'ref' },
		});

		await expect(
			executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl'),
		).resolves.toMatchObject({ invoice_task_reference_number: 'ref' });
	});
});

// ---------------------------------------------------------------------------
// handleApiError (invoice variant)
// ---------------------------------------------------------------------------

describe('invoice handleApiError', () => {
	it('throws with "Invoice not found" for 404', () => {
		expect(() => handleApiError({ httpCode: '404' }, MOCK_NODE)).toThrow('Invoice not found');
	});

	it('throws with invoice-scope hint for 403', () => {
		expect(() => handleApiError({ httpCode: '403' }, MOCK_NODE)).toThrow(
			'api:invoices:read, api:invoices:write',
		);
	});

	it('throws generic NodeApiError for unknown status', () => {
		expect(() => handleApiError({ httpCode: '429' }, MOCK_NODE)).toThrow(NodeApiError);
	});
});

// ---------------------------------------------------------------------------
// invoice (vat) standard + rich operations via executeInvoiceTypeOperation
// ---------------------------------------------------------------------------

describe('invoice (vat type) via executeInvoiceTypeOperation', () => {
	it('throws for an operation not supported by the type', async () => {
		const ctx = createMockContext({});
		await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'bogus', 0, 'https://api.infakt.pl')).rejects.toThrow(
			/not supported/i,
		);
	});

	// -----------------------------------------------------------------------
	// create
	// -----------------------------------------------------------------------

	describe('create', () => {
		const VALID_CREATE_PARAMS = {
			kind: 'vat',
			payment_method: 'transfer',
			currency: 'PLN',
			client_id: 42,
			services: {
				item: [
					{ name: 'Test service', quantity: 1, unit_net_price: 10000, tax_symbol: '23' },
				],
			},
		};

		it('refuses a price typed as PLN text before anything is sent', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, services: undefined, servicesJson: '[{"name":"X","unit_net_price":"123.45","quantity":1,"tax_symbol":"23"}]' },
			});

			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl')).rejects.toThrow(
				'Service #1: Unit Net Price (unit_net_price) must be a whole number of grosze',
			);
			expect(ctx.helpers.httpRequestWithAuthentication as jest.Mock).not.toHaveBeenCalled();
		});

		// inFakt keeps the given number and refuses a taken one with duplicated_number when asked
		// to check (sandbox, 2026-11-05).
		it('sends an own number together with the duplicate check', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, number: ' FV/7/11/2026 ', check_duplicate_number: true },
				httpResponse: { invoice_task_reference_number: 'abc-123', processing_code: 100 },
			});
			await executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl');
			const body = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].body;
			expect(body.invoice).toEqual(expect.objectContaining({ number: 'FV/7/11/2026', check_duplicate_number: true }));
		});

		it('leaves the number to inFakt when none is given', async () => {
			const ctx = createMockContext({
				params: VALID_CREATE_PARAMS,
				httpResponse: { invoice_task_reference_number: 'abc-123', processing_code: 100 },
			});
			await executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl');
			const body = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].body;
			expect(body.invoice).not.toHaveProperty('number');
		});

		it('calls POST /async/invoices.json with invoice payload', async () => {
			const ctx = createMockContext({
				params: VALID_CREATE_PARAMS,
				httpResponse: {
					invoice_task_reference_number: 'abc-123',
					processing_code: 100,
				},
			});

			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl');
			expect(result).toEqual(
				expect.objectContaining({ invoice_task_reference_number: 'abc-123' }),
			);

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'POST',
					url: 'https://api.infakt.pl/async/invoices.json',
					body: expect.objectContaining({
						invoice: expect.objectContaining({
							kind: 'vat',
							payment_method: 'transfer',
							client_id: 42,
							services: expect.arrayContaining([
								expect.objectContaining({ name: 'Test service' }),
							]),
						}),
					}),
				}),
			);
		});

		it('throws when no services provided', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, services: { item: [] } },
			});

			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl')).rejects.toThrow(
				'At least one service',
			);
		});

		// Without itemIndex n8n could not say which item carried the broken JSON.
		it('names the item whose Services JSON is not an array', async () => {
			const ctx = createMockContext({ params: { ...VALID_CREATE_PARAMS, servicesJson: '{"name":"x"}' } });
			const error = await executeInvoiceTypeOperation
				.call(ctx, 'vat', 'create', 3, 'https://api.infakt.pl')
				.catch((e: unknown) => e);
			expect(error).toMatchObject({
				message: 'Services JSON (servicesJson) must be a JSON array (e.g. [{...}, {...}]).',
				context: { itemIndex: 3 },
			});
		});

		it('throws when service is missing name', async () => {
			const ctx = createMockContext({
				params: {
					...VALID_CREATE_PARAMS,
					services: { item: [{ unit_net_price: 10000 }] },
				},
			});

			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl')).rejects.toThrow(
				'Name (name) is required',
			);
		});

		it('throws when service has neither unit_net_price nor gross_price', async () => {
			const ctx = createMockContext({
				params: {
					...VALID_CREATE_PARAMS,
					services: { item: [{ name: 'X' }] },
				},
			});

			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl')).rejects.toThrow(
				'Unit Net Price (unit_net_price) or Gross Price (gross_price)',
			);
		});

		// A price of 0 in the table is "not given", and the message says so.
		it('explains that a 0 price in the table counts as not given', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, services: { item: [{ name: 'Gratis', unit_net_price: 0, gross_price: 0, quantity: 1 }] } },
			});
			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl')).rejects.toThrow(
				'a price of 0 counts as not given',
			);
		});

		// Services JSON is sent as given; inFakt answers a 0 price with its own refusal.
		it('passes a 0 price given in Services JSON on to inFakt', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, servicesJson: '[{"name":"Gratis","unit_net_price":0,"quantity":1,"tax_symbol":"23"}]' },
				httpResponse: { invoice_task_reference_number: 'ref' },
			});
			await executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl');
			const body = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].body;
			expect(body.invoice.services[0]).toEqual(expect.objectContaining({ unit_net_price: 0 }));
		});

		it('sends a quantity of 0 typed in the table instead of dropping it', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, services: { item: [{ name: 'X', unit_net_price: 100, quantity: 0, tax_symbol: '23' }] } },
				httpResponse: { invoice_task_reference_number: 'ref' },
			});
			await executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl');
			const body = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].body;
			expect(body.invoice.services[0]).toEqual(expect.objectContaining({ quantity: 0 }));
		});

		it('throws when no client_id and no denormalized client info', async () => {
			const ctx = createMockContext({
				params: {
					...VALID_CREATE_PARAMS,
					client_id: 0,
					services: {
						item: [{ name: 'X', unit_net_price: 100 }],
					},
				},
			});

			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl')).rejects.toThrow(
				'Client ID or denormalized client fields',
			);
		});

		it('accepts denormalized client info instead of client_id', async () => {
			const ctx = createMockContext({
				params: {
					kind: 'vat',
					payment_method: 'transfer',
					client_id: 0,
					client_company_name: 'Acme',
					client_tax_code: '0001110009',
					client_country: 'PL',
					services: { item: [{ name: 'X', unit_net_price: 100 }] },
				},
				httpResponse: { invoice_task_reference_number: 'r' },
			});

			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl');
			expect(result).toEqual(expect.objectContaining({ invoice_task_reference_number: 'r' }));
		});

		// With client_country PL beside a Client ID inFakt checked a foreign VAT ID as a Polish NIP
		// and refused the invoice; left out, it takes the country from the client (E2E, 2026-11-04).
		it('leaves client_country out when a Client ID is given', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, client_country: '', sale_type: 'service' },
				httpResponse: { invoice_task_reference_number: 'r' },
			});
			await executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl');
			const body = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].body;
			expect(body.invoice).not.toHaveProperty('client_country');
			expect(body.invoice.sale_type).toBe('service');
		});

		it('defaults client_country to PL for a buyer typed in without one', async () => {
			const ctx = createMockContext({
				params: {
					...VALID_CREATE_PARAMS,
					client_id: 0,
					client_company_name: 'Acme',
					client_country: '',
					sale_type: '',
				},
				httpResponse: { invoice_task_reference_number: 'r' },
			});
			await executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl');
			const body = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].body;
			expect(body.invoice.client_country).toBe('PL');
			expect(body.invoice).not.toHaveProperty('sale_type');
		});

		it('rejects an unknown client country', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, client_country: 'XX' },
			});
			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl')).rejects.toThrow(
				'Unknown country code',
			);
		});

		// inFakt refuses a "zw" line without the legal basis (E2E, 2026-11-04).
		const ZW_PARAMS = {
			...VALID_CREATE_PARAMS,
			services: { item: [{ name: 'Szkolenie', quantity: 1, unit_net_price: 10000, tax_symbol: 'zw' }] },
		};

		it('refuses a "zw" line without a VAT exemption reason before anything is sent', async () => {
			const ctx = createMockContext({ params: { ...ZW_PARAMS, vat_exemption_reason: 0 } });
			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl')).rejects.toThrow(
				'VAT Exemption Reason is required',
			);
			expect(ctx.helpers.httpRequestWithAuthentication as jest.Mock).not.toHaveBeenCalled();
		});

		it('sends vat_exemption_reason at invoice level', async () => {
			const ctx = createMockContext({
				params: { ...ZW_PARAMS, vat_exemption_reason: 1 },
				httpResponse: { invoice_task_reference_number: 'r' },
			});
			await executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl');
			const body = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].body;
			expect(body.invoice.vat_exemption_reason).toBe(1);
		});

		it('does not send an unset (0) VAT exemption reason', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, vat_exemption_reason: 0 },
				httpResponse: { invoice_task_reference_number: 'r' },
			});
			await executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl');
			const body = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].body;
			expect(body.invoice).not.toHaveProperty('vat_exemption_reason');
		});

		it('rejects invalid currency code', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, currency: 'pl' },
			});
			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl')).rejects.toThrow(
				'Currency code',
			);
		});

		it('rejects invalid NIP for PL client', async () => {
			const ctx = createMockContext({
				params: {
					...VALID_CREATE_PARAMS,
					client_id: 0,
					client_company_name: 'Acme',
					client_country: 'PL',
					client_tax_code: '1234567890',
				},
			});
			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl')).rejects.toThrow(
				NodeOperationError,
			);
		});

		it('maps 401 to "Invalid API key"', async () => {
			const ctx = createMockContext({
				params: VALID_CREATE_PARAMS,
				httpError: { httpCode: '401' },
			});
			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl')).rejects.toThrow(
				'Invalid API key',
			);
		});

		it('waitForCompletion=true polls async status and returns final result', async () => {
			// First call: POST create → returns ref; Second call: GET status → in-progress (202); Third call: final result (200)
			const httpMock = jest.fn()
				.mockResolvedValueOnce({ invoice_task_reference_number: 'ref-poll-1', processing_code: 102 })
				.mockResolvedValueOnce({ processing_code: 202, invoice_uuid: null })
				.mockResolvedValueOnce({ processing_code: 200, invoice_uuid: 'inv-final' })
				.mockResolvedValueOnce({ uuid: 'inv-final', number: '7/11/2026', gross_price: 12300 });

			jest.useFakeTimers();
			const ctx = {
				getNodeParameter: jest.fn((name: string, _index: number, fallback?: unknown) => {
					const params: Record<string, unknown> = {
						...VALID_CREATE_PARAMS,
						waitForCompletion: true,
					};
					return name in params ? params[name] : fallback ?? '';
				}),
				getNode: jest.fn(() => MOCK_NODE),
				helpers: {
					httpRequestWithAuthentication: httpMock,
					prepareBinaryData: jest.fn(),
				},
			} as unknown as IExecuteFunctions;

			const resultPromise = executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl');
			await jest.runAllTimersAsync();
			const result = await resultPromise;

			jest.useRealTimers();

			// The finished document is read back, with the task fields kept on top.
			expect(result).toEqual(
				expect.objectContaining({
					processing_code: 200,
					invoice_uuid: 'inv-final',
					number: '7/11/2026',
					gross_price: 12300,
				}),
			);
			// POST + 2 status polls + read back
			expect(httpMock).toHaveBeenCalledTimes(4);
			expect(httpMock.mock.calls[1][1]).toEqual(
				expect.objectContaining({ url: 'https://api.infakt.pl/async/invoices/status/ref-poll-1.json' }),
			);
			expect(httpMock.mock.calls[3][1]).toEqual(
				expect.objectContaining({ method: 'GET', url: 'https://api.infakt.pl/invoices/inv-final.json' }),
			);
		});

		it('waitForCompletion=true keeps the status and warns when reading the invoice back fails', async () => {
			const httpMock = jest
				.fn()
				.mockResolvedValueOnce({ invoice_task_reference_number: 'ref-rb' })
				.mockResolvedValueOnce({ processing_code: 201, invoice_uuid: 'inv-rb' })
				.mockRejectedValueOnce({ httpCode: '404' });
			const ctx = {
				getNodeParameter: jest.fn((name: string, _index: number, fallback?: unknown) => {
					const params: Record<string, unknown> = { ...VALID_CREATE_PARAMS, waitForCompletion: true };
					return name in params ? params[name] : fallback ?? '';
				}),
				getNode: jest.fn(() => MOCK_NODE),
				helpers: { httpRequestWithAuthentication: httpMock, prepareBinaryData: jest.fn() },
			} as unknown as IExecuteFunctions;

			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl');

			expect(result).toEqual(
				expect.objectContaining({
					processing_code: 201,
					invoice_uuid: 'inv-rb',
					message: expect.stringContaining('Do not run the create again'),
				}),
			);
		});

		it('waitForCompletion=true returns raw response when ref field not found', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, waitForCompletion: true },
				httpResponse: { some_unknown_field: 'xyz', processing_code: 102 },
			});

			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ some_unknown_field: 'xyz', processing_code: 102 });
			// Only one HTTP call made (no polling)
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledTimes(1);
		});

		function pollingContext(statuses: unknown[]): IExecuteFunctions {
			const httpMock = jest.fn().mockResolvedValueOnce({ invoice_task_reference_number: 'ref-1', processing_code: 100 });
			for (const status of statuses) httpMock.mockResolvedValueOnce(status);
			httpMock.mockResolvedValue(statuses[statuses.length - 1]);

			return {
				getNodeParameter: jest.fn((name: string, _index: number, fallback?: unknown) => {
					const params: Record<string, unknown> = { ...VALID_CREATE_PARAMS, waitForCompletion: true };
					return name in params ? params[name] : fallback ?? '';
				}),
				getNode: jest.fn(() => MOCK_NODE),
				helpers: { httpRequestWithAuthentication: httpMock, prepareBinaryData: jest.fn() },
			} as unknown as IExecuteFunctions;
		}

		async function runPolling(ctx: IExecuteFunctions): Promise<unknown> {
			jest.useFakeTimers();
			// Handlers are attached before the clock moves: the rejection lands while the timers are
			// running, and a rejection nobody is listening to yet counts as unhandled.
			const settled = executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl').then(
				(value: unknown) => () => value,
				(error: unknown) => () => {
					throw error;
				},
			);
			await jest.runAllTimersAsync();
			jest.useRealTimers();
			return (await settled)();
		}

		// The task fails inside the payload: every HTTP call succeeded, so nothing reaches the error
		// mapper on its own. Returning this as a normal item let a workflow carry on e-mailing an
		// invoice that was never created.
		it('waitForCompletion=true fails the node when the task ends with errors', async () => {
			const ctx = pollingContext([
				{
					processing_code: 422,
					processing_description: 'Nie udało się stworzyć faktury',
					invoice_errors: {
						bank_name: ['Proszę podać nazwę banku.'],
						bank_account: ['Proszę podać poprawny numer konta.'],
					},
				},
			]);

			await expect(runPolling(ctx)).rejects.toThrow('Proszę podać nazwę banku.');
		});

		it('fails on errors reported alongside an in-progress code, as the sandbox does', async () => {
			const ctx = pollingContext([
				{ processing_code: 140, invoice_errors: { classification_symbol: ['Proszę wybrać kategorię.'] } },
			]);

			await expect(runPolling(ctx)).rejects.toThrow('classification_symbol: Proszę wybrać kategorię.');
		});

		it('does not fail the node when the poll budget runs out, because nothing has failed yet', async () => {
			const ctx = pollingContext([{ processing_code: 140 }]);

			const result = (await runPolling(ctx)) as Record<string, unknown>;
			expect(result.completed).toBe(false);
			expect(result.processing_code).toBe(140);
		});
	});

	// -----------------------------------------------------------------------
	// getAsyncStatus
	// -----------------------------------------------------------------------

	describe('getAsyncStatus', () => {
		it('calls GET /async/invoices/status/{ref}.json', async () => {
			const ctx = createMockContext({
				params: { asyncReference: 'ref-uuid-1' },
				httpResponse: { processing_code: 200, invoice_uuid: 'inv-1' },
			});

			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'getAsyncStatus', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ processing_code: 200, invoice_uuid: 'inv-1' });

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'GET',
					url: 'https://api.infakt.pl/async/invoices/status/ref-uuid-1.json',
				}),
			);
		});

		it('throws when reference is empty', async () => {
			const ctx = createMockContext({ params: { asyncReference: '' } });
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'vat', 'getAsyncStatus', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Async Reference is required');
		});
	});

	// -----------------------------------------------------------------------
	// get
	// -----------------------------------------------------------------------

	describe('get', () => {
		it('calls GET /invoices/{uuid}.json', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-uuid' },
				httpResponse: { uuid: 'inv-uuid', status: 'draft' },
			});

			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'get', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ uuid: 'inv-uuid', status: 'draft' });

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'GET',
					url: 'https://api.infakt.pl/invoices/inv-uuid.json',
				}),
			);
		});

		it('throws when UUID empty', async () => {
			const ctx = createMockContext({ params: { invoiceUuid: '' } });
			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'get', 0, 'https://api.infakt.pl')).rejects.toThrow(
				/UUID is required/,
			);
		});

		it('maps 404 to "Invoice not found"', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'missing' },
				httpError: { httpCode: '404' },
			});
			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'get', 0, 'https://api.infakt.pl')).rejects.toThrow(
				'Invoice not found',
			);
		});
	});

	// -----------------------------------------------------------------------
	// find
	// -----------------------------------------------------------------------

	describe('find', () => {
		it('calls GET /invoices.json and returns entities', async () => {
			const ctx = createMockContext({
				params: { searchBy: 'all', limit: 50, offset: 0, order: 'invoice_date desc' },
				httpResponse: { entities: [{ uuid: 'a' }, { uuid: 'b' }] },
			});

			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'find', 0, 'https://api.infakt.pl');
			expect(result).toEqual([{ uuid: 'a' }, { uuid: 'b' }]);

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'GET',
					url: 'https://api.infakt.pl/invoices.json',
					qs: expect.objectContaining({ limit: 50, offset: 0 }),
				}),
			);
		});

		it('narrows the listing to VAT invoices instead of the whole /invoices collection', async () => {
			const ctx = createMockContext({
				params: { searchBy: 'all', limit: 50, offset: 0 },
				httpResponse: { entities: [] },
			});

			await executeInvoiceTypeOperation.call(ctx, 'vat', 'find', 0, 'https://api.infakt.pl');

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock.mock.calls[0][1].qs).toEqual(
				expect.objectContaining({ 'q[kind_eq]': 'vat' }),
			);
		});

		it('lets a Kind search override that filter, which is how proformas are listed', async () => {
			const ctx = createMockContext({
				params: { searchBy: 'kind', query: 'proforma', limit: 50, offset: 0 },
				httpResponse: { entities: [] },
			});

			await executeInvoiceTypeOperation.call(ctx, 'vat', 'find', 0, 'https://api.infakt.pl');

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock.mock.calls[0][1].qs['q[kind_eq]']).toBe('proforma');
		});

		it('passes ransack filter for number search', async () => {
			const ctx = createMockContext({
				params: { searchBy: 'number', query: '1/01/2026', limit: 10, offset: 0 },
				httpResponse: { entities: [] },
			});

			await executeInvoiceTypeOperation.call(ctx, 'vat', 'find', 0, 'https://api.infakt.pl');

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock.mock.calls[0][1].qs).toEqual(
				expect.objectContaining({ 'q[number_eq]': '1/01/2026' }),
			);
		});

		it('returns empty array when no entities key', async () => {
			const ctx = createMockContext({
				params: { searchBy: 'all', limit: 50, offset: 0 },
				httpResponse: {},
			});

			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'find', 0, 'https://api.infakt.pl');
			expect(result).toEqual([]);
		});

		it('returnAll=true walks multiple pages and returns all items', async () => {
			// First page: full page of 100, second page: 3 items (signals end)
			const page1 = Array.from({ length: 100 }, (_, i) => ({ uuid: `p1-${i}` }));
			const page2 = [{ uuid: 'p2-0' }, { uuid: 'p2-1' }, { uuid: 'p2-2' }];

			const httpMock = jest.fn()
				.mockResolvedValueOnce({ entities: page1 })
				.mockResolvedValueOnce({ entities: page2 });

			const ctx = {
				getNodeParameter: jest.fn((name: string, _index: number, fallback?: unknown) => {
					const params: Record<string, unknown> = {
						returnAll: true,
						searchBy: 'all',
						limit: 50,
						offset: 0,
					};
					return name in params ? params[name] : fallback ?? '';
				}),
				getNode: jest.fn(() => MOCK_NODE),
				helpers: {
					httpRequestWithAuthentication: httpMock,
					prepareBinaryData: jest.fn(),
				},
			} as unknown as IExecuteFunctions;

			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'find', 0, 'https://api.infakt.pl');

			expect(result).toHaveLength(103);
			expect((result as { uuid: string }[])[0]).toEqual({ uuid: 'p1-0' });
			expect((result as { uuid: string }[])[102]).toEqual({ uuid: 'p2-2' });
			expect(httpMock).toHaveBeenCalledTimes(2);
		});
	});

	// -----------------------------------------------------------------------
	// update
	// -----------------------------------------------------------------------

	describe('update', () => {
		it('calls PUT /invoices/{uuid}.json with partial payload', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-1', notes: 'Updated note' },
				httpResponse: { uuid: 'inv-1' },
			});

			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'update', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ uuid: 'inv-1', was_updated: true });

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'PUT',
					url: 'https://api.infakt.pl/invoices/inv-1.json',
					body: { invoice: expect.objectContaining({ notes: 'Updated note' }) },
				}),
			);
		});

		it('skips services validation on update', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-1', notes: 'X' },
				httpResponse: {},
			});

			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'update', 0, 'https://api.infakt.pl')).resolves.toEqual(
				{ was_updated: true },
			);
		});

		it('sends line items on update and computes line gross from net + tax', async () => {
			// inFakt's PUT update requires both unit_net_price AND gross_price per item; the node
			// derives gross from the numeric tax_symbol when the caller omits it.
			const ctx = createMockContext({
				params: {
					invoiceUuid: 'inv-1',
					servicesJson: '[{"name":"Nowy towar","unit_net_price":12300,"quantity":2,"tax_symbol":"23"}]',
				},
				httpResponse: { uuid: 'inv-1' },
			});

			await executeInvoiceTypeOperation.call(ctx, 'vat', 'update', 0, 'https://api.infakt.pl');

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'PUT',
					url: 'https://api.infakt.pl/invoices/inv-1.json',
					body: {
						invoice: expect.objectContaining({
							services: expect.arrayContaining([
								// 12300 * 2 * 1.23 = 30258 groszy
								expect.objectContaining({ name: 'Nowy towar', unit_net_price: 12300, gross_price: 30258 }),
							]),
						}),
					},
				}),
			);
		});

		// The discount was ignored. Figures from inFakt's own pricing of the same line (sandbox).
		it('takes the line discount off before computing the gross', async () => {
			const ctx = createMockContext({
				params: {
					invoiceUuid: 'inv-1',
					servicesJson: '[{"name":"Rabat","unit_net_price":3333,"quantity":3,"tax_symbol":"23","discount":15}]',
				},
				httpResponse: { uuid: 'inv-1' },
			});
			await executeInvoiceTypeOperation.call(ctx, 'vat', 'update', 0, 'https://api.infakt.pl');
			const put = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls.find((c) => c[1].method === 'PUT');
			expect(put[1].body.invoice.services[0]).toEqual(expect.objectContaining({ unit_net_price: 3333, discount: 15, gross_price: 10454 }));
		});

		it('preserves an explicit gross_price on update (no recompute)', async () => {
			const ctx = createMockContext({
				params: {
					invoiceUuid: 'inv-1',
					servicesJson: '[{"name":"Z brutto","unit_net_price":10000,"quantity":1,"tax_symbol":"23","gross_price":99999}]',
				},
				httpResponse: {},
			});

			await executeInvoiceTypeOperation.call(ctx, 'vat', 'update', 0, 'https://api.infakt.pl');

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			const body = httpMock.mock.calls.find((c) => c[1].method === 'PUT')![1].body as { invoice: { services: Array<Record<string, unknown>> } };
			expect(body.invoice.services[0].gross_price).toBe(99999);
		});

		it('omits services on update when none provided (partial update preserved)', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-1', notes: 'X' },
				httpResponse: {},
			});

			await executeInvoiceTypeOperation.call(ctx, 'vat', 'update', 0, 'https://api.infakt.pl');

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			const body = httpMock.mock.calls.find((c) => c[1].method === 'PUT')![1].body as { invoice: Record<string, unknown> };
			expect(body.invoice).not.toHaveProperty('services');
			expect(body.invoice).toHaveProperty('notes', 'X');
		});

		// inFakt turns a sent or paid invoice back into a draft on any update (sandbox, 2026-11-05).
		describe('a sent or paid invoice', () => {
			const run = (state: string, allow: unknown) => {
				const ctx = createMockContext({ params: { invoiceUuid: 'inv-1', notes: 'X', allowUpdateIssued: allow } });
				const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
				httpMock.mockReset();
				httpMock.mockResolvedValueOnce({ uuid: 'inv-1', number: '7/11/2026', status: state }).mockResolvedValue({});
				return { ctx, httpMock };
			};

			it.each(['sent', 'paid'])('refuses to update a %s invoice', async (state) => {
				const { ctx, httpMock } = run(state, false);
				await expect(
					executeInvoiceTypeOperation.call(ctx, 'vat', 'update', 0, 'https://api.infakt.pl'),
				).rejects.toThrow(`Invoice VAT 7/11/2026 is ${state}`);
				expect(httpMock).toHaveBeenCalledTimes(1);
			});

			it('updates it when Allow Update of Sent or Paid Invoice is on', async () => {
				const { ctx, httpMock } = run('paid', true);
				await executeInvoiceTypeOperation.call(ctx, 'vat', 'update', 0, 'https://api.infakt.pl');
				expect(httpMock).toHaveBeenCalledTimes(1);
				expect(httpMock.mock.calls[0][1].method).toBe('PUT');
			});

			it('still refuses when an expression hands over the text "false"', async () => {
				const { ctx, httpMock } = run('paid', 'false');
				await expect(
					executeInvoiceTypeOperation.call(ctx, 'vat', 'update', 0, 'https://api.infakt.pl'),
				).rejects.toThrow('Invoice VAT 7/11/2026 is paid');
				expect(httpMock).toHaveBeenCalledTimes(1);
			});

			it.each(['draft', 'printed'])('updates a %s invoice', async (state) => {
				const { ctx, httpMock } = run(state, false);
				await executeInvoiceTypeOperation.call(ctx, 'vat', 'update', 0, 'https://api.infakt.pl');
				expect(httpMock.mock.calls.map((c) => c[1].method)).toEqual(['GET', 'PUT']);
			});
		});

		it('validates provided line items on update (name required)', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-1', servicesJson: '[{"unit_net_price":100}]' },
			});

			await expect(
				executeInvoiceTypeOperation.call(ctx, 'vat', 'update', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(/Name \(name\) is required/);
		});
	});

	// -----------------------------------------------------------------------
	// delete
	// -----------------------------------------------------------------------

	describe('delete', () => {
		it('calls DELETE /invoices/{uuid}.json and returns output', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-2' },
				httpResponse: undefined,
			});

			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'delete', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ deleted: true, invoiceUuid: 'inv-2' });

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'DELETE',
					url: 'https://api.infakt.pl/invoices/inv-2.json',
				}),
			);
		});
	});

	// -----------------------------------------------------------------------
	// getPdf
	// -----------------------------------------------------------------------

	describe('getPdf', () => {
		it('requests PDF with arraybuffer encoding and returns binary data', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-3', documentType: 'copy', locale: 'en' },
				httpResponse: Buffer.from('%PDF-1.4', 'binary'),
			});

			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'getPdf', 0, 'https://api.infakt.pl');

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'GET',
					url: 'https://api.infakt.pl/invoices/inv-3/pdf.json',
					qs: { document_type: 'copy', locale: 'en' },
					encoding: 'arraybuffer',
				}),
			);
			expect(result).toEqual(
				expect.objectContaining({
					json: expect.objectContaining({ invoiceUuid: 'inv-3', filename: 'vat-invoice-inv-3.pdf' }),
					binary: expect.objectContaining({ data: expect.anything() }),
				}),
			);
		});
	});

	// -----------------------------------------------------------------------
	// sendEmail
	// -----------------------------------------------------------------------

	describe('sendEmail', () => {
		it('calls POST /invoices/{uuid}/deliver_via_email.json', async () => {
			const ctx = createMockContext({
				params: {
					invoiceUuid: 'inv-4',
					printType: 'original',
					locale: 'pl',
					recipient: 'klient@example.com',
					sendCopy: true,
				},
				httpResponse: { delivered: true },
			});

			await executeInvoiceTypeOperation.call(ctx, 'vat', 'sendEmail', 0, 'https://api.infakt.pl');

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'POST',
					url: 'https://api.infakt.pl/invoices/inv-4/deliver_via_email.json',
					body: expect.objectContaining({
						print_type: 'original',
						locale: 'pl',
						recipient: 'klient@example.com',
						send_copy: true,
					}),
				}),
			);
		});

		it('reports the delivery when inFakt answers with an empty body', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-4', recipient: 'klient@example.com' },
				httpResponse: '',
			});

			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'sendEmail', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ sent: true, invoiceUuid: 'inv-4' });
		});

		it('rejects invalid recipient email', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-4', recipient: 'not-an-email' },
			});
			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'sendEmail', 0, 'https://api.infakt.pl')).rejects.toThrow(
				NodeOperationError,
			);
		});
	});

	// -----------------------------------------------------------------------
	// markPaid
	// -----------------------------------------------------------------------

	describe('markPaid', () => {
		it('calls POST /async/invoices/{uuid}/paid.json with paid_date', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-5', paidDate: '2026-05-15', allowCorrection: false },
				httpResponse: { processing_code: 100 },
			});

			await executeInvoiceTypeOperation.call(ctx, 'vat', 'markPaid', 0, 'https://api.infakt.pl');

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'POST',
					url: 'https://api.infakt.pl/async/invoices/inv-5/paid.json',
					body: expect.objectContaining({ paid_date: '2026-05-15' }),
				}),
			);
		});
	});

	// The paid route answers 404 to a numeric id that Get accepts (sandbox, 2026-11-05).
	// inFakt answers a refusal with 200 and the errors in the body, so the node must fail
	// even when it does not wait.
	describe('markPaid without Wait For Completion', () => {
		it('fails the node when the answer already carries a refusal', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-5', paidDate: '', allowCorrection: false, waitForCompletion: false },
				httpResponse: { processing_code: 422, invoice_errors: { paid_date: ['is invalid'] } },
			});
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'vat', 'markPaid', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(NodeApiError);
		});

		it('returns the queued task with the invoice uuid', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-5', paidDate: '', allowCorrection: false, waitForCompletion: false },
				httpResponse: { invoice_task_reference_number: 'ref-1', processing_code: 100 },
			});
			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'markPaid', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ invoice_task_reference_number: 'ref-1', processing_code: 100, invoice_uuid: 'inv-5' });
		});
	});

	describe('markPaid with a numeric id', () => {
		it('reads the document and marks it paid by its UUID', async () => {
			const ctx = createMockContext({ params: { invoiceUuid: '419045', paidDate: '', allowCorrection: false } });
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			httpMock.mockReset();
			httpMock
				.mockResolvedValueOnce({ id: 419045, uuid: 'u-419045' })
				.mockResolvedValueOnce({ invoice_task_reference_number: 'ref-1' });
			await executeInvoiceTypeOperation.call(ctx, 'vat', 'markPaid', 0, 'https://api.infakt.pl');
			expect(httpMock).toHaveBeenNthCalledWith(
				1,
				'inFaktApi',
				expect.objectContaining({ method: 'GET', url: 'https://api.infakt.pl/invoices/419045.json' }),
			);
			expect(httpMock).toHaveBeenNthCalledWith(
				2,
				'inFaktApi',
				expect.objectContaining({ method: 'POST', url: 'https://api.infakt.pl/async/invoices/u-419045/paid.json' }),
			);
		});

		it('says "not found" when no document has that id', async () => {
			const ctx = createMockContext({ params: { invoiceUuid: '1', paidDate: '', allowCorrection: false } });
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			httpMock.mockReset();
			httpMock.mockRejectedValue({ httpCode: '404' });
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'vat', 'markPaid', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Invoice not found');
			expect(httpMock).toHaveBeenCalledTimes(1);
		});
	});

	// inFakt answers 404 for a proforma (sandbox, 2026-11-05).
	describe('markPaid on a proforma', () => {
		function ctx404(uuid: string, getAnswer?: unknown) {
			const ctx = createMockContext({ params: { invoiceUuid: uuid, paidDate: '', allowCorrection: false } });
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			httpMock.mockReset();
			if (getAnswer === undefined) httpMock.mockRejectedValue({ httpCode: '404' });
			else httpMock.mockRejectedValueOnce({ httpCode: '404' }).mockResolvedValueOnce(getAnswer);
			return { ctx, httpMock };
		}

		it('says a proforma cannot be marked paid instead of "not found"', async () => {
			const { ctx, httpMock } = ctx404('pf-1', { uuid: 'pf-1', kind: 'proforma' });
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'vat', 'markPaid', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('inFakt does not mark a proforma as paid');
			expect(httpMock).toHaveBeenLastCalledWith(
				'inFaktApi',
				expect.objectContaining({ method: 'GET', url: 'https://api.infakt.pl/invoices/pf-1.json' }),
			);
		});

		it('keeps "not found" for an invoice that really is missing', async () => {
			const { ctx } = ctx404('gone');
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'vat', 'markPaid', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Invoice not found');
		});

		it('keeps "not found" for a VAT invoice', async () => {
			const { ctx } = ctx404('v-1', { uuid: 'v-1', kind: 'vat' });
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'vat', 'markPaid', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Invoice not found');
		});
	});

	describe('markPaid with Wait For Completion', () => {
		function waitCtx(httpMock: jest.Mock): IExecuteFunctions {
			const params: Record<string, unknown> = {
				invoiceUuid: 'inv-5', paidDate: '2026-05-15', allowCorrection: false, waitForCompletion: true,
			};
			return {
				getNodeParameter: jest.fn((name: string, _index: number, fallback?: unknown) =>
					name in params ? params[name] : fallback ?? '',
				),
				getNode: jest.fn(() => MOCK_NODE),
				helpers: { httpRequestWithAuthentication: httpMock, prepareBinaryData: jest.fn() },
			} as unknown as IExecuteFunctions;
		}

		it('polls the task and returns the invoice with its paid status', async () => {
			jest.useFakeTimers();
			const httpMock = jest.fn()
				.mockResolvedValueOnce({ invoice_task_reference_number: 'paid-ref', processing_code: 100 })
				.mockResolvedValueOnce({ processing_code: 140 })
				.mockResolvedValueOnce({ processing_code: 200, invoice_task_reference_number: 'paid-ref' })
				.mockResolvedValueOnce({ uuid: 'inv-5', number: '3/11/2026', status: 'paid', paid_date: '2026-05-15' });

			const resultPromise = executeInvoiceTypeOperation.call(waitCtx(httpMock), 'vat', 'markPaid', 0, 'https://api.infakt.pl');
			await jest.runAllTimersAsync();
			const result = await resultPromise;
			jest.useRealTimers();

			expect(result).toEqual(expect.objectContaining({ status: 'paid', number: '3/11/2026', processing_code: 200 }));
			expect(httpMock).toHaveBeenCalledTimes(4);
			expect(httpMock.mock.calls[1][1]).toEqual(
				expect.objectContaining({ url: 'https://api.infakt.pl/async/invoices/status/paid-ref.json' }),
			);
			expect(httpMock.mock.calls[3][1]).toEqual(
				expect.objectContaining({ method: 'GET', url: 'https://api.infakt.pl/invoices/inv-5.json' }),
			);
		});

		it('fails the node when inFakt refuses to mark the invoice paid', async () => {
			const httpMock = jest.fn()
				.mockResolvedValueOnce({ invoice_task_reference_number: 'paid-ref', processing_code: 100 })
				.mockResolvedValueOnce({ processing_code: 422, invoice_errors: { paid_date: ['is invalid'] } });

			await expect(
				executeInvoiceTypeOperation.call(waitCtx(httpMock), 'vat', 'markPaid', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(NodeApiError);
			expect(httpMock).toHaveBeenCalledTimes(2);
		});

		// The async route may answer with an empty body; that is not an error.
		it('does not crash on an empty answer', async () => {
			const httpMock = jest.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce({ uuid: 'inv-5', status: 'paid' });
			const result = await executeInvoiceTypeOperation.call(waitCtx(httpMock), 'vat', 'markPaid', 0, 'https://api.infakt.pl');
			expect(result).toEqual(expect.objectContaining({ uuid: 'inv-5', status: 'paid', invoice_uuid: 'inv-5' }));
		});

		// The follow-up is Get Paid Status, not Get Async Status of a create.
		it('says how to check a Mark Paid still running, and keeps the reference', async () => {
			jest.useFakeTimers();
			const httpMock = jest.fn()
				.mockResolvedValueOnce({ invoice_task_reference_number: 'paid-ref', processing_code: 100 })
				.mockResolvedValue({ processing_code: 140 });
			const p = executeInvoiceTypeOperation.call(waitCtx(httpMock), 'vat', 'markPaid', 0, 'https://api.infakt.pl');
			await jest.runAllTimersAsync();
			const result = await p;
			jest.useRealTimers();
			expect(result).toEqual(expect.objectContaining({ completed: false, invoice_task_reference_number: 'paid-ref', invoice_uuid: 'inv-5' }));
			const message = String((result as Record<string, unknown>).message);
			expect(message).toContain('Get Paid Status');
			expect(message).not.toContain('create');
		});

		// A status payload with invoice_uuid: null must not skip the read-back, and the task's
		// status must not hide the invoice's.
		it('reads the invoice back even when the status carries invoice_uuid null', async () => {
			const httpMock = jest.fn()
				.mockResolvedValueOnce({ invoice_task_reference_number: 'paid-ref', processing_code: 100 })
				.mockResolvedValueOnce({ processing_code: 200, invoice_uuid: null, status: 'done' })
				.mockResolvedValueOnce({ uuid: 'inv-5', status: 'paid' });
			const result = await executeInvoiceTypeOperation.call(waitCtx(httpMock), 'vat', 'markPaid', 0, 'https://api.infakt.pl');
			expect(result).toEqual(expect.objectContaining({ status: 'paid', invoice_uuid: 'inv-5', processing_code: 200 }));
			expect(httpMock).toHaveBeenCalledTimes(3);
		});

		it('is ignored for a kind that inFakt marks paid at once', async () => {
			const httpMock = jest.fn().mockResolvedValueOnce(undefined);
			const result = await executeInvoiceTypeOperation.call(waitCtx(httpMock), 'advance', 'markPaid', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ uuid: 'inv-5', status: 'paid' });
			expect(httpMock).toHaveBeenCalledTimes(1);
		});
	});

	// -----------------------------------------------------------------------
	// markAccounted
	// -----------------------------------------------------------------------

	describe('markAccounted', () => {
		it('calls PUT /invoices/{uuid}/mark_as_accounted.json', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-6' },
				httpResponse: { ok: true },
			});

			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'markAccounted', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ ok: true });

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'PUT',
					url: 'https://api.infakt.pl/invoices/inv-6/mark_as_accounted.json',
				}),
			);
		});
	});

	// -----------------------------------------------------------------------
	// getNextNumber
	// -----------------------------------------------------------------------

	describe('getNextNumber', () => {
		it('calls GET /invoices/next_number.json with kind', async () => {
			const ctx = createMockContext({
				params: { nextNumberKind: 'vat', nextNumberDate: '2026-05-19' },
				httpResponse: { next_number: '5/05/2026' },
			});

			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'getNextNumber', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ next_number: '5/05/2026' });

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'GET',
					url: 'https://api.infakt.pl/invoices/next_number.json',
					qs: { kind: 'vat', date: '2026-05-19' },
				}),
			);
		});

		it('passes the chosen kind through - proforma must not come back as vat', async () => {
			const ctx = createMockContext({
				params: { nextNumberKind: 'proforma' },
				httpResponse: { next_number: '2/05/2026', invoice_kind: 'proforma' },
			});

			await executeInvoiceTypeOperation.call(ctx, 'vat', 'getNextNumber', 0, 'https://api.infakt.pl');

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock.mock.calls[0][1].qs).toEqual({ kind: 'proforma' });
		});

		it('defaults kind to vat when not provided', async () => {
			const ctx = createMockContext({
				params: {},
				httpResponse: { next_number: '1/01/2026' },
			});

			await executeInvoiceTypeOperation.call(ctx, 'vat', 'getNextNumber', 0, 'https://api.infakt.pl');

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock.mock.calls[0][1].qs).toEqual({ kind: 'vat' });
		});
	});

	// -----------------------------------------------------------------------
	// getPaidStatus
	// -----------------------------------------------------------------------

	describe('getPaidStatus', () => {
		it('calls GET /async/invoices/status/{ref}.json (same as getAsyncStatus)', async () => {
			const ctx = createMockContext({
				params: { asyncReference: 'paid-ref-1' },
				httpResponse: { processing_code: 200 },
			});
			await executeInvoiceTypeOperation.call(ctx, 'vat', 'getPaidStatus', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'GET',
					url: 'https://api.infakt.pl/async/invoices/status/paid-ref-1.json',
				}),
			);
		});
		it('throws when reference is empty', async () => {
			const ctx = createMockContext({ params: { asyncReference: '' } });
			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'getPaidStatus', 0, 'https://api.infakt.pl')).rejects.toThrow('Async Reference is required');
		});
	});

	// -----------------------------------------------------------------------
	// sendToKsef
	// -----------------------------------------------------------------------

	describe('sendToKsef', () => {
		it('calls POST /invoices/{uuid}/send_to_ksef.json with empty body by default', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-1' },
				httpResponse: { request_uuid: 'r-1', status: 'sent', ksef_number: null },
			});
			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'sendToKsef', 0, 'https://api.infakt.pl');
			expect(result).toEqual(expect.objectContaining({ request_uuid: 'r-1', status: 'sent' }));
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'POST',
					url: 'https://api.infakt.pl/invoices/inv-1/send_to_ksef.json',
					body: {},
				}),
			);
		});

		it('includes inform_via_email when toggle enabled', async () => {
			const ctx = createMockContext({
				params: {
					invoiceUuid: 'inv-1',
					informViaEmail: true,
					ksefRecipient: 'client@example.com',
					ksefSendCopy: true,
				},
				httpResponse: { request_uuid: 'r-2', status: 'sent' },
			});
			await executeInvoiceTypeOperation.call(ctx, 'vat', 'sendToKsef', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					body: {
						inform_via_email: {
							print_type: 'original',
							locale: 'pl',
							recipient: 'client@example.com',
							send_copy: true,
						},
					},
				}),
			);
		});

		it('rejects invalid recipient email', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-1', informViaEmail: true, ksefRecipient: 'bogus' },
			});
			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'sendToKsef', 0, 'https://api.infakt.pl')).rejects.toThrow();
		});

		it('throws when UUID empty', async () => {
			const ctx = createMockContext({ params: { invoiceUuid: '' } });
			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'sendToKsef', 0, 'https://api.infakt.pl')).rejects.toThrow(/UUID is required/);
		});

		// inFakt refuses with 422 while the account has no KSeF integration - the reason has to
		// reach the user, since it is the one thing they need to fix.
		it('passes inFakt\'s refusal through when the account has no KSeF integration', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-1' },
				httpError: { httpCode: '422', response: { body: { error: 'Integracja z KSeF nie jest aktywna.' } } },
			});
			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'sendToKsef', 0, 'https://api.infakt.pl'))
				.rejects.toThrow('Validation error: Integracja z KSeF nie jest aktywna.');
		});
	});

	// -----------------------------------------------------------------------
	// downloadKsefXml
	// -----------------------------------------------------------------------

	describe('downloadKsefXml', () => {
		it('requests XML with arraybuffer encoding and returns binary data', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-1' },
				httpResponse: Buffer.from('<?xml version="1.0"?><Faktura/>', 'utf8'),
			});
			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'downloadKsefXml', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'GET',
					url: 'https://api.infakt.pl/invoices/inv-1/download_xml.json',
					encoding: 'arraybuffer',
				}),
			);
			expect(result).toEqual(
				expect.objectContaining({
					json: expect.objectContaining({
						invoiceUuid: 'inv-1',
						filename: 'vat-invoice-inv-1.xml',
						mimeType: 'application/xml',
					}),
					binary: expect.objectContaining({ data: expect.anything() }),
				}),
			);
		});

		it('throws when UUID empty', async () => {
			const ctx = createMockContext({ params: { invoiceUuid: '' } });
			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'downloadKsefXml', 0, 'https://api.infakt.pl')).rejects.toThrow(/UUID is required/);
		});
	});

	// Advance and final invoices reach KSeF through /invoices/{uuid}/send_to_ksef.json -
	// /final_invoices/... answers 404. A correction is a 404 under /invoices, so it uses its own
	// collection for both.
	describe('KSeF routing for the types with their own collections', () => {
		// Send to KSeF lives only under /invoices (/final_invoices/.../send_to_ksef.json is a 404);
		// the XML is served by each collection - advance and final verified on production.
		for (const [type, sendEndpoint, xmlEndpoint] of [['corrective', 'corrective_invoices', 'corrective_invoices'], ['advance', 'invoices', 'advance_invoices'], ['final', 'invoices', 'final_invoices']]) {
			it(`${type} sends through /${sendEndpoint} and downloads XML from /${xmlEndpoint}`, async () => {
				const send = createMockContext({ params: { invoiceUuid: 'u1' }, httpResponse: { status: 'sent' } });
				await executeInvoiceTypeOperation.call(send, type, 'sendToKsef', 0, 'https://api.infakt.pl');
				expect((send.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].url)
					.toBe(`https://api.infakt.pl/${sendEndpoint}/u1/send_to_ksef.json`);

				const xml = createMockContext({ params: { invoiceUuid: 'u1' }, httpResponse: Buffer.from('<xml/>') });
				await executeInvoiceTypeOperation.call(xml, type, 'downloadKsefXml', 0, 'https://api.infakt.pl');
				expect((xml.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].url)
					.toBe(`https://api.infakt.pl/${xmlEndpoint}/u1/download_xml.json`);
			});
		}

		it('refuses KSeF for the OSS invoice and the fiscal report', async () => {
			for (const type of ['oss', 'fiscal']) {
				const ctx = createMockContext({ params: { invoiceUuid: 'u1' } });
				await expect(executeInvoiceTypeOperation.call(ctx, type, 'sendToKsef', 0, 'https://api.infakt.pl'))
					.rejects.toThrow(/not supported/);
			}
		});
	});

	// -----------------------------------------------------------------------
	// share_links
	// -----------------------------------------------------------------------

	describe('createShareLink', () => {
		it('calls POST /invoices/{uuid}/share_links.json with empty body', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-1' },
				httpResponse: { share_link: 'https://infakt.pl/share/abc', expiration_date: '2026-06-19' },
			});
			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'createShareLink', 0, 'https://api.infakt.pl');
			expect(result).toEqual(expect.objectContaining({ share_link: expect.any(String) }));
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'POST',
					url: 'https://api.infakt.pl/invoices/inv-1/share_links.json',
					body: {},
				}),
			);
		});
	});

	describe('getShareLink', () => {
		it('calls GET /invoices/{uuid}/share_links.json', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-1' },
				httpResponse: { share_link: 'https://infakt.pl/share/abc' },
			});
			await executeInvoiceTypeOperation.call(ctx, 'vat', 'getShareLink', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'GET',
					url: 'https://api.infakt.pl/invoices/inv-1/share_links.json',
				}),
			);
		});

		it.each([{}, ''])('says there is no link when inFakt answers %p', async (empty) => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-1' },
				httpResponse: empty,
			});
			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'getShareLink', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ invoiceUuid: 'inv-1', share_link: null });
		});
	});

	describe('prolongShareLink', () => {
		it('calls POST /invoices/{uuid}/share_links/prolong.json', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-1' },
				httpResponse: { share_link: 'https://infakt.pl/share/abc', expiration_date: '2026-07-19' },
			});
			await executeInvoiceTypeOperation.call(ctx, 'vat', 'prolongShareLink', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'POST',
					url: 'https://api.infakt.pl/invoices/inv-1/share_links/prolong.json',
				}),
			);
		});
	});

	describe('deleteShareLink', () => {
		it('calls DELETE /invoices/{uuid}/share_links.json and returns invoiceUuid', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-1' },
				httpResponse: undefined,
			});
			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'deleteShareLink', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ deleted: true, invoiceUuid: 'inv-1' });
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'DELETE',
					url: 'https://api.infakt.pl/invoices/inv-1/share_links.json',
				}),
			);
		});
	});

	// -----------------------------------------------------------------------
	// quick_payments
	// -----------------------------------------------------------------------

	describe('createQuickPayment', () => {
		it('calls POST /invoices/{uuid}/quick_payments.json with empty body', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-1' },
				httpResponse: { quick_payment_url: 'https://infakt.pl/pay/abc' },
			});
			await executeInvoiceTypeOperation.call(ctx, 'vat', 'createQuickPayment', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'POST',
					url: 'https://api.infakt.pl/invoices/inv-1/quick_payments.json',
					body: {},
				}),
			);
		});
	});

	describe('getQuickPayment', () => {
		it('calls GET /invoices/{uuid}/quick_payments.json', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-1' },
				httpResponse: { quick_payment_url: 'https://infakt.pl/pay/abc' },
			});
			await executeInvoiceTypeOperation.call(ctx, 'vat', 'getQuickPayment', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'GET',
					url: 'https://api.infakt.pl/invoices/inv-1/quick_payments.json',
				}),
			);
		});
	});

	describe('deleteQuickPayment', () => {
		it('calls DELETE /invoices/{uuid}/quick_payments.json and returns invoiceUuid', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-1' },
				httpResponse: undefined,
			});
			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'deleteQuickPayment', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ deleted: true, invoiceUuid: 'inv-1' });
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'DELETE',
					url: 'https://api.infakt.pl/invoices/inv-1/quick_payments.json',
				}),
			);
		});
	});

	// -----------------------------------------------------------------------
	// attachments
	// -----------------------------------------------------------------------

	describe('listAttachments', () => {
		it('calls GET /invoices/{uuid}/attachments.json and normalizes response', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-1' },
				httpResponse: { entities: [{ id: 1, name: 'a.pdf' }, { id: 2, name: 'b.pdf' }] },
			});
			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'listAttachments', 0, 'https://api.infakt.pl');
			expect(result).toEqual([{ id: 1, name: 'a.pdf' }, { id: 2, name: 'b.pdf' }]);
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'GET',
					url: 'https://api.infakt.pl/invoices/inv-1/attachments.json',
				}),
			);
		});

		it('returns array directly when API returns array', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-1' },
				httpResponse: [{ id: 1, name: 'a.pdf' }],
			});
			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'listAttachments', 0, 'https://api.infakt.pl');
			expect(result).toEqual([{ id: 1, name: 'a.pdf' }]);
		});

		it('returns empty array when nothing', async () => {
			const ctx = createMockContext({ params: { invoiceUuid: 'inv-1' }, httpResponse: {} });
			const result = await executeInvoiceTypeOperation.call(ctx, 'vat', 'listAttachments', 0, 'https://api.infakt.pl');
			expect(result).toEqual([]);
		});
	});

	describe('getAttachment', () => {
		it('calls GET /invoices/{uuid}/attachments/{id}.json', async () => {
			const ctx = createMockContext({
				params: { invoiceUuid: 'inv-1', attachmentId: '42' },
				httpResponse: { id: 42, name: 'doc.pdf', download_link: 'https://...' },
			});
			await executeInvoiceTypeOperation.call(ctx, 'vat', 'getAttachment', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'GET',
					url: 'https://api.infakt.pl/invoices/inv-1/attachments/42.json',
				}),
			);
		});
		it('throws when attachment ID empty', async () => {
			const ctx = createMockContext({ params: { invoiceUuid: 'inv-1', attachmentId: '' } });
			await expect(executeInvoiceTypeOperation.call(ctx, 'vat', 'getAttachment', 0, 'https://api.infakt.pl')).rejects.toThrow('Attachment ID is required');
		});
		it('reports a 404 as a missing attachment, not a missing invoice', async () => {
			const ctx = createMockContext({ params: { invoiceUuid: 'inv-1', attachmentId: '0' } });
			(ctx.helpers.httpRequestWithAuthentication as jest.Mock).mockRejectedValue({ httpCode: '404' });
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'vat', 'getAttachment', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Attachment not found');
		});
	});
});

describe('ids that would change the request path', () => {
	it.each(['delete', 'get', 'markPaid', 'sendToKsef'])('%s refuses a UUID with a path in it and sends nothing', async (operation) => {
		const ctx = createMockContext({ params: { invoiceUuid: '../clients/123' } });
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'vat', operation, 0, 'https://api.infakt.pl/api/v3'),
		).rejects.toThrow(/letters, digits/);
		expect(ctx.helpers.httpRequestWithAuthentication).not.toHaveBeenCalled();
	});
});
