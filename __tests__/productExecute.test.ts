/* eslint-disable @typescript-eslint/no-explicit-any */
import type { IExecuteFunctions, INode } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import { executeProductOperation, handleApiError } from '../nodes/InFakt/ProductExecute';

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
		helpers: { httpRequestWithAuthentication: httpMock },
	} as unknown as IExecuteFunctions;
}

const BASE = 'https://api.infakt.pl';

const VALID_CREATE_PARAMS = {
	name: 'Usługa consultingowa',
	tax_symbol: '23',
	unit_net_price: 50000,
	unit: 'godz.',
};

const PRODUCT_UUID = '00000000-0000-4000-8000-000000000001';

function mockCtx(params: Record<string, unknown>, httpMock: jest.Mock): IExecuteFunctions {
	return {
		getNodeParameter: jest.fn((name: string, _index: number, fallback?: unknown) => {
			return name in params ? params[name] : fallback ?? '';
		}),
		getNode: jest.fn(() => MOCK_NODE),
		helpers: { httpRequestWithAuthentication: httpMock },
	} as unknown as IExecuteFunctions;
}

describe('product handleApiError', () => {
	it('throws "Product not found" for 404', () => {
		expect(() => handleApiError({ httpCode: '404' }, MOCK_NODE)).toThrow('Product not found');
	});
	it('throws with products scope hint for 403', () => {
		expect(() => handleApiError({ httpCode: '403' }, MOCK_NODE)).toThrow(
			'api:invoices:read, api:invoices:write',
		);
	});
	it('throws generic NodeApiError for unknown status', () => {
		expect(() => handleApiError({ httpCode: '429' }, MOCK_NODE)).toThrow(NodeApiError);
	});
});

describe('executeProductOperation', () => {
	it('throws for unknown operation', async () => {
		const ctx = createMockContext({});
		await expect(
			executeProductOperation.call(ctx, 'bogus', 0, 'https://api.infakt.pl'),
		).rejects.toThrow('Unknown product operation: bogus');
	});

	describe('create', () => {
		it('calls POST /products.json with envelope { product }', async () => {
			const response = { uuid: PRODUCT_UUID, name: 'Usługa consultingowa' };
			const ctx = createMockContext({ params: VALID_CREATE_PARAMS, httpResponse: response });
			const result = await executeProductOperation.call(ctx, 'create', 0, 'https://api.infakt.pl');
			expect(result).toEqual(expect.objectContaining({ uuid: PRODUCT_UUID, was_created: true }));
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'POST',
					url: 'https://api.infakt.pl/products.json',
					body: expect.objectContaining({
						product: expect.objectContaining({
							name: 'Usługa consultingowa',
							tax_symbol: '23',
							unit_net_price: 50000,
							unit: 'godz.',
						}),
					}),
				}),
			);
		});

		it('throws when name is missing', async () => {
			const ctx = createMockContext({ params: { ...VALID_CREATE_PARAMS, name: '' } });
			await expect(
				executeProductOperation.call(ctx, 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(NodeOperationError);
		});

		it('omits zero unit_net_price from payload', async () => {
			const ctx = createMockContext({
				params: { ...VALID_CREATE_PARAMS, unit_net_price: 0 },
				httpResponse: { uuid: PRODUCT_UUID },
			});
			await executeProductOperation.call(ctx, 'create', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			const body = httpMock.mock.calls[0][1].body as { product: Record<string, unknown> };
			expect(body.product).not.toHaveProperty('unit_net_price');
		});

		it('propagates API errors via handleApiError', async () => {
			const ctx = createMockContext({
				params: VALID_CREATE_PARAMS,
				httpError: { httpCode: '401' },
			});
			await expect(
				executeProductOperation.call(ctx, 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Invalid API key');
		});
	});

	// inFakt takes the ID of an exemption reason and stores any text as 0, i.e. no reason.
	describe('VAT Exemption Reason ID', () => {
		const sent = async (value: unknown) => {
			const ctx = createMockContext({ params: { ...VALID_CREATE_PARAMS, tax_symbol: 'zw', vat_exemption_reason: value }, httpResponse: {} });
			await executeProductOperation.call(ctx, 'create', 0, BASE);
			return (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].body.product;
		};

		it('sends the ID as a number, also when an expression gives it as text', async () => {
			expect((await sent(1)).vat_exemption_reason).toBe(1);
			expect((await sent(' 7 ')).vat_exemption_reason).toBe(7);
		});

		it('sends nothing for 0 or empty, which the form means as not set', async () => {
			expect(await sent(0)).not.toHaveProperty('vat_exemption_reason');
			expect(await sent('')).not.toHaveProperty('vat_exemption_reason');
		});

		it('refuses a reason written out as text instead of losing it', async () => {
			const ctx = createMockContext({ params: { ...VALID_CREATE_PARAMS, vat_exemption_reason: 'Art. 43 ust. 1 pkt 19' } });
			await expect(executeProductOperation.call(ctx, 'create', 0, BASE)).rejects.toThrow(/numeric ID.*VAT Exemption Reasons/);
			expect(ctx.helpers.httpRequestWithAuthentication).not.toHaveBeenCalled();
		});
	});

	describe('get', () => {
		it('calls GET /products/{uuid}.json', async () => {
			const response = { uuid: PRODUCT_UUID, name: 'Usługa' };
			const ctx = createMockContext({ params: { productUuid: PRODUCT_UUID }, httpResponse: response });
			const result = await executeProductOperation.call(ctx, 'get', 0, 'https://api.infakt.pl');
			expect(result).toEqual(expect.objectContaining({ uuid: PRODUCT_UUID }));
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'GET',
					url: `https://api.infakt.pl/products/${PRODUCT_UUID}.json`,
				}),
			);
		});

		it('throws when productUuid is missing', async () => {
			const ctx = createMockContext({ params: { productUuid: '' } });
			await expect(
				executeProductOperation.call(ctx, 'get', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(NodeOperationError);
		});
	});

	describe('find', () => {
		it('calls GET /products.json with no filter for searchBy=all', async () => {
			const ctx = createMockContext({
				params: { searchBy: 'all', limit: 50, offset: 0 },
				httpResponse: { entities: [{ uuid: PRODUCT_UUID }] },
			});
			const result = await executeProductOperation.call(ctx, 'find', 0, 'https://api.infakt.pl');
			expect(Array.isArray(result)).toBe(true);
			expect((result as unknown[]).length).toBe(1);
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			const qs = httpMock.mock.calls[0][1].qs as Record<string, unknown>;
			expect(qs).not.toHaveProperty('q[name_cont]');
			expect(qs).not.toHaveProperty('q[tax_symbol_eq]');
		});

		it('passes q[name_cont] for searchBy=name', async () => {
			const ctx = createMockContext({
				params: { searchBy: 'name', query: 'usługa', limit: 20, offset: 0, order: 'name asc' },
				httpResponse: { entities: [] },
			});
			await executeProductOperation.call(ctx, 'find', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			const qs = httpMock.mock.calls[0][1].qs as Record<string, unknown>;
			expect(qs['q[name_cont]']).toBe('usługa');
			expect(qs.order).toBe('name asc');
		});

		it.each([
			['22', '1'],
			['7', '2'],
			['3', '3'],
			['0', '4'],
			['np', '5'],
			['zw', '6'],
			['23', '7'],
			['8', '8'],
			['5', '9'],
		])('translates tax symbol %s into the ordinal %s inFakt filters by', async (symbol, ordinal) => {
			const ctx = createMockContext({
				params: { searchBy: 'tax_symbol', query: symbol, limit: 50, offset: 0 },
				httpResponse: { entities: [] },
			});
			await executeProductOperation.call(ctx, 'find', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			const qs = httpMock.mock.calls[0][1].qs as Record<string, unknown>;
			expect(qs['q[tax_symbol_eq]']).toBe(ordinal);
		});

		it('passes an unknown tax symbol through untouched', async () => {
			const ctx = createMockContext({
				params: { searchBy: 'tax_symbol', query: '12', limit: 50, offset: 0 },
				httpResponse: { entities: [] },
			});
			await executeProductOperation.call(ctx, 'find', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			const qs = httpMock.mock.calls[0][1].qs as Record<string, unknown>;
			expect(qs['q[tax_symbol_eq]']).toBe('12');
		});

		it('refuses to search by a tax symbol inFakt cannot filter on', async () => {
			const ctx = createMockContext({
				params: { searchBy: 'tax_symbol', query: 'oo', limit: 50, offset: 0 },
				httpResponse: { entities: [] },
			});
			await expect(
				executeProductOperation.call(ctx, 'find', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(NodeOperationError);
			expect(ctx.helpers.httpRequestWithAuthentication).not.toHaveBeenCalled();
		});

		it('returns empty array when entities is missing', async () => {
			const ctx = createMockContext({
				params: { searchBy: 'all' },
				httpResponse: {},
			});
			const result = await executeProductOperation.call(ctx, 'find', 0, 'https://api.infakt.pl');
			expect(result).toEqual([]);
		});

		it('find walks all pages when Return All is set', async () => {
			const http = jest.fn()
				.mockResolvedValueOnce({ entities: Array.from({ length: 100 }, (_, i) => ({ id: i })) })
				.mockResolvedValueOnce({ entities: [{ id: 100 }] });
			const ctx = mockCtx({ searchBy: 'all', returnAll: true, limit: 50 }, http);
			const res = (await executeProductOperation.call(ctx, 'find', 0, BASE)) as any[];
			expect(res).toHaveLength(101);
			expect(http.mock.calls[0][1].url).toBe(`${BASE}/products.json`);
		});
	});

	describe('parameters fed by expressions', () => {
		it('accepts a numeric id in the Product UUID field', async () => {
			const ctx = createMockContext({
				params: { productUuid: 7146781 },
				httpResponse: { uuid: PRODUCT_UUID },
			});
			await executeProductOperation.call(ctx, 'get', 0, 'https://api.infakt.pl');
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock.mock.calls[0][1].url).toBe('https://api.infakt.pl/products/7146781.json');
		});

		it('still reports the missing field when the parameter is null', async () => {
			const ctx = createMockContext({ params: { productUuid: null } });
			await expect(
				executeProductOperation.call(ctx, 'get', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Product UUID is required.');
		});
	});

	describe('update', () => {
		it('calls PUT /products/{uuid}.json with envelope { product }', async () => {
			const response = { uuid: PRODUCT_UUID, name: 'Nowa nazwa' };
			const ctx = createMockContext({
				params: { productUuid: PRODUCT_UUID, name: 'Nowa nazwa', symbol: 'NEW-01' },
				httpResponse: response,
			});
			const result = await executeProductOperation.call(ctx, 'update', 0, 'https://api.infakt.pl');
			expect(result).toEqual(expect.objectContaining({ was_updated: true }));
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'PUT',
					url: `https://api.infakt.pl/products/${PRODUCT_UUID}.json`,
					body: expect.objectContaining({
						product: expect.objectContaining({ name: 'Nowa nazwa', symbol: 'NEW-01' }),
					}),
				}),
			);
		});

		// inFakt resets the discount on any update that leaves it out, so it is carried over.
		it('carries the current discount over when Discount is left at 0', async () => {
			const keep = createMockContext({ params: { productUuid: PRODUCT_UUID, discount: 0 }, httpResponse: { discount: '10.0' } });
			await executeProductOperation.call(keep, 'update', 0, 'https://api.infakt.pl');
			const calls = (keep.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls;
			expect(calls[0][1].method).toBe('GET');
			expect(calls[1][1].body.product.discount).toBe(10);
		});

		it('sends a discount it was given without reading the product first', async () => {
			const ctx = createMockContext({ params: { productUuid: PRODUCT_UUID, discount: 15 }, httpResponse: {} });
			await executeProductOperation.call(ctx, 'update', 0, 'https://api.infakt.pl');
			const calls = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls;
			expect(calls.map((c) => c[1].method)).toEqual(['PUT']);
			expect(calls[0][1].body.product.discount).toBe(15);
		});

		// 0 keeps the discount, so removing one has its own switch.
		it('sends 0 with Remove Discount', async () => {

			const remove = createMockContext({
				params: { productUuid: PRODUCT_UUID, discount: 0, removeDiscount: true },
				httpResponse: {},
			});
			await executeProductOperation.call(remove, 'update', 0, 'https://api.infakt.pl');
			const sent = (remove.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].body.product;
			expect(sent.discount).toBe(0);
		});

		it('throws when productUuid is missing', async () => {
			const ctx = createMockContext({ params: { productUuid: '', name: 'X' } });
			await expect(
				executeProductOperation.call(ctx, 'update', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(NodeOperationError);
		});

	});

	describe('delete', () => {
		it('calls DELETE /products/{uuid}.json and returns { deleted: true }', async () => {
			const ctx = createMockContext({
				params: { productUuid: PRODUCT_UUID },
				httpResponse: undefined,
			});
			const result = await executeProductOperation.call(ctx, 'delete', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ deleted: true, productUuid: PRODUCT_UUID });
			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith(
				'inFaktApi',
				expect.objectContaining({
					method: 'DELETE',
					url: `https://api.infakt.pl/products/${PRODUCT_UUID}.json`,
				}),
			);
		});

		it('throws when productUuid is missing', async () => {
			const ctx = createMockContext({ params: { productUuid: '' } });
			await expect(
				executeProductOperation.call(ctx, 'delete', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(NodeOperationError);
		});
	});
});
