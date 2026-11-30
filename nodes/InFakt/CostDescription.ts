import type { INodeProperties, INodePropertyOptions } from 'n8n-workflow';

// Shared with costFilters.ts, which refuses any other value set by an expression.
export const ACCOUNTING_STATUS_OPTIONS: INodePropertyOptions[] = [
	{ name: 'Accounted', value: 'cost_accounted' },
	{ name: 'Accounted Automatically', value: 'autox_accounted' },
	{ name: 'Not Accounted', value: 'cost_not_accounted' },
	{ name: 'Not Applicable', value: 'cost_accounting_not_applicable' },
	{ name: 'Rejected', value: 'cost_rejected' },
	{ name: 'To Clarify', value: 'to_clarify' },
];

export const PAYMENT_STATUS_OPTIONS: INodePropertyOptions[] = [
	{ name: 'In Progress', value: 'in_progress' },
	{ name: 'Not Applicable', value: 'payment_not_applicable' },
	{ name: 'Paid', value: 'paid' },
	{ name: 'Partially Paid', value: 'partial_payment' },
	{ name: 'Unpaid', value: 'unpaid' },
];

const showCost = { resource: ['cost'] };

const operation: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: showCost },
	options: [
		{
			name: 'Upload',
			value: 'upload',
			description: 'Upload a scanned cost document (creates a cost from the file)',
			action: 'Upload a cost document',
		},
		{
			name: 'Get',
			value: 'get',
			description: 'Retrieve a single cost document by its UUID',
			action: 'Get a cost',
		},
		{
			name: 'Get Many',
			value: 'list',
			description: 'List cost documents uploaded to the account, with optional sorting and pagination',
			action: 'Get many costs',
		},
		{
			name: 'Download File',
			value: 'downloadFile',
			description: 'Download the files attached to a cost as binary data',
			action: 'Download the files of a cost',
		},
	],
	default: 'list',
};

const binaryPropertyName: INodeProperties = {
	displayName: 'Input Binary Field',
	name: 'binaryPropertyName',
	type: 'string',
	default: 'data',
	required: true,
	description: 'Name of the binary property on the incoming item that holds the scanned document file',
	displayOptions: { show: { ...showCost, operation: ['upload'] } },
};

const fileName: INodeProperties = {
	displayName: 'File Name',
	name: 'fileName',
	type: 'string',
	default: '',
	placeholder: 'scan.pdf',
	description: 'Optional file name override. Defaults to the binary property file name.',
	displayOptions: { show: { ...showCost, operation: ['upload'] } },
};

const costUuid: INodeProperties = {
	displayName: 'Cost UUID',
	name: 'costUuid',
	type: 'string',
	default: '',
	required: true,
	placeholder: '00000000-0000-4000-8000-000000000001',
	description: 'UUID of the cost document (returned by Upload or Get Many)',
	displayOptions: { show: { ...showCost, operation: ['get', 'downloadFile'] } },
};

const returnAll: INodeProperties = {
	displayName: 'Return All',
	name: 'returnAll',
	type: 'boolean',
	default: false,
	description: 'Whether to return all results or only up to a given limit',
	displayOptions: { show: { ...showCost, operation: ['list'] } },
};

const limit: INodeProperties = {
	displayName: 'Limit',
	name: 'limit',
	type: 'number',
	typeOptions: { minValue: 1 },
	default: 50,
	description: 'Max number of results to return',
	displayOptions: { show: { ...showCost, operation: ['list'], returnAll: [false] } },
};

const order: INodeProperties = {
	displayName: 'Order',
	name: 'order',
	type: 'string',
	default: '',
	placeholder: 'issue_date desc',
	description: 'Optional sort order passed to the API (e.g. "issue_date desc")',
	displayOptions: { show: { ...showCost, operation: ['list'] } },
};

const dateFilter = (displayName: string, name: string, description: string): INodeProperties => ({
	displayName,
	name,
	type: 'dateTime',
	default: '',
	description,
});

const amountFilter = (displayName: string, name: string, description: string): INodeProperties => ({
	displayName,
	name,
	type: 'number',
	default: 0,
	typeOptions: { minValue: 0 },
	description: `${description}, in groszy (12300 = 123.00 PLN)`,
});

// The documented q[...] filters of GET /documents/costs.json. inFakt ignores a filter it does not
// understand and answers with the whole list, so the executor checks dates before sending them.
// Kind, document type and source are left out: inFakt documents the filters, but not their values.
const filters: INodeProperties = {
	displayName: 'Filters',
	name: 'filters',
	type: 'collection',
	placeholder: 'Add Filter',
	default: {},
	displayOptions: { show: { ...showCost, operation: ['list'] } },
	options: [
		{
			displayName: 'Accounting Status',
			name: 'accountingStatus',
			type: 'multiOptions',
			options: ACCOUNTING_STATUS_OPTIONS,
			default: [],
			description: 'Costs with any of these accounting statuses. Combined with Payment Status, a cost must match both.',
		},
		dateFilter('Accounted From', 'accountedFrom', 'Accounted on or after this date. Scans that are not costs yet are left out.'),
		dateFilter('Accounted To', 'accountedTo', 'Accounted on or before this date. Scans that are not costs yet are left out.'),
		{
			displayName: 'Category',
			name: 'categories',
			type: 'string',
			default: '',
			placeholder: 'Paliwo',
			description: 'Costs in this category, by exact name. One only: inFakt fails with a server error on more than one.',
		},
		{
			displayName: 'Category Contains',
			name: 'categoryContains',
			type: 'string',
			default: '',
			description: 'Part of the category name',
		},
		dateFilter('Created From', 'createdFrom', 'Added to inFakt on or after this date'),
		dateFilter('Created To', 'createdTo', 'Added to inFakt on or before this date'),
		{
			displayName: 'Currencies',
			name: 'currencies',
			type: 'string',
			default: '',
			placeholder: 'EUR, USD',
			description: 'Costs in any of these currencies, as ISO codes separated by commas',
		},
		{
			displayName: 'Description Contains',
			name: 'description',
			type: 'string',
			default: '',
			description: 'Part of the description, case-insensitive',
		},
		dateFilter('Due Date From', 'dueDateFrom', 'Payment due on or after this date'),
		dateFilter('Due Date To', 'dueDateTo', 'Payment due on or before this date'),
		amountFilter('Gross Amount Max', 'grossMax', 'Gross amount at most'),
		amountFilter('Gross Amount Min', 'grossMin', 'Gross amount at least'),
		dateFilter('Issue Date From', 'issueDateFrom', 'Issued on or after this date'),
		dateFilter('Issue Date To', 'issueDateTo', 'Issued on or before this date'),
		amountFilter('Net Amount Max', 'netMax', 'Net amount at most'),
		amountFilter('Net Amount Min', 'netMin', 'Net amount at least'),
		{
			displayName: 'Number Contains',
			name: 'number',
			type: 'string',
			default: '',
			description: 'Part of the document number, case-insensitive',
		},
		{
			displayName: 'Payment Status',
			name: 'paymentStatus',
			type: 'multiOptions',
			options: PAYMENT_STATUS_OPTIONS,
			default: [],
			description: 'Costs with any of these payment statuses. Combined with Accounting Status, a cost must match both.',
		},
		dateFilter('Received Date From', 'receivedDateFrom', 'Received on or after this date'),
		dateFilter('Received Date To', 'receivedDateTo', 'Received on or before this date'),
		{
			displayName: 'Search',
			name: 'search',
			type: 'string',
			default: '',
			description: 'Searches the seller name, seller tax code, number and description at once',
		},
		{
			displayName: 'Seller Name Contains',
			name: 'sellerName',
			type: 'string',
			default: '',
			description: 'Part of the seller name, case-insensitive',
		},
		{
			displayName: 'Seller Tax Code Contains',
			name: 'sellerTaxCode',
			type: 'string',
			default: '',
			description: 'Part of the seller tax code (NIP), case-insensitive',
		},
		{
			displayName: 'With Attachments',
			name: 'withAttachments',
			type: 'options',
			// No is left out: inFakt ignores q[with_attachments_eq]=false and returns every cost.
			options: [{ name: 'Yes', value: 'true' }],
			default: 'true',
			description: 'Only costs that have files attached. inFakt cannot list the costs without files.',
		},
		{
			displayName: 'With Notes',
			name: 'withNotes',
			type: 'options',
			options: [
				{ name: 'Yes', value: 'true' },
				{ name: 'No', value: 'false' },
			],
			default: 'true',
			description: 'Whether the cost has notes',
		},
	],
};

export const costDescription: INodeProperties[] = [
	operation,
	binaryPropertyName,
	fileName,
	costUuid,
	returnAll,
	limit,
	order,
	filters,
];
