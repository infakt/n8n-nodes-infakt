import type { IExecuteFunctions, INode } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import {
	handleApiError,
	runValidations,
	validateBusinessKindFields,
	executeClientOperation,
} from '../nodes/InFakt/ClientExecute';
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

// ---------------------------------------------------------------------------
// A parameter that resolves to undefined must not crash the node
// ---------------------------------------------------------------------------

describe('string parameters that arrive as undefined', () => {
	// Fields fed by an expression over an empty or failed item arrive as undefined rather than
	// as the field default, and the node used to fail on .trim() with a message naming neither
	// the field nor itself. An absent optional field is simply absent from the payload.
	it('treats an undefined optional field as not filled in', async () => {
		const ctx = createMockContext({
			params: {
				business_activity_kind: 'private_person',
				first_name: 'Jan',
				last_name: 'Kowalski',
				email: 'jan@example.com',
				street: 'Testowa',
				street_number: '1',
				city: 'Warszawa',
				postal_code: '00-001',
				country: 'PL',
				nip: undefined,
				phone_number: undefined,
				flat_number: undefined,
			},
			httpResponse: { id: 1 },
		});

		await expect(executeClientOperation.call(ctx, 'create', 0, 'https://api.infakt.pl'))
			.resolves.toMatchObject({ id: 1 });

		const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
		const body = httpMock.mock.calls[0][1].body as { client: Record<string, unknown> };
		expect(body.client).not.toHaveProperty('nip');
		expect(body.client).not.toHaveProperty('phone_number');
		expect(body.client).not.toHaveProperty('flat_number');
	});
});

// ---------------------------------------------------------------------------
// handleApiError
// ---------------------------------------------------------------------------

describe('handleApiError', () => {
	it('throws with "Invalid API key" for 401', () => {
		expect(() => handleApiError({ httpCode: '401' }, MOCK_NODE)).toThrow('Invalid API key');
	});

	it('throws with "missing required scope" for 403', () => {
		expect(() => handleApiError({ httpCode: '403' }, MOCK_NODE)).toThrow('missing required scope');
	});

	it('throws with "Client not found" for 404', () => {
		expect(() => handleApiError({ httpCode: '404' }, MOCK_NODE)).toThrow('Client not found');
	});

	it('throws with "Validation error" for 422 with string errors', () => {
		const error = {
			httpCode: '422',
			response: { body: { errors: 'NIP is invalid' } },
		};
		expect(() => handleApiError(error, MOCK_NODE)).toThrow('Validation error: NIP is invalid');
	});

	it('throws with "Validation error" for 422 with array errors', () => {
		const error = {
			httpCode: '422',
			response: { body: { errors: ['field1 invalid', 'field2 missing'] } },
		};
		expect(() => handleApiError(error, MOCK_NODE)).toThrow('field1 invalid; field2 missing');
	});

	it('throws with "Validation error" for 422 with object errors', () => {
		const error = {
			httpCode: '422',
			response: { body: { errors: { nip: ['is invalid'], email: ['is blank'] } } },
		};
		expect(() => handleApiError(error, MOCK_NODE)).toThrow('nip: is invalid; email: is blank');
	});

	it('names what the error did carry when a 422 has no details', () => {
		// Saying "could not be processed" here reads like the API's own verdict and hides the
		// fact that we found nothing - listing the keys points at where to look next.
		const error = { httpCode: '422', response: { body: {} } };
		expect(() => handleApiError(error, MOCK_NODE)).toThrow('the API returned no details');
	});

	it('throws with "inFakt API error" for 5xx', () => {
		expect(() => handleApiError({ httpCode: '500' }, MOCK_NODE)).toThrow('inFakt API error');
		expect(() => handleApiError({ httpCode: '503' }, MOCK_NODE)).toThrow('inFakt API error');
	});

	it('throws generic NodeApiError for unknown status', () => {
		expect(() => handleApiError({ httpCode: '429' }, MOCK_NODE)).toThrow(NodeApiError);
	});

	it('throws generic NodeApiError when no httpCode', () => {
		expect(() => handleApiError({}, MOCK_NODE)).toThrow(NodeApiError);
	});
});

// ---------------------------------------------------------------------------
// runValidations
// ---------------------------------------------------------------------------

describe('runValidations', () => {
	it('does not throw for valid params', () => {
		expect(() =>
			runValidations({ country: 'PL', nip: '0001110009', email: 'a@b.com', postal_code: '00-001' }, MOCK_NODE, 0),
		).not.toThrow();
	});

	it('throws for invalid country code', () => {
		expect(() => runValidations({ country: 'pl' }, MOCK_NODE, 0)).toThrow(NodeOperationError);
	});

	// inFakt saves a client with an unknown code as PL without a word (E2E, 2026-11-04).
	it('throws for a well-formed code that is not a country', () => {
		expect(() => runValidations({ country: 'XX' }, MOCK_NODE, 0)).toThrow('Unknown country code "XX"');
	});

	it('throws for invalid NIP', () => {
		expect(() => runValidations({ nip: '1234567890' }, MOCK_NODE, 0)).toThrow(NodeOperationError);
	});

	it('throws for invalid email', () => {
		expect(() => runValidations({ email: 'not-an-email' }, MOCK_NODE, 0)).toThrow(NodeOperationError);
	});

	it('throws for invalid postal code', () => {
		expect(() => runValidations({ postal_code: '12345' }, MOCK_NODE, 0)).toThrow(NodeOperationError);
	});

	it('skips NIP validation for non-PL country', () => {
		expect(() => runValidations({ country: 'DE', nip: '12345' }, MOCK_NODE, 0)).not.toThrow();
	});

	it('skips postal code validation for non-PL country', () => {
		expect(() => runValidations({ country: 'DE', postal_code: '12345' }, MOCK_NODE, 0)).not.toThrow();
	});

	it('skips absent fields', () => {
		expect(() => runValidations({}, MOCK_NODE, 0)).not.toThrow();
	});

	it('accepts a whole number of days to payment', () => {
		expect(() => runValidations({ days_to_payment: '14' }, MOCK_NODE, 0)).not.toThrow();
	});

	it.each(['14 dni', '-3', '1.5'])('rejects days to payment "%s"', (value) => {
		expect(() => runValidations({ days_to_payment: value }, MOCK_NODE, 0)).toThrow(/whole number of days/);
	});
});

// ---------------------------------------------------------------------------
// validateBusinessKindFields
// ---------------------------------------------------------------------------

describe('validateBusinessKindFields', () => {
	it('does not throw when all required fields are present for private_person', () => {
		const params = { first_name: 'Jan', last_name: 'Kowalski' };
		expect(() => validateBusinessKindFields('private_person', params, MOCK_NODE, 0)).not.toThrow();
	});

	it('throws when first_name missing for private_person', () => {
		expect(() => validateBusinessKindFields('private_person', { last_name: 'X' }, MOCK_NODE, 0)).toThrow(
			'First Name is required for Private Person',
		);
	});

	it('throws when last_name missing for self_employed', () => {
		expect(() => validateBusinessKindFields('self_employed', { first_name: 'X' }, MOCK_NODE, 0)).toThrow(
			'Last Name is required for Self-Employed',
		);
	});

	it('throws when company_name missing for self_employed', () => {
		const params = { first_name: 'X', last_name: 'Y' };
		expect(() => validateBusinessKindFields('self_employed', params, MOCK_NODE, 0)).toThrow(
			'Company Name is required for Self-Employed',
		);
	});

	it('throws when company_name missing for other_business', () => {
		expect(() => validateBusinessKindFields('other_business', {}, MOCK_NODE, 0)).toThrow(
			'Company Name is required for Other Business',
		);
	});

	it('does not throw for other_business with company_name', () => {
		expect(() =>
			validateBusinessKindFields('other_business', { company_name: 'Acme' }, MOCK_NODE, 0),
		).not.toThrow();
	});

	it('uses custom context message', () => {
		expect(() =>
			validateBusinessKindFields('private_person', {}, MOCK_NODE, 0, 'required when changing to'),
		).toThrow('First Name is required when changing to Private Person');
	});
});

// ---------------------------------------------------------------------------
// executeClientOperation – integration tests
// ---------------------------------------------------------------------------

describe('executeClientOperation', () => {
	it('throws for unknown operation, naming the item', async () => {
		const ctx = createMockContext({});
		await expect(executeClientOperation.call(ctx, 'unknown', 5, 'https://api.infakt.pl')).rejects.toMatchObject({
			message: 'Unknown client operation: unknown',
			context: { itemIndex: 5 },
		});
	});

	describe('create', () => {
		it('calls POST /clients.json with correct payload', async () => {
			const ctx = createMockContext({
				params: {
					operation: 'create',
					business_activity_kind: 'self_employed',
					first_name: 'Jan',
					last_name: 'Kowalski',
					company_name: 'Firma',
					nip: '0001110009',
					email: 'jan@example.com',
					street: 'Testowa',
					street_number: '1',
					city: 'Warszawa',
					postal_code: '00-001',
					country: 'PL',
				},
				httpResponse: { id: 1 },
			});

			const result = await executeClientOperation.call(ctx, 'create', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ id: 1, was_created: true });

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith('inFaktApi', expect.objectContaining({
				method: 'POST',
				url: 'https://api.infakt.pl/clients.json',
			}));
		});

		it('sends website, note and the payment defaults', async () => {
			const ctx = createMockContext({
				params: {
					operation: 'create',
					business_activity_kind: 'other_business',
					company_name: 'Firma',
					nip: '0001110009',
					city: 'Warszawa',
					country: 'PL',
					web_site: 'https://firma.pl',
					note: 'VIP',
					payment_method: 'cash',
					days_to_payment: '21',
				},
				httpResponse: { id: 1 },
			});

			await executeClientOperation.call(ctx, 'create', 0, 'https://api.infakt.pl');

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock.mock.calls[0][1].body.client).toEqual(expect.objectContaining({
				web_site: 'https://firma.pl',
				note: 'VIP',
				payment_method: 'cash',
				days_to_payment: '21',
			}));
		});

		it('throws when first_name missing for private_person', async () => {
			const ctx = createMockContext({
				params: {
					business_activity_kind: 'private_person',
					last_name: 'Kowalski',
					nip: '0001110009',
					street: 'A',
					street_number: '1',
					city: 'B',
					postal_code: '00-001',
				},
			});

			await expect(executeClientOperation.call(ctx, 'create', 0, 'https://api.infakt.pl')).rejects.toThrow(
				'First Name is required for Private Person',
			);
		});

		it('throws when NIP missing for a business', async () => {
			const ctx = createMockContext({
				params: { business_activity_kind: 'other_business', company_name: 'Firma', city: 'B' },
			});

			await expect(executeClientOperation.call(ctx, 'create', 0, 'https://api.infakt.pl')).rejects.toThrow(
				'NIP is required for Other Business',
			);
		});

		it('throws when city missing', async () => {
			const ctx = createMockContext({
				params: { business_activity_kind: 'private_person', first_name: 'Jan', last_name: 'Kowalski' },
			});

			await expect(executeClientOperation.call(ctx, 'create', 0, 'https://api.infakt.pl')).rejects.toThrow(
				'City is required',
			);
		});

		it('creates a private person with only names and city - no NIP, e-mail or postal code', async () => {
			const ctx = createMockContext({
				params: { business_activity_kind: 'private_person', first_name: 'Jan', last_name: 'Kowalski', city: 'Krakow' },
				httpResponse: { id: 1 },
			});

			await executeClientOperation.call(ctx, 'create', 0, 'https://api.infakt.pl');

			const opts = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1];
			expect(opts.body.client).toEqual({
				business_activity_kind: 'private_person',
				first_name: 'Jan',
				last_name: 'Kowalski',
				city: 'Krakow',
			});
		});

		it('maps API error to NodeApiError', async () => {
			const ctx = createMockContext({
				params: {
					business_activity_kind: 'other_business',
					company_name: 'Firma',
					nip: '0001110009',
					email: 'test@example.com',
					street: 'A',
					street_number: '1',
					city: 'B',
					postal_code: '00-001',
				},
				httpError: { httpCode: '401' },
			});

			await expect(executeClientOperation.call(ctx, 'create', 0, 'https://api.infakt.pl')).rejects.toThrow(
				'Invalid API key',
			);
		});
	});

	describe('find', () => {
		it('calls GET /clients.json and returns entities', async () => {
			const ctx = createMockContext({
				params: { searchBy: 'nip', query: '0001110009', limit: 50 },
				httpResponse: { entities: [{ id: 1 }, { id: 2 }] },
			});

			const result = await executeClientOperation.call(ctx, 'find', 0, 'https://api.infakt.pl');
			expect(result).toEqual([{ id: 1 }, { id: 2 }]);
		});

		it('returns empty array when no entities', async () => {
			const ctx = createMockContext({
				params: { searchBy: 'email', query: 'x@y.com', limit: 10 },
				httpResponse: {},
			});

			const result = await executeClientOperation.call(ctx, 'find', 0, 'https://api.infakt.pl');
			expect(result).toEqual([]);
		});

		// An unknown criterion became a query key named "undefined", and inFakt answered
		// with every client; a blank query does the same.
		it('refuses an unknown Search By without calling inFakt', async () => {
			const ctx = createMockContext({ params: { searchBy: 'all', query: 'x', limit: 10 } });
			await expect(executeClientOperation.call(ctx, 'find', 0, 'https://api.infakt.pl')).rejects.toThrow('Unknown Search By');
			expect(ctx.helpers.httpRequestWithAuthentication).not.toHaveBeenCalled();
		});

		it('refuses a blank query without calling inFakt', async () => {
			const ctx = createMockContext({ params: { searchBy: 'nip', query: '   ', limit: 10 } });
			await expect(executeClientOperation.call(ctx, 'find', 0, 'https://api.infakt.pl')).rejects.toThrow('Query is required');
			expect(ctx.helpers.httpRequestWithAuthentication).not.toHaveBeenCalled();
		});

		it('trims the query', async () => {
			const ctx = createMockContext({ params: { searchBy: 'nip', query: ' 0001110009 ', limit: 10 }, httpResponse: { entities: [] } });
			await executeClientOperation.call(ctx, 'find', 0, 'https://api.infakt.pl');
			const qs = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1].qs;
			expect(qs['q[nip_eq]']).toBe('0001110009');
		});

		it('find walks all pages when Return All is set', async () => {
			const http = jest.fn()
				.mockResolvedValueOnce({ entities: Array.from({ length: 100 }, (_, i) => ({ id: i })) })
				.mockResolvedValueOnce({ entities: [{ id: 100 }] });
			const ctx = mockExecuteCtx(MOCK_NODE, { searchBy: 'nip', query: '0001110009', returnAll: true, limit: 50 }, http);
			const res = (await executeClientOperation.call(ctx, 'find', 0, 'https://api.infakt.pl')) as unknown[];
			expect(res).toHaveLength(101);
			expect(http.mock.calls[0][1].url).toBe('https://api.infakt.pl/clients.json');
			expect(http.mock.calls[1][1].qs.offset).toBe(100);
		});
	});

	describe('get', () => {
		it('calls GET /clients/{id}.json', async () => {
			const ctx = createMockContext({
				params: { clientId: 42 },
				httpResponse: { id: 42, company_name: 'Acme' },
			});

			const result = await executeClientOperation.call(ctx, 'get', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ id: 42, company_name: 'Acme' });

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith('inFaktApi', expect.objectContaining({
				method: 'GET',
				url: 'https://api.infakt.pl/clients/42.json',
			}));
		});

		it('maps 404 to "Client not found"', async () => {
			const ctx = createMockContext({
				params: { clientId: 999 },
				httpError: { httpCode: '404' },
			});

			await expect(executeClientOperation.call(ctx, 'get', 0, 'https://api.infakt.pl')).rejects.toThrow(
				'Client not found',
			);
		});
	});

	describe('update', () => {
		it('calls PUT /clients/{id}.json with partial payload', async () => {
			const ctx = createMockContext({
				params: { clientId: 10, email: 'new@test.com' },
				httpResponse: { id: 10 },
			});

			const result = await executeClientOperation.call(ctx, 'update', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ id: 10, was_updated: true });

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith('inFaktApi', expect.objectContaining({
				method: 'PUT',
				url: 'https://api.infakt.pl/clients/10.json',
			}));
		});

		it('validates business kind dependencies on update', async () => {
			const ctx = createMockContext({
				params: {
					clientId: 10,
					business_activity_kind: 'private_person',
				},
			});

			await expect(executeClientOperation.call(ctx, 'update', 0, 'https://api.infakt.pl')).rejects.toThrow(
				'First Name is required when changing to Private Person',
			);
		});
	});

	describe('delete', () => {
		it('calls DELETE /clients/{id}.json and returns output', async () => {
			const ctx = createMockContext({
				params: { clientId: 7 },
				httpResponse: undefined,
			});

			const result = await executeClientOperation.call(ctx, 'delete', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ deleted: true, clientId: 7 });

			const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
			expect(httpMock).toHaveBeenCalledWith('inFaktApi', expect.objectContaining({
				method: 'DELETE',
				url: 'https://api.infakt.pl/clients/7.json',
			}));
		});
	});
});
