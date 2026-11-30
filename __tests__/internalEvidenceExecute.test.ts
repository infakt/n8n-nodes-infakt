import type { IExecuteFunctions, INode } from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';
import {
	executeInternalEvidenceOperation,
	handleApiError,
} from '../nodes/InFakt/InternalEvidenceExecute';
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
			prepareBinaryData: jest.fn(async (buffer: Buffer, fileName: string, mimeType: string) => ({
				data: buffer.toString('base64'),
				mimeType,
				fileName,
			})),
		},
	} as unknown as IExecuteFunctions;
}

const VALID_CREATE_PARAMS = {
	classification_symbol: 'sold',
	service_name: 'Sprzedaż gotówkowa za maj',
	invoice_date: '2026-05-20',
	sale_date: '2026-05-20',
	currency: 'PLN',
	quantity: 1,
	total_price: 12300,
};

describe('internal evidence handleApiError', () => {
	it('throws with "Internal Evidence not found" for 404', () => {
		expect(() => handleApiError({ httpCode: '404' }, MOCK_NODE)).toThrow('Internal Evidence not found');
	});
	it('throws with internal_evidences scope hint for 403', () => {
		expect(() => handleApiError({ httpCode: '403' }, MOCK_NODE)).toThrow(
			'api:invoices:read, api:invoices:write',
		);
	});
	it('throws generic NodeApiError for unknown status', () => {
		expect(() => handleApiError({ httpCode: '429' }, MOCK_NODE)).toThrow(NodeApiError);
	});
});

describe('executeInternalEvidenceOperation', () => {
	it('throws for unknown operation', async () => {
		const ctx = createMockContext({});
		await expect(
			executeInternalEvidenceOperation.call(ctx, 'bogus', 0, 'https://api.infakt.pl'),
		).rejects.toThrow('Unknown internal evidence operation: bogus');
	});

	describe('create', () => {
		it('calls POST /async/internal_evidences.json with envelope { internal_evidence }', async () => {
			const ctx = createMockContext({
				params: VALID_CREATE_PARAMS,
				httpResponse: { invoice_task_reference_number: 'ref-1', processing_code: 100 },
			});
			const result = await executeInternalEvidenceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl');
			expect(result).toEqual(expect.objectContaining({ invoice_task_reference_number: 'ref-1' }));
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'POST',
					url: 'https://api.infakt.pl/async/internal_evidences.json',
					body: expect.objectContaining({
						internal_evidence: expect.objectContaining({
							classification_symbol: 'sold',
							service_name: 'Sprzedaż gotówkowa za maj',
							quantity: 1,
							unit_price: 12300,
							total_price: 12300,
						}),
					}),
				}),
			);
		});

		it('with Wait For Completion fails the node when inFakt refuses the evidence', async () => {
			const httpMock = jest
				.fn()
				.mockResolvedValueOnce({ invoice_task_reference_number: 'ref-dw', processing_code: 100 })
				.mockResolvedValueOnce({
					processing_code: 422,
					invoice_errors: { classification_symbol: ['Proszę wybrać kategorię dowodu wewnętrznego.'] },
				});
			const ctx = createMockContext({ params: { ...VALID_CREATE_PARAMS, waitForCompletion: true } });
			(ctx.helpers as unknown as { httpRequestWithAuthentication: jest.Mock }).httpRequestWithAuthentication =
				httpMock;

			await expect(
				executeInternalEvidenceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(/classification_symbol/);
			expect(httpMock.mock.calls[1][1]).toEqual(
				expect.objectContaining({ url: 'https://api.infakt.pl/async/internal_evidences/status/ref-dw.json' }),
			);
		});

		it('with Wait For Completion returns the created evidence', async () => {
			const httpMock = jest
				.fn()
				.mockResolvedValueOnce({ invoice_task_reference_number: 'ref-dw', processing_code: 100 })
				.mockResolvedValueOnce({ processing_code: 201, invoice_uuid: 'dw-1' })
				.mockResolvedValueOnce({ uuid: 'dw-1', number: '1/DW/11/2026' });
			const ctx = createMockContext({ params: { ...VALID_CREATE_PARAMS, waitForCompletion: true } });
			(ctx.helpers as unknown as { httpRequestWithAuthentication: jest.Mock }).httpRequestWithAuthentication =
				httpMock;

			const result = await executeInternalEvidenceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl');

			expect(result).toEqual(
				expect.objectContaining({ number: '1/DW/11/2026', processing_code: 201, invoice_uuid: 'dw-1' }),
			);
			expect(httpMock.mock.calls[2][1]).toEqual(
				expect.objectContaining({ method: 'GET', url: 'https://api.infakt.pl/internal_evidences/dw-1.json' }),
			);
		});

		it('without Wait For Completion still fails on a refusal already in the response', async () => {
			const ctx = createMockContext({
				params: VALID_CREATE_PARAMS,
				httpResponse: { processing_code: 422, invoice_errors: { service_name: ['Błąd'] } },
			});
			await expect(
				executeInternalEvidenceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(NodeApiError);
		});

		it('does not wrap body in services array (evidences have no line items)', async () => {
			const ctx = createMockContext({
				params: VALID_CREATE_PARAMS,
				httpResponse: { invoice_task_reference_number: 'ref-1' },
			});
			await executeInternalEvidenceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			const body = httpMock.mock.calls[0][1].body;
			expect(body.internal_evidence.services).toBeUndefined();
		});

		it('throws when classification_symbol missing', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, classification_symbol: '' },
			});
			await expect(
				executeInternalEvidenceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Classification Symbol is required');
		});

		it('throws when service_name missing', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, service_name: '' },
			});
			await expect(
				executeInternalEvidenceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Service Name');
		});

		it('throws when neither unit_price nor total_price is given', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, unit_price: 0, total_price: 0 },
			});
			await expect(
				executeInternalEvidenceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Unit Price or Total Price');
		});

		// inFakt stores the three figures as given: a unit price alone makes an evidence whose
		// total is zero. On Create the missing figure is derived so the document adds up.
		it.each([
			['a unit price times the quantity', { quantity: 3, unit_price: 1000, total_price: 0 }, { quantity: 3, unit_price: 1000, total_price: 3000 }],
			['a total divided by the quantity', { quantity: 4, unit_price: 0, total_price: 10000 }, { quantity: 4, unit_price: 2500, total_price: 10000 }],
			['a total with no quantity given', { quantity: 0, unit_price: 0, total_price: 7000 }, { quantity: 1, unit_price: 7000, total_price: 7000 }],
			['both prices exactly as given', { quantity: 2, unit_price: 1000, total_price: 1999 }, { quantity: 2, unit_price: 1000, total_price: 1999 }],
		])('completes the amount from %s', async (_label, given, sent) => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, ...given },
				httpResponse: { invoice_task_reference_number: 'ref-1' },
			});
			await executeInternalEvidenceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl');
			const body = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].body;
			expect(body.internal_evidence).toMatchObject(sent);
		});

		// 100 / 3 was sent as a unit price of 33, a document that did not add up.
		it('asks for the unit price when the total does not divide by the quantity', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, quantity: 3, unit_price: 0, total_price: 100 },
				httpResponse: { invoice_task_reference_number: 'ref-1' },
			});
			await expect(
				executeInternalEvidenceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Give the Unit Price as well');
			expect(ctx.helpers.httpRequestWithAuthentication).not.toHaveBeenCalled();
		});

		it('never sends gross_price or net_price - inFakt discards them', async () => {
			// An evidence sent with those came back with a total of zero.
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, gross_price: 12300, net_price: 10000 },
				httpResponse: { invoice_task_reference_number: 'ref-1' },
			});
			await executeInternalEvidenceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl');
			const body = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].body;
			expect(body.internal_evidence).not.toHaveProperty('gross_price');
			expect(body.internal_evidence).not.toHaveProperty('net_price');
		});

		// inFakt drops both without a word, so the node no longer offers or sends them.
		it('sends no sale date and no currency', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, currency: 'EUR', sale_date: '2026-05-01' },
				httpResponse: { invoice_task_reference_number: 'ref-1', processing_code: 100 },
			});
			await executeInternalEvidenceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl');
			const body = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].body;
			expect(body.internal_evidence).not.toHaveProperty('currency');
			expect(body.internal_evidence).not.toHaveProperty('sale_date');
		});

		it('maps 401 to "Invalid API key"', async () => {
			const ctx = createMockContext({
				params: VALID_CREATE_PARAMS,
				httpError: { httpCode: '401' },
			});
			await expect(
				executeInternalEvidenceOperation.call(ctx, 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Invalid API key');
		});
	});

	describe('getAsyncStatus', () => {
		it('calls GET /async/internal_evidences/status/{ref}.json', async () => {
			const ctx = createMockContext({
				params: { asyncReference: 'r1' },
				httpResponse: { processing_code: 200 },
			});
			await executeInternalEvidenceOperation.call(ctx, 'getAsyncStatus', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					url: 'https://api.infakt.pl/async/internal_evidences/status/r1.json',
				}),
			);
		});

		it('throws when reference empty', async () => {
			const ctx = createMockContext({ params: { asyncReference: '' } });
			await expect(
				executeInternalEvidenceOperation.call(ctx, 'getAsyncStatus', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Async Reference is required');
		});
	});

	describe('get', () => {
		it('calls GET /internal_evidences/{uuid}.json', async () => {
			const ctx = createMockContext({
				params: { internalEvidenceUuid: 'u1' },
				httpResponse: { uuid: 'u1' },
			});
			await executeInternalEvidenceOperation.call(ctx, 'get', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({ url: 'https://api.infakt.pl/internal_evidences/u1.json' }),
			);
		});

		it('throws when UUID empty', async () => {
			const ctx = createMockContext({ params: { internalEvidenceUuid: '' } });
			await expect(
				executeInternalEvidenceOperation.call(ctx, 'get', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Internal Evidence UUID is required');
		});

		it('maps 404 to "Internal Evidence not found"', async () => {
			const ctx = createMockContext({
				params: { internalEvidenceUuid: 'x' },
				httpError: { httpCode: '404' },
			});
			await expect(
				executeInternalEvidenceOperation.call(ctx, 'get', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Internal Evidence not found');
		});
	});

	describe('find', () => {
		it('calls GET /internal_evidences.json with limit/offset', async () => {
			const ctx = createMockContext({
				params: { searchBy: 'all', limit: 50, offset: 0 },
				httpResponse: { entities: [] },
			});
			await executeInternalEvidenceOperation.call(ctx, 'find', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					url: 'https://api.infakt.pl/internal_evidences.json',
					qs: expect.objectContaining({ limit: 50, offset: 0 }),
				}),
			);
		});

		it('does NOT add kind_eq filter (endpoint already scopes to evidences)', async () => {
			const ctx = createMockContext({
				params: { searchBy: 'all', limit: 10, offset: 0 },
				httpResponse: { entities: [] },
			});
			await executeInternalEvidenceOperation.call(ctx, 'find', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			const qs = httpMock.mock.calls[0][1].qs;
			expect(qs['q[kind_eq]']).toBeUndefined();
		});

		it.each([
			// The filter is keyed by position: sold matches nothing, 7 matches the sold evidences.
			['sold', '7'],
			['  Sold ', '7'],
			// Unknown to the node - passed on, so an ordinal someone already knows still works.
			['3', '3'],
		])('searches classification %j as %j', async (query, expected) => {
			const ctx = createMockContext({
				params: { searchBy: 'classification_symbol', query, limit: 10, offset: 0 },
				httpResponse: { entities: [] },
			});
			await executeInternalEvidenceOperation.call(ctx, 'find', 0, 'https://api.infakt.pl');
			const qs = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].qs;
			expect(qs).toMatchObject({ 'q[classification_symbol_eq]': expected });
		});

		it('refuses a status search - the form no longer offers it and inFakt cannot filter on it', async () => {
			const ctx = createMockContext({
				params: { searchBy: 'status', query: 'draft', limit: 10, offset: 0 },
				httpResponse: { entities: [] },
			});
			await expect(executeInternalEvidenceOperation.call(ctx, 'find', 0, 'https://api.infakt.pl')).rejects.toThrow(
				/Unknown Search By "status"/,
			);
			expect(ctx.helpers.httpRequestWithAuthentication).not.toHaveBeenCalled();
		});

		it('returns empty array when entities missing', async () => {
			const ctx = createMockContext({
				params: { searchBy: 'all', limit: 50, offset: 0 },
				httpResponse: {},
			});
			const result = await executeInternalEvidenceOperation.call(ctx, 'find', 0, 'https://api.infakt.pl');
			expect(result).toEqual([]);
		});

		it('find walks all pages when Return All is set', async () => {
			const http = jest.fn()
				.mockResolvedValueOnce({ entities: Array.from({ length: 100 }, (_, i) => ({ id: i })) })
				.mockResolvedValueOnce({ entities: [{ id: 100 }] });
			const ctx = mockExecuteCtx(MOCK_NODE, { searchBy: 'all', returnAll: true, limit: 50 }, http);
			const res = (await executeInternalEvidenceOperation.call(ctx, 'find', 0, 'https://api.infakt.pl')) as unknown[];
			expect(res).toHaveLength(101);
			expect(http.mock.calls[0][1].url).toBe('https://api.infakt.pl/internal_evidences.json');
			expect(http.mock.calls[1][1].qs.offset).toBe(100);
		});
	});

	describe('update', () => {
		it('calls PUT /internal_evidences/{uuid}.json and adds was_updated', async () => {
			const ctx = createMockContext({
				params: { internalEvidenceUuid: 'u1', notes: 'updated' },
				httpResponse: { uuid: 'u1' },
			});
			const result = await executeInternalEvidenceOperation.call(ctx, 'update', 0, 'https://api.infakt.pl');
			expect(result).toEqual(expect.objectContaining({ was_updated: true }));
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'PUT',
					url: 'https://api.infakt.pl/internal_evidences/u1.json',
					body: expect.objectContaining({
						internal_evidence: expect.objectContaining({ notes: 'updated' }),
					}),
				}),
			);
		});

		it('does not derive the amount on update - the stored quantity is unknown', async () => {
			const ctx = createMockContext({
				params: { internalEvidenceUuid: 'u1', unit_price: 1000 },
				httpResponse: {},
			});
			await executeInternalEvidenceOperation.call(ctx, 'update', 0, 'https://api.infakt.pl');
			const body = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].body;
			expect(body.internal_evidence).toEqual({ unit_price: 1000 });
		});

		it('does not require classification_symbol on update', async () => {
			const ctx = createMockContext({
				params: { internalEvidenceUuid: 'u1', notes: 'updated' },
				httpResponse: {},
			});
			await expect(
				executeInternalEvidenceOperation.call(ctx, 'update', 0, 'https://api.infakt.pl'),
			).resolves.toBeDefined();
		});

		it('throws when UUID empty', async () => {
			const ctx = createMockContext({ params: { internalEvidenceUuid: '' } });
			await expect(
				executeInternalEvidenceOperation.call(ctx, 'update', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Internal Evidence UUID is required');
		});
	});

	describe('delete', () => {
		it('calls DELETE /internal_evidences/{uuid}.json and returns internalEvidenceUuid', async () => {
			const ctx = createMockContext({ params: { internalEvidenceUuid: 'u1' }, httpResponse: {} });
			const result = await executeInternalEvidenceOperation.call(ctx, 'delete', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ deleted: true, internalEvidenceUuid: 'u1' });
		});

		it('throws when UUID empty', async () => {
			const ctx = createMockContext({ params: { internalEvidenceUuid: '' } });
			await expect(
				executeInternalEvidenceOperation.call(ctx, 'delete', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Internal Evidence UUID is required');
		});
	});

	describe('getPdf', () => {
		it('requests PDF with arraybuffer encoding and returns binary data', async () => {
			const ctx = createMockContext({
				params: { internalEvidenceUuid: 'u1' },
				httpResponse: Buffer.from('%PDF-1.4', 'binary'),
			});
			const result = await executeInternalEvidenceOperation.call(ctx, 'getPdf', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					url: 'https://api.infakt.pl/internal_evidences/u1/pdf.json',
					qs: expect.objectContaining({ document_type: 'original', locale: 'pl' }),
					encoding: 'arraybuffer',
				}),
			);
			expect(result).toEqual(
				expect.objectContaining({
					json: expect.objectContaining({ internalEvidenceUuid: 'u1', filename: 'internal-evidence-u1.pdf' }),
					binary: expect.objectContaining({ data: expect.anything() }),
				}),
			);
		});

		it('throws when UUID empty', async () => {
			const ctx = createMockContext({ params: { internalEvidenceUuid: '' } });
			await expect(
				executeInternalEvidenceOperation.call(ctx, 'getPdf', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Internal Evidence UUID is required');
		});
	});

	describe('getNextNumber', () => {
		it('calls GET /internal_evidences/next_number.json with optional date qs', async () => {
			const ctx = createMockContext({
				params: { nextNumberDate: '2026-05-20' },
				httpResponse: { next_number: '1/DW/05/2026', invoice_kind: 'internal_evidence' },
			});
			await executeInternalEvidenceOperation.call(ctx, 'getNextNumber', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'GET',
					url: 'https://api.infakt.pl/internal_evidences/next_number.json',
					qs: expect.objectContaining({ date: '2026-05-20' }),
				}),
			);
		});

		it('omits date qs when not provided', async () => {
			const ctx = createMockContext({ params: {}, httpResponse: { next_number: '1/DW/05/2026' } });
			await executeInternalEvidenceOperation.call(ctx, 'getNextNumber', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			const qs = httpMock.mock.calls[0][1].qs;
			expect(qs.date).toBeUndefined();
		});
	});
});
