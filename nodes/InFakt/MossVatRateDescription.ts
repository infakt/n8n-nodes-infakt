import type { INodeProperties } from 'n8n-workflow';

const operationProperty: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	options: [
		{ name: 'Get Many', value: 'list', action: 'Get many OSS/MOSS VAT rates', description: 'Return all VAT rates available for OSS and MOSS invoices' },
	],
	default: 'list',
};

const listFields: INodeProperties[] = [
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		displayOptions: { show: { operation: ['list'] } },
		description: 'Whether to return all results or only up to a given limit',
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		default: 50,
		typeOptions: { minValue: 1, maxValue: 100 },
		displayOptions: { show: { operation: ['list'], returnAll: [false] } },
		description: 'Max number of results to return',
	},
];

function scopeToMossVatRateResource(props: INodeProperties[]): INodeProperties[] {
	return props.map((prop) => {
		const existing = prop.displayOptions?.show ?? {};
		return {
			...prop,
			displayOptions: {
				...prop.displayOptions,
				show: { ...existing, resource: ['mossVatRate'] },
			},
		} as INodeProperties;
	});
}

export const mossVatRateDescription: INodeProperties[] = scopeToMossVatRateResource([
	operationProperty,
	...listFields,
]);
