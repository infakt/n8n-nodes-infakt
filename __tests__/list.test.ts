import type { IExecuteFunctions } from 'n8n-workflow';
import { listCollection, readFindCriterion, readPaging } from '../nodes/InFakt/list';

function ctx(params: Record<string, unknown>, http: jest.Mock): IExecuteFunctions {
	return {
		getNodeParameter: jest.fn((name: string, _index: number, fallback?: unknown) => (name in params ? params[name] : fallback)),
		getNode: jest.fn(() => ({ name: 'inFakt' })),
		helpers: { httpRequestWithAuthentication: http },
	} as unknown as IExecuteFunctions;
}

describe('readPaging', () => {
	it('defaults to the first 50 records', () => {
		expect(readPaging(ctx({}, jest.fn()), 0)).toEqual({ returnAll: false, limit: 50 });
	});

	it('reads Return All and a Limit fed by an expression', () => {
		expect(readPaging(ctx({ returnAll: true, limit: '120' }, jest.fn()), 0)).toEqual({ returnAll: true, limit: 120 });
	});
});

describe('listCollection', () => {
	it('pages through the collection with the query and the limit', async () => {
		const http = jest.fn().mockResolvedValue({ entities: [{ id: 1 }, { id: 2 }], metainfo: { total_count: 2 } });
		const result = await listCollection(ctx({}, http), 'https://api.sandbox-infakt.pl/api/v3/x.json', { 'q[a]': 'b' }, { returnAll: false, limit: 5 }, jest.fn() as never);
		expect(result).toEqual([{ id: 1 }, { id: 2 }]);
		expect(http.mock.calls[0][1]).toMatchObject({ method: 'GET', url: 'https://api.sandbox-infakt.pl/api/v3/x.json', qs: { 'q[a]': 'b', limit: 5, offset: 0 } });
	});

	it("reports a failed request through the resource's handler", async () => {
		const failure = Object.assign(new Error('boom'), { httpCode: '404' });
		const onError = jest.fn(() => {
			throw new Error('Thing not found.');
		});
		const http = jest.fn().mockRejectedValue(failure);
		await expect(
			listCollection(ctx({}, http), 'https://api.sandbox-infakt.pl/api/v3/x.json', {}, { returnAll: true, limit: 50 }, onError as never),
		).rejects.toThrow('Thing not found.');
		expect(onError).toHaveBeenCalledWith(failure, { name: 'inFakt' });
	});
});

describe('readFindCriterion', () => {
	it('defaults to All and lets All and Paid Status through without a query', () => {
		expect(readFindCriterion(ctx({}, jest.fn()), 0)).toEqual({ searchBy: 'all', query: '' });
		expect(readFindCriterion(ctx({ searchBy: 'paid_status' }, jest.fn()), 0)).toEqual({ searchBy: 'paid_status', query: '' });
	});

	it('trims the query of a criterion', () => {
		expect(readFindCriterion(ctx({ searchBy: 'number', query: ' 2/11/2026 ' }, jest.fn()), 0)).toEqual({
			searchBy: 'number',
			query: '2/11/2026',
		});
	});

	it('refuses a criterion whose query came out empty, instead of listing everything', () => {
		expect(() => readFindCriterion(ctx({ searchBy: 'number', query: '  ' }, jest.fn()), 0)).toThrow(
			'Query is empty - searching by "number" needs a value.',
		);
	});
});
