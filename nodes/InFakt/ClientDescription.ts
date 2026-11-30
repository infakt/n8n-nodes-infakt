import type { INodeProperties } from 'n8n-workflow';
import { PAYMENT_METHOD_OPTIONS } from './InvoiceDescription';
import { toUpdateField } from './updateFields';

const BUSINESS_ACTIVITY_OPTIONS = [
	{ name: 'Private Person', value: 'private_person' },
	{ name: 'Self-Employed', value: 'self_employed' },
	{ name: 'Other Business', value: 'other_business' },
];

// ---------------------------------------------------------------------------
// Operation selector
// ---------------------------------------------------------------------------

const operationProperty: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	options: [
		{
			name: 'Create',
			value: 'create',
			action: 'Create a client',
			description: 'Create a new client',
		},
		{
			name: 'Delete',
			value: 'delete',
			action: 'Delete a client',
			description: 'Delete an existing client',
		},
		{
			name: 'Get',
			value: 'get',
			action: 'Get a client',
			description: 'Get details of a single client',
		},
		{
			name: 'Get Many',
			value: 'find',
			action: 'Get many clients',
			description: 'Search for clients by criteria',
		},
		{
			name: 'Update',
			value: 'update',
			action: 'Update a client',
			description: 'Update an existing client',
		},
	],
	default: 'create',
};

// ---------------------------------------------------------------------------
// Shared: Client ID field
// ---------------------------------------------------------------------------

function clientIdField(operations: string[]): INodeProperties {
	return {
		displayName: 'Client ID',
		name: 'clientId',
		type: 'number',
		required: true,
		default: 0,
		displayOptions: { show: { operation: operations } },
		description: 'Numeric ID of the client in inFakt (returned by Create or Get Many)',
	};
}

// ---------------------------------------------------------------------------
// Create-specific fields
// ---------------------------------------------------------------------------

const createFields: INodeProperties[] = [
	{
		displayName: 'Business Activity Kind',
		name: 'business_activity_kind',
		type: 'options',
		required: true,
		options: BUSINESS_ACTIVITY_OPTIONS,
		default: 'self_employed',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Type of business entity: private_person requires first/last name; self_employed requires first/last name + company name; other_business requires company name. Every kind except private_person also requires a NIP.',
	},
	{
		displayName: 'First Name',
		name: 'first_name',
		type: 'string',
		required: true,
		default: '',
		displayOptions: {
			show: { operation: ['create'], business_activity_kind: ['private_person', 'self_employed'] },
		},
		description: 'First name of the client',
	},
	{
		displayName: 'Last Name',
		name: 'last_name',
		type: 'string',
		required: true,
		default: '',
		displayOptions: {
			show: { operation: ['create'], business_activity_kind: ['private_person', 'self_employed'] },
		},
		description: 'Last name of the client',
	},
	{
		displayName: 'Company Name',
		name: 'company_name',
		type: 'string',
		required: true,
		default: '',
		displayOptions: {
			show: { operation: ['create'], business_activity_kind: ['other_business', 'self_employed'] },
		},
		description: 'Company / trade name of the client',
	},
	{
		displayName: 'NIP',
		name: 'nip',
		type: 'string',
		default: '',
		placeholder: '1234567890',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Tax identification number - required for self_employed and other_business, optional for private_person. A Polish NIP (10 digits) is checksum-validated.',
	},
	{
		displayName: 'Email',
		name: 'email',
		type: 'string',
		default: '',
		placeholder: 'name@email.com',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Client email address',
	},
	{
		displayName: 'Phone Number',
		name: 'phone_number',
		type: 'string',
		default: '',
		placeholder: '+48123456789',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Client phone number (any format accepted)',
	},
	{
		displayName: 'Street',
		name: 'street',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Street name',
	},
	{
		displayName: 'Street Number',
		name: 'street_number',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Street / building number',
	},
	{
		displayName: 'Flat Number',
		name: 'flat_number',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Flat / apartment number',
	},
	{
		displayName: 'City',
		name: 'city',
		type: 'string',
		required: true,
		default: '',
		displayOptions: { show: { operation: ['create'] } },
		description: 'City name',
	},
	{
		displayName: 'Postal Code',
		name: 'postal_code',
		type: 'string',
		default: '',
		placeholder: '00-001',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Postal code - a Polish one must use the XX-XXX format',
	},
	{
		displayName: 'Country',
		name: 'country',
		type: 'string',
		required: true,
		default: 'PL',
		displayOptions: { show: { operation: ['create'] } },
		description: '2-letter country code (e.g. PL, DE)',
	},
	{
		displayName: 'Website',
		name: 'web_site',
		type: 'string',
		default: '',
		placeholder: 'https://example.com',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Client website address',
	},
	{
		displayName: 'Note',
		name: 'note',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Internal note about the client, visible only in inFakt',
	},
	{
		displayName: 'Default Payment Method',
		name: 'payment_method',
		type: 'options',
		options: [{ name: 'Not Set', value: '' }, ...PAYMENT_METHOD_OPTIONS],
		default: '',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Payment method inFakt suggests on new invoices for this client',
	},
	{
		displayName: 'Default Days To Payment',
		name: 'days_to_payment',
		type: 'string',
		default: '',
		placeholder: '14',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Payment term in days inFakt suggests on new invoices for this client',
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
			{ name: 'NIP', value: 'nip' },
			{ name: 'Email', value: 'email' },
			{ name: 'Company Name', value: 'company_name' },
		],
		default: 'nip',
		displayOptions: { show: { operation: ['find'] } },
		description: 'Criterion to search clients by',
	},
	{
		displayName: 'Query',
		name: 'query',
		type: 'string',
		required: true,
		default: '',
		displayOptions: { show: { operation: ['find'] } },
		description: 'Value to search for - exact match for NIP and Email, partial match for Company Name',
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
		typeOptions: { minValue: 1, maxValue: 100 },
		displayOptions: { show: { operation: ['find'], returnAll: [false] } },
		description: 'Max number of results to return',
	},
];

// ---------------------------------------------------------------------------
// Update fields – derived from create fields (all optional)
// ---------------------------------------------------------------------------

const updateFields: INodeProperties[] = createFields.map((field) =>
	toUpdateField(field, { operation: ['update'] }),
);

// ---------------------------------------------------------------------------
// Export combined description — every property scoped to resource: ['client']
// ---------------------------------------------------------------------------

function scopeToClientResource(props: INodeProperties[]): INodeProperties[] {
	return props.map((prop) => {
		const existing = prop.displayOptions?.show ?? {};
		return {
			...prop,
			displayOptions: {
				...prop.displayOptions,
				show: { ...existing, resource: ['client'] },
			},
		} as INodeProperties;
	});
}

export const clientDescription: INodeProperties[] = scopeToClientResource([
	operationProperty,
	clientIdField(['get', 'update', 'delete']),
	...createFields,
	...findFields,
	...updateFields,
]);
