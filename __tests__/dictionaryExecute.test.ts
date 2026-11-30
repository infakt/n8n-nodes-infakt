import { dictionaryDescription } from '../nodes/InFakt/DictionaryDescription';
import type { IExecuteFunctions, INode } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { executeDictionaryOperation } from '../nodes/InFakt/DictionaryExecute';

const MOCK_NODE: INode = {
	id: 'test-node', name: 'Test Node', type: '@infakt/n8n-nodes-infakt.inFakt',
	typeVersion: 1, position: [0, 0], parameters: {},
};

function createMockContext(overrides: {
	params?: Record<string, unknown>;
	httpResponse?: unknown;
}): IExecuteFunctions {
	const { params = {}, httpResponse = { entities: [] } } = overrides;
	const httpMock = jest.fn().mockResolvedValue(httpResponse);
	return {
		getNodeParameter: jest.fn((name: string, _index: number, fallback?: unknown) =>
			name in params ? params[name] : fallback ?? '',
		),
		getNode: jest.fn(() => MOCK_NODE),
		helpers: { httpRequestWithAuthentication: httpMock },
	} as unknown as IExecuteFunctions;
}

describe('executeDictionaryOperation', () => {
	it('throws for unknown operation', async () => {
		const ctx = createMockContext({});
		await expect(executeDictionaryOperation.call(ctx, 'gtu', 'bogus', 0, 'https://api.infakt.pl')).rejects.toThrow(
			NodeOperationError,
		);
	});

	it('list GETs /gtus.json and returns entities', async () => {
		const ctx = createMockContext({
			params: { returnAll: false, limit: 100 },
			httpResponse: { entities: [{ id: 1, symbol: 'GTU_01' }] },
		});
		const res = await executeDictionaryOperation.call(ctx, 'gtu', 'list', 0, 'https://api.infakt.pl');
		expect(res).toEqual([{ id: 1, symbol: 'GTU_01' }]);
		const call = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1];
		expect(call.url).toBe('https://api.infakt.pl/gtus.json');
	});

	it('listSelected GETs /gtus/selected.json for gtu', async () => {
		const ctx = createMockContext({ params: { returnAll: false, limit: 100 }, httpResponse: { entities: [] } });
		await executeDictionaryOperation.call(ctx, 'gtu', 'listSelected', 0, 'https://api.infakt.pl');
		const call = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1];
		expect(call.url).toBe('https://api.infakt.pl/gtus/selected.json');
	});

	it('list GETs /countries.json for countries', async () => {
		const ctx = createMockContext({ params: { returnAll: false, limit: 100 }, httpResponse: { entities: [] } });
		await executeDictionaryOperation.call(ctx, 'countries', 'list', 0, 'https://api.infakt.pl');
		const call = (ctx.helpers.httpRequestWithAuthentication as jest.Mock).mock.calls[0][1];
		expect(call.url).toBe('https://api.infakt.pl/countries.json');
	});

	it('listSelected is rejected for a dictionary without a selected variant', async () => {
		const ctx = createMockContext({ params: { returnAll: false, limit: 100 } });
		await expect(
			executeDictionaryOperation.call(ctx, 'countries', 'listSelected', 0, 'https://api.infakt.pl'),
		).rejects.toThrow('not available');
	});
});

describe('dictionaryDescription', () => {
	it('every property is scoped to resource=dictionary', () => {
		for (const p of dictionaryDescription) {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			expect((p.displayOptions?.show as any)?.resource).toEqual(['dictionary']);
		}
	});

	it('exposes a dictionary selector with gtu/countries/flatRate', () => {
		const sel = dictionaryDescription.find((p) => p.name === 'dictionary');
		const values = (sel!.options as Array<{ value: string }>).map((o) => o.value);
		expect(values).toEqual(expect.arrayContaining(['gtu', 'countries', 'flatRate']));
	});

	it('offers listSelected ONLY for the gtu dictionary', () => {
		const opProps = dictionaryDescription.filter((p) => p.name === 'operation');
		for (const op of opProps) {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const shownFor = (op.displayOptions?.show as any)?.dictionary as string[];
			const values = (op.options as Array<{ value: string }>).map((o) => o.value);
			if (values.includes('listSelected')) {
				expect(shownFor).toEqual(['gtu']);
			} else {
				expect(shownFor).toEqual(expect.not.arrayContaining(['gtu']));
			}
		}
	});

	it('exposes a Return All toggle and a Limit shown only when returnAll=false', () => {
		const limit = dictionaryDescription.find((p) => p.name === 'limit');
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		expect((limit!.displayOptions!.show as any).returnAll).toEqual([false]);
		expect(dictionaryDescription.some((p) => p.name === 'returnAll')).toBe(true);
	});
});
