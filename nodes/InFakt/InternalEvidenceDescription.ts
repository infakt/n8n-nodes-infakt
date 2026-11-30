import type { INodeProperties } from 'n8n-workflow';
import { allowCorrectionField, DOCUMENT_TYPE_OPTIONS, FLAT_RATE_TAX_SYMBOL_FIELD, LOCALE_OPTIONS } from './InvoiceDescription';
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
		{ name: 'Create', value: 'create', action: 'Create an internal evidence', description: 'Create a new internal evidence (async - returns a reference, or the finished evidence with Wait For Completion)' },
		{ name: 'Delete', value: 'delete', action: 'Delete an internal evidence', description: 'Delete an existing internal evidence' },
		{ name: 'Get', value: 'get', action: 'Get an internal evidence', description: 'Get a single internal evidence by UUID' },
		{ name: 'Get Async Status', value: 'getAsyncStatus', action: 'Get async create status', description: 'Check the status of an async internal evidence creation task' },
		{ name: 'Get Many', value: 'find', action: 'Get many internal evidences', description: 'List or search internal evidences by criteria' },
		{ name: 'Get Next Number', value: 'getNextNumber', action: 'Get next internal evidence number', description: 'Retrieve the next available internal evidence number (DW series)' },
		{ name: 'Get PDF', value: 'getPdf', action: 'Get internal evidence PDF', description: 'Download internal evidence PDF' },
		{ name: 'Update', value: 'update', action: 'Update an internal evidence', description: 'Update an existing internal evidence' },
	],
	default: 'create',
};

// ---------------------------------------------------------------------------
// Shared fields
// ---------------------------------------------------------------------------

const UUID_OPERATIONS = ['get', 'update', 'delete', 'getPdf'];

const internalEvidenceUuidField: INodeProperties = {
	displayName: 'Internal Evidence UUID',
	name: 'internalEvidenceUuid',
	type: 'string',
	required: true,
	default: '',
	placeholder: '00000000-0000-4000-8000-000000000001',
	displayOptions: { show: { operation: UUID_OPERATIONS } },
	description: 'UUID of the internal evidence in inFakt',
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
		displayName: 'Classification Symbol',
		name: 'classification_symbol',
		type: 'string',
		required: true,
		default: 'sold',
		placeholder: 'sold',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Category of the internal evidence. "sold" (a sale) is the one value inFakt is known to accept - no dictionary of categories is published, and inFakt refuses any other spelling, asking for an evidence category.',
	},
	{
		displayName: 'Service Name (Description)',
		name: 'service_name',
		type: 'string',
		required: true,
		default: '',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Description of the evidence (e.g. "Cash sales for May 2026")',
	},
	{
		displayName: 'Invoice Date',
		name: 'invoice_date',
		type: 'dateTime',
		default: '',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Issue date of the internal evidence (YYYY-MM-DD). If empty, API uses today.',
	},
	{
		displayName: 'Quantity',
		name: 'quantity',
		type: 'number',
		default: 1,
		displayOptions: { show: { operation: ['create'] } },
		description: 'Number of units',
	},
	{
		displayName: 'Unit Price (Groszy)',
		name: 'unit_price',
		type: 'number',
		default: 0,
		displayOptions: { show: { operation: ['create'] } },
		description: 'Price per unit in groszy (1 PLN = 100 groszy). Give this or Total Price; on Create the other is computed from Quantity, because inFakt stores both as given and derives neither.',
	},
	{
		displayName: 'Total Price (Groszy)',
		name: 'total_price',
		type: 'number',
		default: 0,
		displayOptions: { show: { operation: ['create'] } },
		description: 'Amount of the evidence in groszy. Give this or Unit Price. On Update, send both when changing the amount - inFakt does not recompute one from the other.',
	},
	{
		...FLAT_RATE_TAX_SYMBOL_FIELD,
		displayOptions: { show: { operation: ['create'] } },
		description: 'Flat-rate income tax of the evidence, for accounts on the flat rate - a symbol from Dictionary > Flat Rates. Leave empty otherwise.',
	},
	{ displayName: 'Notes', name: 'notes', type: 'string', default: '', displayOptions: { show: { operation: ['create'] } }, description: 'Free-form notes on the internal evidence' },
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
			{ name: 'Classification Symbol', value: 'classification_symbol' },
			{ name: 'Invoice Date From', value: 'invoice_date_from' },
			{ name: 'Invoice Date To', value: 'invoice_date_to' },
			{ name: 'Number', value: 'number' },
		],
		default: 'all',
		displayOptions: { show: { operation: ['find'] } },
		description: 'Criterion to filter internal evidences by',
	},
	{
		displayName: 'Query',
		name: 'query',
		type: 'string',
		default: '',
		displayOptions: {
			show: {
				operation: ['find'],
				searchBy: ['number', 'classification_symbol', 'invoice_date_from', 'invoice_date_to'],
			},
		},
		description: 'Value to search for (e.g. document number "DW/1/09/2026", classification symbol "sold", or date "2026-01-01")',
	},
	{ displayName: 'Return All', name: 'returnAll', type: 'boolean', default: false, displayOptions: { show: { operation: ['find'] } }, description: 'Whether to return all results or only up to a given limit' },
	{ displayName: 'Limit', name: 'limit', type: 'number', default: 50, typeOptions: { minValue: 1, maxValue: 100 }, displayOptions: { show: { operation: ['find'], returnAll: [false] } }, description: 'Max number of results to return' },
	{ displayName: 'Order', name: 'order', type: 'string', default: 'invoice_date desc', displayOptions: { show: { operation: ['find'] } }, description: 'Sort order, e.g. "invoice_date desc" or "number asc"' },
];

// ---------------------------------------------------------------------------
// Update fields — derived from create fields (all optional)
// ---------------------------------------------------------------------------

// The duplicate check is a Create setting; on Update it would read as a switch to keep.
const updateFields: INodeProperties[] = createFields
	.filter((field) => field.name !== 'check_duplicate_number')
	.map((field) => toUpdateField(field, { operation: ['update'] }));

// ---------------------------------------------------------------------------
// PDF fields
// ---------------------------------------------------------------------------

const pdfFields: INodeProperties[] = [
	{ displayName: 'Document Type', name: 'documentType', type: 'options', options: DOCUMENT_TYPE_OPTIONS, default: 'original', displayOptions: { show: { operation: ['getPdf'] } }, description: 'Which print variant to render' },
	{ displayName: 'Locale', name: 'locale', type: 'options', options: LOCALE_OPTIONS, default: 'pl', displayOptions: { show: { operation: ['getPdf'] } }, description: 'PDF language' },
];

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
// Export combined description — every property scoped to resource: ['internalEvidence']
// ---------------------------------------------------------------------------

function scopeToInternalEvidenceResource(props: INodeProperties[]): INodeProperties[] {
	return props.map((prop) => {
		const existing = prop.displayOptions?.show ?? {};
		return {
			...prop,
			displayOptions: {
				...prop.displayOptions,
				show: { ...existing, resource: ['internalEvidence'] },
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
	description: 'Whether to wait, for up to 60 seconds, until inFakt creates the internal evidence and return it. A refusal (e.g. an unknown classification symbol) then stops the node. When off (default), returns the async reference immediately. If inFakt has not finished by then, the item has completed: false and the task reference - check it later with Get Async Status instead of running this again.',
};

export const internalEvidenceDescription: INodeProperties[] = scopeToInternalEvidenceResource([
	operationProperty,
	internalEvidenceUuidField,
	asyncReferenceField,
	...createFields,
	waitForCompletionField,
	...findFields,
	...updateFields,
	...pdfFields,
	allowCorrectionField({ operation: ['update', 'delete', 'getPdf'] }),
	...nextNumberFields,
]);
