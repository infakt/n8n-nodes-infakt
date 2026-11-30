import type { INodeProperties } from 'n8n-workflow';

const showKsef = { resource: ['ksef'] };
const IMPORT_OPS = ['importIncomes', 'importCosts'];

const operation: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: showKsef },
	options: [
		{ name: 'Check Integration', value: 'checkIntegration', description: 'Check whether the account is integrated with KSeF', action: 'Check integration' },
		{ name: 'Get Document Status', value: 'getDocumentStatus', description: 'Check the KSeF transmission status of an invoice sent from inFakt', action: 'Get document status' },
		{ name: 'Import by KSeF Number', value: 'importByNumber', description: 'Fetch one invoice from KSeF by its KSeF number, as XML, HTML or PDF', action: 'Import by number' },
		{ name: 'Import Costs', value: 'importCosts', description: 'List the invoices KSeF holds with the account as the buyer', action: 'Import costs' },
		{ name: 'Import Incomes', value: 'importIncomes', description: 'List the invoices KSeF holds with the account as the seller', action: 'Import incomes' },
		{ name: 'Send Batch', value: 'sendBatch', description: 'Send several inFakt invoices to KSeF in one request', action: 'Send batch' },
	],
	default: 'checkIntegration',
};

const ksefNumber: INodeProperties = {
	displayName: 'KSeF Number',
	name: 'ksefNumber',
	type: 'string',
	default: '',
	required: true,
	placeholder: '0001110009-20231004-47A70D8BD670-57',
	description: 'The number KSeF assigned to the invoice. The invoice does not have to exist in inFakt.',
	displayOptions: { show: { ...showKsef, operation: ['importByNumber'] } },
};

const fileFormat: INodeProperties = {
	displayName: 'File Format',
	name: 'fileFormat',
	type: 'options',
	options: [
		{ name: 'XML', value: 'xml' },
		{ name: 'PDF', value: 'pdf' },
		{ name: 'HTML', value: 'html' },
	],
	default: 'xml',
	description: 'Format to retrieve. PDF is returned as binary data, XML and HTML as text.',
	displayOptions: { show: { ...showKsef, operation: ['importByNumber'] } },
};

const documentUuid: INodeProperties = {
	displayName: 'Document UUID',
	name: 'documentUuid',
	type: 'string',
	default: '',
	required: true,
	placeholder: 'f431d987-1c2a-4b3e-8d9f-0a1b2c3d4e5f',
	description: 'UUID of the inFakt invoice whose transmission to check - the uuid field of Get or Get Many',
	displayOptions: { show: { ...showKsef, operation: ['getDocumentStatus'] } },
};

const uuids: INodeProperties = {
	displayName: 'Document UUIDs',
	name: 'uuids',
	type: 'string',
	default: '',
	required: true,
	placeholder: 'uuid-1, uuid-2',
	description: 'Comma-separated UUIDs of the inFakt invoices to send - VAT, corrective, advance, final or margin',
	displayOptions: { show: { ...showKsef, operation: ['sendBatch'] } },
};

// inFakt refuses an import listing without a date range and a sort order, although its reference
// marks all three optional - so all three are required here, rather than failing at run time.
const dateFrom: INodeProperties = {
	displayName: 'Invoice Date From',
	name: 'dateFrom',
	type: 'dateTime',
	default: '',
	required: true,
	description: 'Start of the issue date range (YYYY-MM-DD, inclusive)',
	displayOptions: { show: { ...showKsef, operation: IMPORT_OPS } },
};

const dateTo: INodeProperties = {
	displayName: 'Invoice Date To',
	name: 'dateTo',
	type: 'dateTime',
	default: '',
	required: true,
	description: 'End of the issue date range (YYYY-MM-DD, inclusive)',
	displayOptions: { show: { ...showKsef, operation: IMPORT_OPS } },
};

const order: INodeProperties = {
	displayName: 'Order',
	name: 'order',
	type: 'options',
	options: [
		{ name: 'Oldest First', value: 'Asc' },
		{ name: 'Newest First', value: 'Desc' },
	],
	default: 'Desc',
	description: 'Sort order of the listing',
	displayOptions: { show: { ...showKsef, operation: IMPORT_OPS } },
};

const returnAll: INodeProperties = {
	displayName: 'Return All',
	name: 'returnAll',
	type: 'boolean',
	default: false,
	description: 'Whether to return all results or only up to a given limit',
	displayOptions: { show: { ...showKsef, operation: IMPORT_OPS } },
};

const limit: INodeProperties = {
	displayName: 'Limit',
	name: 'limit',
	type: 'number',
	typeOptions: { minValue: 1 },
	default: 50,
	description: 'Max number of results to return',
	displayOptions: { show: { ...showKsef, operation: IMPORT_OPS, returnAll: [false] } },
};

const importLimitNotice: INodeProperties = {
	displayName: 'inFakt allows 6 import requests an hour, Import Incomes and Import Costs together. Return All spends one per 250 invoices. Past the limit the node fails at once and says when the next slot frees up.',
	name: 'importLimitNotice',
	type: 'notice',
	default: '',
	displayOptions: { show: { ...showKsef, operation: IMPORT_OPS } },
};

export const ksefDescription: INodeProperties[] = [
	operation,
	ksefNumber,
	fileFormat,
	documentUuid,
	uuids,
	dateFrom,
	dateTo,
	order,
	returnAll,
	limit,
	importLimitNotice,
];
