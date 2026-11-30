import { InFaktTrigger } from '../nodes/InFakt/InFaktTrigger.node';
import { InFaktPollingTrigger } from '../nodes/InFakt/InFaktPollingTrigger.node';
import pkg from '../package.json';

describe('trigger node descriptions', () => {
	it('webhook trigger is a trigger with a POST webhook and no inputs', () => {
		const d = new InFaktTrigger().description;
		expect(d.displayName.endsWith('Trigger')).toBe(true);
		expect(d.group).toContain('trigger');
		expect(d.inputs).toEqual([]);
		expect(d.webhooks?.[0]).toMatchObject({ httpMethod: 'POST', path: 'webhook' });
		// Without it n8n answers an accepted event with the literal text "firstEntryJson".
		expect(d.webhooks?.[0]).toMatchObject({ responseMode: 'onReceived', responseData: 'noData' });
		expect(d.properties.find((p) => p.name === 'events')?.options).toHaveLength(8);
	});

	it('polling trigger is a polling trigger with no inputs and credentials', () => {
		const d = new InFaktPollingTrigger().description;
		expect(d.displayName.endsWith('Trigger')).toBe(true);
		expect(d.group).toContain('trigger');
		expect(d.polling).toBe(true);
		expect(d.inputs).toEqual([]);
		expect(d.credentials?.[0]).toMatchObject({ name: 'inFaktApi', required: true });
	});

	it('both nodes are registered in package.json n8n.nodes', () => {
		expect(pkg.n8n.nodes).toContain('dist/nodes/InFakt/InFaktTrigger.node.js');
		expect(pkg.n8n.nodes).toContain('dist/nodes/InFakt/InFaktPollingTrigger.node.js');
	});
});
