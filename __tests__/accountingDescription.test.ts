/* eslint-disable @typescript-eslint/no-explicit-any */
import type { INodeProperties } from 'n8n-workflow';
import { accountingDescription } from '../nodes/InFakt/AccountingDescription';

function byName(name: string): INodeProperties[] {
	return accountingDescription.filter((p) => p.name === name);
}

describe('accountingDescription', () => {
	it('every property is scoped to resource=accounting', () => {
		for (const p of accountingDescription) {
			expect((p.displayOptions?.show as any)?.resource).toEqual(['accounting']);
		}
	});

	it('accountingType dropdown offers jpkV7/incomeTax/zus', () => {
		const sel = accountingDescription.find((p) => p.name === 'accountingType');
		expect(sel).toBeDefined();
		const values = (sel!.options as Array<{ value: string }>).map((o) => o.value);
		expect(values.sort()).toEqual(['incomeTax', 'jpkV7', 'zus']);
	});

	it('operation dropdown offers list/get/markPaid', () => {
		const op = accountingDescription.find((p) => p.name === 'operation');
		expect(op).toBeDefined();
		const values = (op!.options as Array<{ value: string }>).map((o) => o.value);
		expect(values.sort()).toEqual(['get', 'list', 'markPaid']);
	});

	it('recordId is scoped to operation get + markPaid', () => {
		const recordId = byName('recordId')[0];
		expect(recordId).toBeDefined();
		expect((recordId.displayOptions?.show as any)?.operation.sort()).toEqual(['get', 'markPaid']);
	});

	it('list pagination obeys n8n lint gates (limit default 50; returnAll description)', () => {
		const limit = byName('limit')[0];
		expect(limit.default).toBe(50);
		expect((limit.displayOptions?.show as any)?.returnAll).toEqual([false]);
		expect((limit.displayOptions?.show as any)?.operation).toEqual(['list']);
		const returnAll = byName('returnAll')[0];
		expect(returnAll.description).toBe('Whether to return all results or only up to a given limit');
	});
});
