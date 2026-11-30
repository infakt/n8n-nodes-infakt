import type { INodeProperties } from 'n8n-workflow';
import { toUpdateField } from './updateFields';

// ---------------------------------------------------------------------------
// Operation selector
// ---------------------------------------------------------------------------

const operationProperty: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	options: [
		{ name: 'Create', value: 'create', action: 'Create a bank account', description: 'Add a new bank account' },
		{ name: 'Delete', value: 'delete', action: 'Delete a bank account', description: 'Delete an existing bank account' },
		{ name: 'Get', value: 'get', action: 'Get a bank account', description: 'Get a single bank account by ID' },
		{ name: 'Get Many', value: 'find', action: 'Get many bank accounts', description: 'List or search bank accounts' },
		{ name: 'Update', value: 'update', action: 'Update a bank account', description: 'Update an existing bank account' },
	],
	default: 'create',
};

// ---------------------------------------------------------------------------
// Shared: Bank Account ID field
// ---------------------------------------------------------------------------

const UUID_OPERATIONS = ['get', 'update', 'delete'];

const bankAccountIdField: INodeProperties = {
	displayName: 'Bank Account ID',
	name: 'bankAccountId',
	type: 'string',
	required: true,
	default: '',
	placeholder: '12345',
	displayOptions: { show: { operation: UUID_OPERATIONS } },
	description: 'Numeric ID of the bank account in inFakt',
};

// ---------------------------------------------------------------------------
// Create fields
// ---------------------------------------------------------------------------

const createFields: INodeProperties[] = [
	{
		displayName: 'Account Number',
		name: 'account_number',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'PL61109010140000071219812874',
		displayOptions: { show: { operation: ['create'] } },
		description: 'IBAN / account number',
	},
	{
		displayName: 'Bank Name',
		name: 'bank_name',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'Santander Bank Polska',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Name of the bank',
	},
	{
		displayName: 'SWIFT',
		name: 'swift',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'] } },
		description: 'SWIFT / BIC code (optional)',
	},
	{
		displayName: 'Currency',
		name: 'currency',
		type: 'string',
		default: '',
		placeholder: 'PLN',
		displayOptions: { show: { operation: ['create'] } },
		description: 'ISO 4217 currency code (optional)',
	},
	{
		displayName: 'Custom Name',
		name: 'custom_name',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Friendly label for this account (optional)',
	},
	{
		displayName: 'Set as Default',
		name: 'default',
		type: 'boolean',
		default: false,
		displayOptions: { show: { operation: ['create'] } },
		description: 'Whether to mark this account as the default one',
	},
];

// ---------------------------------------------------------------------------
// Find fields
// ---------------------------------------------------------------------------

const findFields: INodeProperties[] = [
	{
		displayName: 'Search By',
		name: 'searchBy',
		type: 'options',
		required: true,
		options: [
			{ name: 'All (List)', value: 'all' },
			{ name: 'Bank Name', value: 'bank_name' },
			{ name: 'Currency', value: 'currency' },
		],
		default: 'all',
		displayOptions: { show: { operation: ['find'] } },
		description: 'Criterion to filter bank accounts by',
	},
	{
		displayName: 'Query',
		name: 'query',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['find'], searchBy: ['bank_name', 'currency'] } },
		description: 'Value to search for — partial match on Bank Name, exact ISO 4217 code for Currency (e.g. "PLN", "EUR")',
	},
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		displayOptions: { show: { operation: ['find'] } },
		description: 'Whether to return all results or only up to a given limit',
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		default: 50,
		typeOptions: { minValue: 1 },
		displayOptions: { show: { operation: ['find'], returnAll: [false] } },
		description: 'Max number of results to return',
	},
	{
		displayName: 'Order',
		name: 'order',
		type: 'string',
		default: '',
		placeholder: 'bank_name asc',
		displayOptions: { show: { operation: ['find'] } },
		description: 'Sort order, e.g. "bank_name asc"',
	},
];

// ---------------------------------------------------------------------------
// Update fields — derived from create fields (all optional)
// ---------------------------------------------------------------------------

const updateFields: INodeProperties[] = createFields.map((field) =>
	toUpdateField(field, { operation: ['update'] }),
);

// ---------------------------------------------------------------------------
// Export combined description — every property scoped to resource: ['bankAccount']
// ---------------------------------------------------------------------------

function scopeToBankAccountResource(props: INodeProperties[]): INodeProperties[] {
	return props.map((prop) => {
		const existing = prop.displayOptions?.show ?? {};
		return {
			...prop,
			displayOptions: { ...prop.displayOptions, show: { ...existing, resource: ['bankAccount'] } },
		} as INodeProperties;
	});
}

export const bankAccountDescription: INodeProperties[] = scopeToBankAccountResource([
	operationProperty,
	bankAccountIdField,
	...createFields,
	...findFields,
	...updateFields,
]);
