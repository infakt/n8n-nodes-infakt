/* eslint-disable @typescript-eslint/no-explicit-any */
import { executeMossVatRateOperation, handleApiError } from '../nodes/InFakt/MossVatRateExecute';
import { mossVatRateDescription } from '../nodes/InFakt/MossVatRateDescription';
import type { IExecuteFunctions, INode } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

const MOCK_NODE: INode = {
	id: 'test-node', name: 'Test Node', type: '@infakt/n8n-nodes-infakt.inFakt',
	typeVersion: 1, position: [0, 0], parameters: {},
};

function mockCtx(params: Record<string, unknown>, httpImpl: jest.Mock): IExecuteFunctions {
	return {
		getNodeParameter: (name: string, _i: number, fallback?: unknown) =>
			name in params ? params[name] : fallback,
		getNode: () => MOCK_NODE,
		helpers: { httpRequestWithAuthentication: httpImpl },
	} as unknown as IExecuteFunctions;
}

const BASE = 'https://api.infakt.pl/api/v3';

describe('mossVatRate handleApiError', () => {
	it('throws "MOSS VAT Rate not found" for 404', () => {
		expect(() => handleApiError({ httpCode: '404' }, MOCK_NODE)).toThrow('MOSS VAT Rate not found');
	});
	it('throws with api:invoices:read scope hint for 403', () => {
		expect(() => handleApiError({ httpCode: '403' }, MOCK_NODE)).toThrow('api:invoices:read');
	});
	it('throws generic NodeApiError for unknown status', () => {
		expect(() => handleApiError({ httpCode: '418' }, MOCK_NODE)).toThrow(NodeApiError);
	});
});

describe('executeMossVatRateOperation — list', () => {
	it('throws for unknown operation', async () => {
		const ctx = mockCtx({}, jest.fn());
		await expect(executeMossVatRateOperation.call(ctx, 'bogus', 0, BASE)).rejects.toThrow(NodeOperationError);
	});

	it('list returns all entities via the resilient runtime (Return All)', async () => {
		const http = jest.fn()
			.mockResolvedValueOnce({ entities: Array.from({ length: 100 }, (_, i) => ({ id: i })) })
			.mockResolvedValueOnce({ entities: [{ id: 100 }] });
		const ctx = mockCtx({ returnAll: true, limit: 50 }, http);
		const res = (await executeMossVatRateOperation.call(ctx, 'list', 0, BASE)) as any[];
		expect(res).toHaveLength(101);
		expect(http.mock.calls[0][1].url).toBe(`${BASE}/moss_vat_rates.json`);
	});

	it('list respects limit when not Return All', async () => {
		const http = jest.fn().mockResolvedValue({ entities: Array.from({ length: 100 }, (_, i) => ({ id: i })) });
		const ctx = mockCtx({ returnAll: false, limit: 30 }, http);
		const res = (await executeMossVatRateOperation.call(ctx, 'list', 0, BASE)) as any[];
		expect(res).toHaveLength(30);
	});
});

describe('mossVatRateDescription', () => {
	it('every property is scoped to resource=mossVatRate', () => {
		for (const p of mossVatRateDescription) {
			expect((p.displayOptions?.show as any)?.resource).toEqual(['mossVatRate']);
		}
	});

	it('exposes a Return All toggle and a Limit shown only when returnAll=false', () => {
		const limit = mossVatRateDescription.find((p) => p.name === 'limit');
		expect((limit!.displayOptions!.show as any).returnAll).toEqual([false]);
		expect(mossVatRateDescription.some((p) => p.name === 'returnAll')).toBe(true);
	});

	it('does not expose an offset field', () => {
		expect(mossVatRateDescription.some((p) => p.name === 'offset')).toBe(false);
	});
});
