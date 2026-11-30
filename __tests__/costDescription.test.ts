import type { INodeProperties } from 'n8n-workflow';
import { costDescription } from '../nodes/InFakt/CostDescription';

function byName(name: string) {
	return costDescription.filter((p: INodeProperties) => p.name === name);
}

describe('costDescription', () => {
	it('every property is scoped to resource=cost', () => {
		for (const p of costDescription) {
			expect((p.displayOptions?.show as Record<string, unknown>)?.resource).toEqual(['cost']);
		}
	});

	it('operation dropdown offers exactly upload/get/list/downloadFile', () => {
		const op = costDescription.find((p: INodeProperties) => p.name === 'operation');
		expect(op).toBeDefined();
		const values = (op!.options as Array<{ value: string }>).map((o) => o.value);
		expect(values.sort()).toEqual(['downloadFile', 'get', 'list', 'upload']);
	});

	it('binaryPropertyName + fileName are scoped to operation=upload', () => {
		for (const name of ['binaryPropertyName', 'fileName']) {
			const props = byName(name);
			expect(props.length).toBeGreaterThan(0);
			expect((props[0].displayOptions?.show as Record<string, unknown>)?.operation).toEqual(['upload']);
		}
	});

	it('costUuid is scoped to operation=get and downloadFile', () => {
		expect((byName('costUuid')[0].displayOptions?.show as Record<string, unknown>)?.operation).toEqual([
			'get',
			'downloadFile',
		]);
		expect(byName('uuids')).toHaveLength(0);
	});

	it('list pagination obeys n8n lint gates (limit default 50; returnAll description)', () => {
		const limit = byName('limit')[0];
		expect(limit.default).toBe(50);
		expect((limit.displayOptions?.show as Record<string, unknown>)?.returnAll).toEqual([false]);
		const returnAll = byName('returnAll')[0];
		expect(returnAll.description).toBe('Whether to return all results or only up to a given limit');
	});
});
