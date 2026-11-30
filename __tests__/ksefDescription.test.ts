/* eslint-disable @typescript-eslint/no-explicit-any */
import { ksefDescription } from '../nodes/InFakt/KsefDescription';

function byName(name: string) {
	return ksefDescription.filter((p) => p.name === name);
}

describe('ksefDescription', () => {
	it('every property is scoped to resource=ksef', () => {
		for (const p of ksefDescription) {
			expect((p.displayOptions?.show as any)?.resource).toEqual(['ksef']);
		}
	});

	it('operation dropdown offers the six KSeF operations', () => {
		const op = ksefDescription.find((p) => p.name === 'operation');
		expect(op).toBeDefined();
		const values = (op!.options as Array<{ value: string }>).map((o) => o.value).sort();
		expect(values).toEqual(
			['checkIntegration', 'getDocumentStatus', 'importByNumber', 'importCosts', 'importIncomes', 'sendBatch'].sort(),
		);
	});

	// POST /ksef2/cancel_export.json is undocumented and refuses API keys with 403.
	it('does not offer Cancel Export', () => {
		const op = ksefDescription.find((p) => p.name === 'operation');
		expect((op!.options as Array<{ value: string }>).map((o) => o.value)).not.toContain('cancelExport');
	});

	it('ksefNumber + fileFormat are scoped to importByNumber', () => {
		expect((byName('ksefNumber')[0].displayOptions?.show as any)?.operation).toEqual(['importByNumber']);
		expect((byName('fileFormat')[0].displayOptions?.show as any)?.operation).toEqual(['importByNumber']);
	});

	it('documentUuid is scoped to getDocumentStatus', () => {
		expect((byName('documentUuid')[0].displayOptions?.show as any)?.operation).toEqual(['getDocumentStatus']);
	});

	it('uuids is required and scoped to sendBatch', () => {
		expect((byName('uuids')[0].displayOptions?.show as any)?.operation).toEqual(['sendBatch']);
		expect(byName('uuids')[0].required).toBe(true);
	});

	// inFakt refuses an import listing without both dates and an order, whatever its reference says.
	it('requires the date range and offers Asc / Desc as the order', () => {
		for (const name of ['dateFrom', 'dateTo']) {
			expect(byName(name)[0].required).toBe(true);
			expect((byName(name)[0].displayOptions?.show as any)?.operation.sort()).toEqual(['importCosts', 'importIncomes']);
		}
		const order = byName('order')[0];
		expect(order.type).toBe('options');
		expect((order.options as Array<{ value: string }>).map((o) => o.value)).toEqual(['Asc', 'Desc']);
	});

	it('import pagination is scoped to importIncomes + importCosts and obeys lint gates', () => {
		const limit = byName('limit')[0];
		expect(limit.default).toBe(50);
		expect((limit.displayOptions?.show as any)?.returnAll).toEqual([false]);
		expect((limit.displayOptions?.show as any)?.operation.sort()).toEqual(['importCosts', 'importIncomes']);
		expect(byName('returnAll')[0].description).toBe('Whether to return all results or only up to a given limit');
	});
});
