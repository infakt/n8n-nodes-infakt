import type { INodeProperties } from 'n8n-workflow';
import { allowCorrectionField, FLAT_RATE_TAX_SYMBOL_FIELD, TAX_SYMBOL_OPTIONS } from './InvoiceDescription';
import { toUpdateField } from './updateFields';

// Allowed values come from GET /api/v3/transaction_kinds.json on the sandbox.
// Hardcoded here to drive the UI dropdown. If inFakt extends the list, mirror it here.
const TRANSACTION_KIND_SYMBOL_OPTIONS = [
	{ name: 'Free Transfer of Goods', value: 'free_transfer_of_goods' },
	{ name: 'Non-Accounting Sales', value: 'nonaccounting_sales' },
	{ name: 'Inventory for VAT', value: 'inventory_for_vat' },
	{ name: 'Refund of Cash Register Tax Relief', value: 'refund_cash_register_tax_relief' },
	{ name: 'Car Purchase From EU', value: 'car_purchase_from_eu' },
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
		{ name: 'Create', value: 'create', action: 'Create an internal invoice', description: 'Create a new internal invoice (async - returns a reference, or the finished invoice with Wait For Completion)' },
		{ name: 'Delete', value: 'delete', action: 'Delete an internal invoice', description: 'Delete an existing internal invoice' },
		{ name: 'Get', value: 'get', action: 'Get an internal invoice', description: 'Get a single internal invoice by UUID' },
		{ name: 'Get Async Status', value: 'getAsyncStatus', action: 'Get async create status', description: 'Check the status of an async internal invoice creation task' },
		{ name: 'Get Many', value: 'find', action: 'Get many internal invoices', description: 'List or search internal invoices by criteria' },
		{ name: 'Get Next Number', value: 'getNextNumber', action: 'Get next internal invoice number', description: 'Retrieve the next available internal invoice number (FW series)' },
		{ name: 'Mark Accounted', value: 'markAccounted', action: 'Mark internal invoice as accounted', description: 'Include the internal invoice in the accounting draft' },
		{ name: 'Update', value: 'update', action: 'Update an internal invoice', description: 'Update an existing internal invoice' },
	],
	default: 'create',
};

// ---------------------------------------------------------------------------
// Shared fields
// ---------------------------------------------------------------------------

const UUID_OPERATIONS = ['get', 'update', 'delete', 'markAccounted'];

const internalInvoiceUuidField: INodeProperties = {
	displayName: 'Internal Invoice UUID',
	name: 'internalInvoiceUuid',
	type: 'string',
	required: true,
	default: '',
	placeholder: '00000000-0000-4000-8000-000000000001',
	displayOptions: { show: { operation: UUID_OPERATIONS } },
	description: 'UUID of the internal invoice in inFakt',
};

const asyncReferenceField: INodeProperties = {
	displayName: 'Async Reference',
	name: 'asyncReference',
	type: 'string',
	required: true,
	default: '',
	placeholder: '00000000-0000-4000-8000-000000000002',
	displayOptions: { show: { operation: ['getAsyncStatus'] } },
	description: 'The invoice_task_reference_number returned by the Create operation',
};

// ---------------------------------------------------------------------------
// Create fields
// ---------------------------------------------------------------------------

const createFields: INodeProperties[] = [
	{
		displayName: 'Transaction Kind',
		name: 'transaction_kind_symbol',
		type: 'options',
		required: true,
		options: TRANSACTION_KIND_SYMBOL_OPTIONS,
		default: 'free_transfer_of_goods',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Transaction kind for the internal invoice. Allowed values are returned by GET /transaction_kinds endpoint.',
	},
	{
		displayName: 'Invoice Date',
		name: 'invoice_date',
		type: 'dateTime',
		default: '',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Issue date of the internal invoice (YYYY-MM-DD). If empty, API uses today.',
	},
	{
		displayName: 'Services (Line Items)',
		name: 'services',
		type: 'fixedCollection',
		typeOptions: { multipleValues: true },
		default: { item: [] },
		placeholder: 'Add line item',
		required: true,
		displayOptions: { show: { operation: ['create'] } },
		description: 'One line per VAT rate. A line carries the rate and the value of the whole line - inFakt stores nothing else, so there is no name, quantity or unit price. Amounts in groszy (1 PLN = 100 groszy).',
		options: [
			{
				name: 'item',
				displayName: 'Item',
				values: [
					FLAT_RATE_TAX_SYMBOL_FIELD,
					{ displayName: 'Gross Price (Groszy)', name: 'gross_price', type: 'number', default: 0, description: 'Gross value of the whole line in groszy. Give this or Net Price - inFakt computes the rest from the rate.' },
					{ displayName: 'Net Price (Groszy)', name: 'net_price', type: 'number', default: 0, description: 'Net value of the whole line in groszy. Give this or Gross Price - inFakt computes the rest from the rate.' },
					{ displayName: 'Tax Symbol', name: 'tax_symbol', type: 'options', options: TAX_SYMBOL_OPTIONS, default: '23', description: 'VAT rate symbol' },
				],
			},
		],
	},
	{
		displayName: 'Services JSON (AI/Automation)',
		name: 'servicesJson',
		type: 'string',
		typeOptions: { rows: 4 },
		default: '',
		displayOptions: { show: { operation: ['create'] } },
		description: 'JSON array of line items for automation or AI agents. When provided, overrides the Services table above. Example: [{"tax_symbol":"23","net_price":10000},{"tax_symbol":"8","gross_price":5400}]',
	},
	{ displayName: 'Notes', name: 'notes', type: 'string', default: '', displayOptions: { show: { operation: ['create'] } }, description: 'Free-form notes printed on the internal invoice' },
	{ displayName: 'Check Duplicate Number', name: 'check_duplicate_number', type: 'boolean', default: false, displayOptions: { show: { operation: ['create'] } }, description: 'Whether to ask inFakt for a duplicate check. Has no effect here: this node does not set the document number, inFakt assigns the next free one, so there is nothing to check.' },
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
			{ name: 'Invoice Date From', value: 'invoice_date_from' },
			{ name: 'Invoice Date To', value: 'invoice_date_to' },
			{ name: 'Number', value: 'number' },
			{ name: 'Status', value: 'status' },
		],
		default: 'all',
		displayOptions: { show: { operation: ['find'] } },
		description: 'Criterion to filter internal invoices by',
	},
	{
		displayName: 'Query',
		name: 'query',
		type: 'string',
		default: '',
		displayOptions: {
			show: {
				operation: ['find'],
				searchBy: ['number', 'status', 'invoice_date_from', 'invoice_date_to'],
			},
		},
		description: 'Value to search for (e.g. invoice number "FW/1/09/2026", status "draft", or date "2026-01-01"). There is no search by transaction kind - inFakt ignores that filter, so list the invoices and filter on transaction_kind_symbol in the workflow.',
	},
	{ displayName: 'Return All', name: 'returnAll', type: 'boolean', default: false, displayOptions: { show: { operation: ['find'] } }, description: 'Whether to return all results or only up to a given limit' },
	{ displayName: 'Limit', name: 'limit', type: 'number', default: 50, typeOptions: { minValue: 1, maxValue: 100 }, displayOptions: { show: { operation: ['find'], returnAll: [false] } }, description: 'Max number of results to return' },
	{ displayName: 'Order', name: 'order', type: 'string', default: 'invoice_date desc', displayOptions: { show: { operation: ['find'] } }, description: 'Sort order, e.g. "invoice_date desc" or "number asc"' },
];

// ---------------------------------------------------------------------------
// Update fields — derived from create fields (all optional)
// ---------------------------------------------------------------------------

const updateFields: INodeProperties[] = createFields
	// The duplicate check is a Create setting; on Update it would read as a switch to keep. Update
	// does not send lines, so neither line input is offered there - a Services JSON on Update was
	// accepted and then dropped without a word.
	.filter((field) => !['services', 'servicesJson', 'check_duplicate_number'].includes(field.name))
	.map((field) => toUpdateField(field, { operation: ['update'] }));

// ---------------------------------------------------------------------------
// Get Next Number fields
// ---------------------------------------------------------------------------

const nextNumberFields: INodeProperties[] = [
	{
		displayName: 'Date',
		name: 'nextNumberDate',
		type: 'dateTime',
		default: '',
		displayOptions: { show: { operation: ['getNextNumber'] } },
		description: 'Reference date (YYYY-MM-DD). Defaults to today.',
	},
];

// ---------------------------------------------------------------------------
// Export combined description — every property scoped to resource: ['internalInvoice']
// ---------------------------------------------------------------------------

function scopeToInternalInvoiceResource(props: INodeProperties[]): INodeProperties[] {
	return props.map((prop) => {
		const existing = prop.displayOptions?.show ?? {};
		return {
			...prop,
			displayOptions: {
				...prop.displayOptions,
				show: { ...existing, resource: ['internalInvoice'] },
			},
		} as INodeProperties;
	});
}

// Kept out of createFields so the derived update fields do not inherit it.
const waitForCompletionField: INodeProperties = {
	displayName: 'Wait For Completion',
	name: 'waitForCompletion',
	type: 'boolean',
	default: false,
	displayOptions: { show: { operation: ['create'] } },
	description: 'Whether to wait, for up to 60 seconds, until inFakt creates the internal invoice and return it. A refusal then stops the node. When off (default), returns the async reference immediately. If inFakt has not finished by then, the item has completed: false and the task reference - check it later with Get Async Status instead of running this again.',
};

export const internalInvoiceDescription: INodeProperties[] = scopeToInternalInvoiceResource([
	operationProperty,
	internalInvoiceUuidField,
	asyncReferenceField,
	...createFields,
	waitForCompletionField,
	...findFields,
	...updateFields,
	allowCorrectionField({ operation: ['update', 'delete', 'markAccounted'] }),
	...nextNumberFields,
]);
