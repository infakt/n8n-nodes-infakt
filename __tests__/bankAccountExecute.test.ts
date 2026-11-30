import type { IExecuteFunctions, INode } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import { executeBankAccountOperation, handleApiError } from '../nodes/InFakt/BankAccountExecute';
import { bankAccountDescription } from '../nodes/InFakt/BankAccountDescription';

const MOCK_NODE: INode = {
	id: 'test-node', name: 'Test Node', type: '@infakt/n8n-nodes-infakt.inFakt',
	typeVersion: 1, position: [0, 0], parameters: {},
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
		getNodeParameter: jest.fn((name: string, _index: number, fallback?: unknown) =>
			name in params ? params[name] : fallback ?? '',
		),
		getNode: jest.fn(() => MOCK_NODE),
		helpers: { httpRequestWithAuthentication: httpMock },
	} as unknown as IExecuteFunctions;
}

describe('bankAccount handleApiError', () => {
	it('throws "Bank Account not found" for 404', () => {
		expect(() => handleApiError({ httpCode: '404' }, MOCK_NODE)).toThrow('Bank Account not found');
	});
	it('throws with bank_accounts scope hint for 403', () => {
		expect(() => handleApiError({ httpCode: '403' }, MOCK_NODE)).toThrow(
			'api:sensitive:bank_accounts:read, api:sensitive:bank_accounts:write',
		);
	});
	it('throws generic NodeApiError for unknown status', () => {
		expect(() => handleApiError({ httpCode: '418' }, MOCK_NODE)).toThrow(NodeApiError);
	});
});

describe('executeBankAccountOperation', () => {
	it('throws for unknown operation', async () => {
		const ctx = createMockContext({});
		await expect(executeBankAccountOperation.call(ctx, 'bogus', 0, 'https://api.infakt.pl')).rejects.toThrow(
			NodeOperationError,
		);
	});

	it('create requires account_number', async () => {
		const ctx = createMockContext({ params: { bank_name: 'Santander' } });
		await expect(executeBankAccountOperation.call(ctx, 'create', 0, 'https://api.infakt.pl')).rejects.toThrow(
			'Account Number is required.',
		);
	});

	it('create requires bank_name', async () => {
		const ctx = createMockContext({ params: { account_number: 'PL61' } });
		await expect(executeBankAccountOperation.call(ctx, 'create', 0, 'https://api.infakt.pl')).rejects.toThrow(
			'Bank Name is required.',
		);
	});

	it('create POSTs a bank_account envelope and tags was_created', async () => {
		const ctx = createMockContext({
			params: { account_number: 'PL61109010140000071219812874', bank_name: 'Santander', default: true },
			httpResponse: { id: 7, account_number: 'PL61109010140000071219812874' },
		});
		const res = await executeBankAccountOperation.call(ctx, 'create', 0, 'https://api.infakt.pl');
		expect(res).toMatchObject({ id: 7, was_created: true });
		const call = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1];
		expect(call.method).toBe('POST');
		expect(call.url).toBe('https://api.infakt.pl/bank_accounts.json');
		expect(call.body).toEqual({
			bank_account: { account_number: 'PL61109010140000071219812874', bank_name: 'Santander', default: true },
		});
	});

	it('find returns the entities array via auto-pagination', async () => {
		const ctx = createMockContext({
			params: { searchBy: 'all', returnAll: false, limit: 50 },
			httpResponse: { entities: [{ id: 1 }, { id: 2 }] },
		});
		const res = await executeBankAccountOperation.call(ctx, 'find', 0, 'https://api.infakt.pl');
		expect(res).toEqual([{ id: 1 }, { id: 2 }]);
	});

	it('delete returns a deleted marker with the id', async () => {
		const ctx = createMockContext({ params: { bankAccountId: '42' }, httpResponse: {} });
		const res = await executeBankAccountOperation.call(ctx, 'delete', 0, 'https://api.infakt.pl');
		expect(res).toEqual({ deleted: true, bankAccountId: '42' });
	});
});

describe('bankAccountDescription', () => {
	it('every property is scoped to resource=bankAccount', () => {
		for (const p of bankAccountDescription) {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			expect((p.displayOptions?.show as any)?.resource).toEqual(['bankAccount']);
		}
	});

	it('operation dropdown offers full CRUD', () => {
		const op = bankAccountDescription.find((p) => p.name === 'operation');
		const values = (op!.options as Array<{ value: string }>).map((o) => o.value);
		expect(values).toEqual(expect.arrayContaining(['create', 'get', 'find', 'update', 'delete']));
	});

	it('account_number and bank_name are required on create', () => {
		const required = bankAccountDescription.filter((p) => p.required);
		const names = required.map((p) => p.name);
		expect(names).toEqual(expect.arrayContaining(['account_number', 'bank_name']));
	});

	it('exposes a Return All toggle and a Limit shown only when returnAll=false', () => {
		const limit = bankAccountDescription.find((p) => p.name === 'limit');
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		expect((limit!.displayOptions!.show as any).returnAll).toEqual([false]);
		expect(bankAccountDescription.some((p) => p.name === 'returnAll')).toBe(true);
	});
});

describe('bankAccount parameters fed by expressions', () => {
	it('accepts a numeric id in the Bank Account ID field', async () => {
		const ctx = createMockContext({ params: { bankAccountId: 42 }, httpResponse: { id: 42 } });
		await executeBankAccountOperation.call(ctx, 'get', 0, 'https://api.infakt.pl');
		const httpMock = ctx.helpers.httpRequestWithAuthentication as jest.Mock;
		expect(httpMock.mock.calls[0][1].url).toBe('https://api.infakt.pl/bank_accounts/42.json');
	});

	it('still reports the missing field when the parameter is null', async () => {
		const ctx = createMockContext({ params: { bankAccountId: null } });
		await expect(executeBankAccountOperation.call(ctx, 'get', 0, 'https://api.infakt.pl')).rejects.toThrow(
			'Bank Account ID is required.',
		);
	});
});
