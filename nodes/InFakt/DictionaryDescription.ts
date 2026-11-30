import type { INodeProperties } from 'n8n-workflow';

// Also the fallback execute() reads when the parameter is missing.
export const DEFAULT_DICTIONARY = 'gtu';

const dictionaryProperty: INodeProperties = {
	displayName: 'Dictionary',
	name: 'dictionary',
	type: 'options',
	noDataExpression: true,
	options: [
		{ name: 'GTU Codes', value: 'gtu', description: 'Goods and Services Classification codes used in JPK_V7 reporting' },
		{ name: 'Countries', value: 'countries', description: 'Full list of countries and their 2-letter ISO 3166-1 codes' },
		{ name: 'Flat Rates', value: 'flatRate', description: 'Tax symbols available to taxpayers on the flat-rate income tax' },
		{ name: 'VAT Exemption Reasons', value: 'vatExemption', description: 'Legal bases for a VAT exemption; an invoice with "zw" lines names one by its ID' },
	],
	default: DEFAULT_DICTIONARY,
	description: 'Which reference dictionary to query',
};

// n8n cannot filter an option dropdown by another parameter, so GTU (which has a
// /selected variant) and the plain read-only dictionaries get separate operation
// properties scoped by `dictionary`.
const operationPropertyGtu: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { dictionary: ['gtu'] } },
	options: [
		{ name: 'Get Many', value: 'list', action: 'Get many GTU codes', description: 'Return all available GTU codes' },
		{ name: 'Get Selected', value: 'listSelected', action: 'Get selected GTU codes', description: 'Return only GTU codes selected on the account' },
	],
	default: 'list',
};

const operationPropertyReadOnly: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { dictionary: ['countries', 'flatRate', 'vatExemption'] } },
	options: [
		{ name: 'Get Many', value: 'list', action: 'Get many entries', description: 'Return all entries in the dictionary' },
	],
	default: 'list',
};

const paginationFields: INodeProperties[] = [
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		description: 'Whether to return all results or only up to a given limit',
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		default: 50,
		typeOptions: { minValue: 1 },
		displayOptions: { show: { returnAll: [false] } },
		description: 'Max number of results to return',
	},
];

function scopeToDictionaryResource(props: INodeProperties[]): INodeProperties[] {
	return props.map((prop) => {
		const existing = prop.displayOptions?.show ?? {};
		return {
			...prop,
			displayOptions: { ...prop.displayOptions, show: { ...existing, resource: ['dictionary'] } },
		} as INodeProperties;
	});
}

export const dictionaryDescription: INodeProperties[] = scopeToDictionaryResource([
	dictionaryProperty,
	operationPropertyGtu,
	operationPropertyReadOnly,
	...paginationFields,
]);
