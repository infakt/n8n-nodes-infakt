import type { INodeProperties } from 'n8n-workflow';

// Also the fallback execute() reads when the parameter is missing.
export const DEFAULT_ACCOUNTING_TYPE = 'jpkV7';

const showAccounting = { resource: ['accounting'] };

const accountingType: INodeProperties = {
	displayName: 'Accounting Type',
	name: 'accountingType',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: showAccounting },
	options: [
		{ name: 'JPK V7', value: 'jpkV7', description: 'JPK_V7 files (/saf_v7_files)' },
		{ name: 'PIT (Income Tax)', value: 'incomeTax', description: 'Income tax advances (/income_taxes)' },
		{ name: 'ZUS (Insurance Fee)', value: 'zus', description: 'Social insurance contributions (/insurance_fees)' },
	],
	default: DEFAULT_ACCOUNTING_TYPE,
};

const operation: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: showAccounting },
	options: [
		{ name: 'Get', value: 'get', description: 'Get one accounting document by ID', action: 'Get an accounting document' },
		{ name: 'Get Many', value: 'list', description: 'List accounting documents', action: 'Get many accounting documents' },
		{ name: 'Mark Paid', value: 'markPaid', description: 'Mark an accounting document as paid', action: 'Mark an accounting document as paid' },
	],
	default: 'list',
};

const recordId: INodeProperties = {
	displayName: 'Record ID',
	name: 'recordId',
	type: 'string',
	default: '',
	required: true,
	placeholder: '12345',
	description: 'Numeric ID of the accounting document (returned by the Get Many operation)',
	displayOptions: { show: { ...showAccounting, operation: ['get', 'markPaid'] } },
};

const returnAll: INodeProperties = {
	displayName: 'Return All',
	name: 'returnAll',
	type: 'boolean',
	default: false,
	description: 'Whether to return all results or only up to a given limit',
	displayOptions: { show: { ...showAccounting, operation: ['list'] } },
};

const limit: INodeProperties = {
	displayName: 'Limit',
	name: 'limit',
	type: 'number',
	typeOptions: { minValue: 1 },
	default: 50,
	description: 'Max number of results to return',
	displayOptions: { show: { ...showAccounting, operation: ['list'], returnAll: [false] } },
};

const order: INodeProperties = {
	displayName: 'Order',
	name: 'order',
	type: 'string',
	default: '',
	placeholder: 'period asc',
	description:
		'Optional sort order passed to the API, e.g. "period asc". Left empty, the newest period comes first. inFakt does not check the field name - an unknown one is ignored without an error.',
	displayOptions: { show: { ...showAccounting, operation: ['list'] } },
};

export const accountingDescription: INodeProperties[] = [
	accountingType,
	operation,
	recordId,
	returnAll,
	limit,
	order,
];
