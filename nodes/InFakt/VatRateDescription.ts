import type { INodeProperties } from 'n8n-workflow';

// ---------------------------------------------------------------------------
// Operation selector
// ---------------------------------------------------------------------------

const operationProperty: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	options: [
		{ name: 'Get Many', value: 'list', action: 'Get many VAT rates', description: 'Return the full list of available VAT rates' },
	],
	default: 'list',
};

// ---------------------------------------------------------------------------
// List fields
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Export combined description — every property scoped to resource: ['vatRate']
// ---------------------------------------------------------------------------

function scopeToVatRateResource(props: INodeProperties[]): INodeProperties[] {
	return props.map((prop) => {
		const existing = prop.displayOptions?.show ?? {};
		return {
			...prop,
			displayOptions: {
				...prop.displayOptions,
				show: { ...existing, resource: ['vatRate'] },
			},
		} as INodeProperties;
	});
}

export const vatRateDescription: INodeProperties[] = scopeToVatRateResource([
	operationProperty,
	...listFields,
]);
