import { NodeHelpers } from 'n8n-workflow';
import type { INodeParameters, INodeProperties, INodePropertyOptions } from 'n8n-workflow';
import { InFakt } from '../nodes/InFakt/InFakt.node';

// n8n's node panel lists one action per resource and operation, and picking one sets only those
// two parameters. Every action must then resolve to a node that still has them: a resource
// shown only under a field the panel does not set is dropped, and the run fails with
// "Could not get parameter" before any request is sent.

const properties = new InFakt().description.properties;

function optionValues(property: INodeProperties): string[] {
	return (property.options as INodePropertyOptions[]).map((o) => String(o.value));
}

const actions: Array<[string, string]> = [];
const resources = properties.filter((p) => p.name === 'resource').flatMap(optionValues);
for (const resource of resources) {
	for (const property of properties) {
		if (property.name !== 'operation') continue;
		if (!property.displayOptions?.show?.resource?.includes(resource)) continue;
		for (const operation of optionValues(property)) actions.push([resource, operation]);
	}
}

describe('every action picked from the node panel', () => {
	it('covers every area of the node', () => {
		const resources = new Set(actions.map(([resource]) => resource));
		expect([...resources].sort()).toEqual([
			'accounting', 'bankAccount', 'client', 'cost', 'dictionary', 'internalEvidence',
			'internalInvoice', 'invoice', 'ksef', 'mossVatRate', 'product', 'vatRate',
		]);
	});

	it.each(actions)('%s: %s keeps its resource and operation', (resource, operation) => {
		const picked: INodeParameters = { resource, operation };
		const resolved = NodeHelpers.getNodeParameters(properties, picked, true, false, null, null);
		expect(resolved).toMatchObject({ resource, operation });
	});

	it('has a single Resource field, so no area depends on another field to be shown', () => {
		const resourceFields = properties.filter((p) => p.name === 'resource');
		expect(resourceFields).toHaveLength(1);
		expect(resourceFields[0].displayOptions).toBeUndefined();
	});
});
