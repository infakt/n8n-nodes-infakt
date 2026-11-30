import type { INodeProperties } from 'n8n-workflow';
import { INVOICE_TYPE_CONFIG } from './invoiceTypes';
import { toUpdateField } from './updateFields';

const INVOICE_KIND_OPTIONS = [
	{ name: 'VAT', value: 'vat' },
	{ name: 'Proforma', value: 'proforma' },
];

// The values from the inFakt API reference, each accepted on sandbox (2026-11-05). payment_card,
// listed here before, is not one of them: inFakt took it without an error and issued the
// invoice as paid in cash. Accredited, like Transfer, needs the bank account set in inFakt.
export const PAYMENT_METHOD_OPTIONS = [
	{ name: 'Transfer', value: 'transfer' },
	{ name: 'Cash', value: 'cash' },
	{ name: 'Card', value: 'card' },
	{ name: 'Barter', value: 'barter' },
	{ name: 'Check', value: 'check' },
	{ name: 'Bill of Sale', value: 'bill_of_sale' },
	{ name: 'Cash on Delivery', value: 'delivery' },
	{ name: 'Compensation', value: 'compensation' },
	{ name: 'Letter of Credit', value: 'accredited' },
	{ name: 'Instalment Sale', value: 'instalment_sale' },
	{ name: 'PayPal', value: 'paypal' },
	{ name: 'PayU', value: 'payu' },
	{ name: 'Tpay', value: 'tpay' },
	{ name: 'Przelewy24', value: 'przelewy24' },
	{ name: 'Dotpay', value: 'dotpay' },
	{ name: 'Other', value: 'other' },
];

// The flat-rate income tax (ryczałt) of a line. Accounts on the flat rate need it on most document
// types; for anyone else it stays empty and is not sent - inFakt refuses it then.
export const FLAT_RATE_TAX_SYMBOL_FIELD: INodeProperties = {
	displayName: 'Flat Rate Tax Symbol',
	name: 'flat_rate_tax_symbol',
	type: 'string',
	default: '',
	placeholder: '12',
	description: 'Flat-rate income tax of the line, for accounts on the flat rate - a symbol from Dictionary > Flat Rates. Leave empty otherwise - inFakt refuses it on an account not on the flat rate.',
};

export const TAX_SYMBOL_OPTIONS = [
	{ name: '23%', value: '23' },
	{ name: '22%', value: '22' },
	{ name: '8%', value: '8' },
	{ name: '7%', value: '7' },
	{ name: '5%', value: '5' },
	{ name: '3%', value: '3' },
	{ name: '0%', value: '0' },
	{ name: 'Zw (Exempt)', value: 'zw' },
	{ name: 'Np (Not Subject)', value: 'np' },
	{ name: 'Oo (Reverse Charge)', value: 'oo' },
];

export const BUSINESS_ACTIVITY_OPTIONS = [
	{ name: 'Private Person', value: 'private_person' },
	{ name: 'Self-Employed', value: 'self_employed' },
	{ name: 'Other Business', value: 'other_business' },
];

export const DOCUMENT_TYPE_OPTIONS = [
	{ name: 'Original', value: 'original' },
	{ name: 'Copy', value: 'copy' },
	{ name: 'Original + Copy', value: 'original_copy' },
	{ name: 'Original Duplicate', value: 'original_duplicate' },
	{ name: 'Copy Duplicate', value: 'copy_duplicate' },
	{ name: 'Duplicate', value: 'duplicate' },
	{ name: 'Regular', value: 'regular' },
	{ name: 'Double Regular', value: 'double_regular' },
];

export const LOCALE_OPTIONS = [
	{ name: 'Polish', value: 'pl' },
	{ name: 'English', value: 'en' },
	{ name: 'Polish + English', value: 'pe' },
];

// ---------------------------------------------------------------------------
// Invoice type selector
// ---------------------------------------------------------------------------

// Also the fallback execute() reads when the parameter is missing.
export const DEFAULT_INVOICE_TYPE = 'vat';

const invoiceTypeProperty: INodeProperties = {
	displayName: 'Invoice Type',
	name: 'invoiceType',
	type: 'options',
	noDataExpression: true,
	options: [
		{ name: 'Advance Invoice', value: 'advance' },
		{ name: 'Corrective Invoice VAT', value: 'corrective' },
		{ name: 'Daily Takings (Coming Soon)', value: 'dailyTakings' },
		{ name: 'Final Invoice', value: 'final' },
		{ name: 'Fiscal Report', value: 'fiscal' },
		{ name: 'Invoice OSS', value: 'oss' },
		{ name: 'Invoice VAT', value: 'vat' },
		{ name: 'Margin Invoice', value: 'margin' },
	],
	default: DEFAULT_INVOICE_TYPE,
	description: 'Type of invoice to work with',
};

// ---------------------------------------------------------------------------
// Operation selector
// ---------------------------------------------------------------------------

// Invoice types exposing the full operation set; the shared field groups below are
// scoped to it rather than to a literal so new types opt in by joining the list.
const RICH_INVOICE_TYPES = ['vat', 'corrective', 'advance', 'final', 'margin'];
// A margin line is priced by its sell price and its margin, not by a net price and a VAT rate.
const NET_PRICED_INVOICE_TYPES = RICH_INVOICE_TYPES.filter((t) => t !== 'margin');
// The Allow Correction toggle for the operations inFakt documents allow_correction on.
export function allowCorrectionField(show: Record<string, string[]>): INodeProperties {
	return {
		displayName: 'Allow Correction',
		name: 'allowCorrection',
		type: 'boolean',
		default: false,
		displayOptions: { show },
		description: 'Whether to allow a change that affects a declaration already filed. inFakt then corrects it; without it, inFakt refuses the request. Get PDF and Send Email count as a change when they issue a draft.',
	};
}

// Where inFakt documents allow_correction besides Mark Paid / Accounted / Unpaid. One field
// per row: n8n shows a field when every listed condition holds, so the pairs cannot be merged.
const ALLOW_CORRECTION_ON = [
	{ operation: ['update', 'delete', 'getPdf', 'sendEmail'], invoiceType: RICH_INVOICE_TYPES },
	{ operation: ['update', 'delete'], invoiceType: ['fiscal'] },
	{ operation: ['delete'], invoiceType: ['oss'] },
];
// Read from the config the executor uses, so Wait For Completion cannot outlive an async route.
const ASYNC_MARK_PAID_TYPES = Object.values(INVOICE_TYPE_CONFIG)
	.filter((c) => c.operations.includes('markPaid') && !c.syncMarkPaid)
	.map((c) => c.type);
// Search By labels for every filter a rich invoice type can send. Paid Status reads its own field;
// the others take the Query.
const SEARCH_BY_LABELS: Record<string, string> = {
	all: 'All (List)',
	client_tax_code: 'Client Tax Code (NIP)',
	invoice_date_from: 'Invoice Date From',
	invoice_date_to: 'Invoice Date To',
	kind: 'Kind',
	number: 'Number',
	paid_status: 'Paid Status',
	previous_advance_id: 'Previous Advance Invoice ID',
	status: 'Status',
};
const QUERY_SEARCH_BY = Object.keys(SEARCH_BY_LABELS).filter((k) => k !== 'all' && k !== 'paid_status');
const MARGIN_SERVICES_JSON_EXAMPLE =
	'[{"name":"Used bicycle","quantity":1,"gross_with_margin_amount_price":120000,"margin_amount_price":20000}]';

// VAT — full set (CRUD + PDF, email, payment, next number, share link, quick payment, attachments).
// Matches INVOICE_TYPE_CONFIG.vat.operations exactly.
const operationPropertyVat: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	options: [
		{ name: 'Cancel in KSeF', value: 'cancelKsef', action: 'Cancel invoice in KSEF', description: 'Withdraw an invoice already sent to KSeF: inFakt issues a correction that zeroes it and sends that to KSeF' },
		{ name: 'Create', value: 'create', action: 'Create an invoice', description: 'Create a new invoice (async - returns a reference, or the finished invoice with Wait For Completion)' },
		{ name: 'Create Quick Payment', value: 'createQuickPayment', action: 'Create a quick payment', description: 'Create a quick payment link for this invoice' },
		{ name: 'Create Share Link', value: 'createShareLink', action: 'Create a share link', description: 'Generate a share link allowing the client to view, print and pay this invoice' },
		{ name: 'Delete', value: 'delete', action: 'Delete an invoice', description: 'Delete an existing invoice' },
		{ name: 'Delete Quick Payment', value: 'deleteQuickPayment', action: 'Delete the quick payment', description: 'Remove the quick payment for this invoice' },
		{ name: 'Delete Share Link', value: 'deleteShareLink', action: 'Delete the share link', description: 'Remove the share link for this invoice' },
		{ name: 'Download KSeF XML', value: 'downloadKsefXml', action: 'Download the KSEF XML', description: 'Download the invoice as the structured XML that inFakt submits to KSeF' },
		{ name: 'Get', value: 'get', action: 'Get an invoice', description: 'Get a single invoice by UUID' },
		{ name: 'Get Async Status', value: 'getAsyncStatus', action: 'Get async create status', description: 'Check the status of an async invoice creation task' },
		{ name: 'Get Attachment', value: 'getAttachment', action: 'Get an invoice attachment', description: 'Get a single invoice attachment by ID with a 10-minute download link' },
		{ name: 'Get Many', value: 'find', action: 'Get many invoices', description: 'List or search invoices by criteria' },
		{ name: 'Get Many Attachments', value: 'listAttachments', action: 'Get many invoice attachments', description: 'List all attachments uploaded to this invoice' },
		{ name: 'Get Next Number', value: 'getNextNumber', action: 'Get next invoice number', description: 'Retrieve the next available invoice number' },
		{ name: 'Get Paid Status', value: 'getPaidStatus', action: 'Get async mark paid status', description: 'Check the status of an async Mark Paid task by reference returned from Mark Paid' },
		{ name: 'Get PDF', value: 'getPdf', action: 'Get invoice PDF', description: 'Download invoice PDF link (changes status to printed)' },
		{ name: 'Get Quick Payment', value: 'getQuickPayment', action: 'Get the quick payment', description: 'Retrieve the quick payment for this invoice' },
		{ name: 'Get Share Link', value: 'getShareLink', action: 'Get the share link', description: 'Retrieve the active share link for this invoice' },
		{ name: 'Mark Accounted', value: 'markAccounted', action: 'Mark invoice as accounted', description: 'Include the invoice in the accounting draft' },
		{ name: 'Mark Paid', value: 'markPaid', action: 'Mark invoice as paid', description: 'Mark an invoice as paid (async - returns a reference, or the paid invoice with Wait For Completion)' },
		{ name: 'Prolong Share Link', value: 'prolongShareLink', action: 'Prolong the share link', description: 'Extend the validity of the share link by 30 days' },
		{ name: 'Send Email', value: 'sendEmail', action: 'Send invoice by email', description: 'Deliver the invoice via email (changes status to sent; inFakt sends at most 3000 e-mails a day on a paid account, 20 on a free one)' },
		{ name: 'Send to KSeF', value: 'sendToKsef', action: 'Send invoice to KSEF', description: 'Submit the invoice to the National e-Invoice System (KSeF). Asynchronous - the KSeF number arrives later.' },
		{ name: 'Update', value: 'update', action: 'Update an invoice', description: 'Update an existing invoice' },
	],
	default: 'create',
	displayOptions: { show: { invoiceType: ['vat'] } },
};

// Margin and final - STANDARD_OPS without Get Paid Status (Mark Paid is synchronous) +
// getNextNumber, Mark Unpaid and Send Reminder (no share link / quick payment / attachments).
// The final invoice adds Cancel in KSeF, which lives under /invoices; the margin invoice has none.
// Matches INVOICE_TYPE_CONFIG.margin/final.operations exactly.

const operationPropertyMargin: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	options: [
		{ name: 'Create', value: 'create', action: 'Create an invoice', description: 'Create a new invoice (async - returns a reference, or the finished invoice with Wait For Completion)' },
		{ name: 'Delete', value: 'delete', action: 'Delete an invoice', description: 'Delete an existing invoice' },
		{ name: 'Download KSeF XML', value: 'downloadKsefXml', action: 'Download the KSEF XML', description: 'Download the invoice as the structured XML that inFakt submits to KSeF' },
		{ name: 'Get', value: 'get', action: 'Get an invoice', description: 'Get a single invoice by UUID' },
		{ name: 'Get Async Status', value: 'getAsyncStatus', action: 'Get async create status', description: 'Check the status of an async invoice creation task' },
		{ name: 'Get Many', value: 'find', action: 'Get many invoices', description: 'List or search invoices by criteria' },
		{ name: 'Get Next Number', value: 'getNextNumber', action: 'Get next invoice number', description: 'Retrieve the next available invoice number' },
		{ name: 'Get PDF', value: 'getPdf', action: 'Get invoice PDF', description: 'Download invoice PDF link (changes status to printed)' },
		{ name: 'Mark Accounted', value: 'markAccounted', action: 'Mark invoice as accounted', description: 'Include the invoice in the accounting draft' },
		{ name: 'Mark Paid', value: 'markPaid', action: 'Mark invoice as paid', description: 'Mark the invoice as paid. inFakt does this at once for this kind, so there is no task to check.' },
		{ name: 'Mark Unpaid', value: 'markUnpaid', action: 'Mark invoice as unpaid', description: 'Undo Mark Paid. inFakt clears the payment at once.' },
		{ name: 'Send Email', value: 'sendEmail', action: 'Send invoice by email', description: 'Deliver the invoice via email (changes status to sent; inFakt sends at most 3000 e-mails a day on a paid account, 20 on a free one)' },
		{ name: 'Send Reminder', value: 'sendReminder', action: 'Send a payment reminder', description: 'E-mail the client a reminder to pay an invoice that was already sent' },
		{ name: 'Send to KSeF', value: 'sendToKsef', action: 'Send invoice to KSEF', description: 'Submit the invoice to the National e-Invoice System (KSeF). Asynchronous - the KSeF number arrives later.' },
		{ name: 'Update', value: 'update', action: 'Update an invoice', description: 'Update an existing invoice' },
	],
	default: 'create',
	displayOptions: { show: { invoiceType: ['margin'] } },
};

const operationPropertyFinal: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	options: [
		{ name: 'Cancel in KSeF', value: 'cancelKsef', action: 'Cancel invoice in KSEF', description: 'Withdraw an invoice already sent to KSeF: inFakt issues a correction that zeroes it and sends that to KSeF' },
		{ name: 'Create', value: 'create', action: 'Create an invoice', description: 'Create a new invoice (async - returns a reference, or the finished invoice with Wait For Completion)' },
		{ name: 'Delete', value: 'delete', action: 'Delete an invoice', description: 'Delete an existing invoice' },
		{ name: 'Download KSeF XML', value: 'downloadKsefXml', action: 'Download the KSEF XML', description: 'Download the invoice as the structured XML that inFakt submits to KSeF' },
		{ name: 'Get', value: 'get', action: 'Get an invoice', description: 'Get a single invoice by UUID' },
		{ name: 'Get Async Status', value: 'getAsyncStatus', action: 'Get async create status', description: 'Check the status of an async invoice creation task' },
		{ name: 'Get Many', value: 'find', action: 'Get many invoices', description: 'List or search invoices by criteria' },
		{ name: 'Get Next Number', value: 'getNextNumber', action: 'Get next invoice number', description: 'Retrieve the next available invoice number' },
		{ name: 'Get PDF', value: 'getPdf', action: 'Get invoice PDF', description: 'Download invoice PDF link (changes status to printed)' },
		{ name: 'Mark Accounted', value: 'markAccounted', action: 'Mark invoice as accounted', description: 'Include the invoice in the accounting draft' },
		{ name: 'Mark Paid', value: 'markPaid', action: 'Mark invoice as paid', description: 'Mark the invoice as paid. inFakt does this at once for this kind, so there is no task to check.' },
		{ name: 'Mark Unpaid', value: 'markUnpaid', action: 'Mark invoice as unpaid', description: 'Undo Mark Paid. inFakt clears the payment at once.' },
		{ name: 'Send Email', value: 'sendEmail', action: 'Send invoice by email', description: 'Deliver the invoice via email (changes status to sent; inFakt sends at most 3000 e-mails a day on a paid account, 20 on a free one)' },
		{ name: 'Send Reminder', value: 'sendReminder', action: 'Send a payment reminder', description: 'E-mail the client a reminder to pay an invoice that was already sent' },
		{ name: 'Send to KSeF', value: 'sendToKsef', action: 'Send invoice to KSEF', description: 'Submit the invoice to the National e-Invoice System (KSeF). Asynchronous - the KSeF number arrives later.' },
		{ name: 'Update', value: 'update', action: 'Update an invoice', description: 'Update an existing invoice' },
	],
	default: 'create',
	displayOptions: { show: { invoiceType: ['final'] } },
};

// Corrective, Advance, Final — STANDARD_OPS only (no getNextNumber, no share/quick/attachments).

// Corrective — the standard set without Get Paid Status and Mark Accounted: inFakt marks a
// correction paid only synchronously and has no accounting route for it. No share link, quick
// payment or attachments: inFakt exposes those only on the base VAT invoice.
// Matches INVOICE_TYPE_CONFIG.corrective.operations exactly.
const operationPropertyStandard: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	options: [
		{ name: 'Create', value: 'create', action: 'Create an invoice', description: 'Create a new invoice (async - returns a reference, or the finished invoice with Wait For Completion)' },
		{ name: 'Delete', value: 'delete', action: 'Delete an invoice', description: 'Delete an existing invoice' },
		{ name: 'Download KSeF XML', value: 'downloadKsefXml', action: 'Download the KSEF XML', description: 'Download the invoice as the structured XML that inFakt submits to KSeF' },
		{ name: 'Get', value: 'get', action: 'Get an invoice', description: 'Get a single invoice by UUID' },
		{ name: 'Get Async Status', value: 'getAsyncStatus', action: 'Get async create status', description: 'Check the status of an async invoice creation task' },
		{ name: 'Get Many', value: 'find', action: 'Get many invoices', description: 'List or search invoices by criteria' },
		{ name: 'Get Next Number', value: 'getNextNumber', action: 'Get next invoice number', description: 'Retrieve the next available number in this series' },
		{ name: 'Get PDF', value: 'getPdf', action: 'Get invoice PDF', description: 'Download invoice PDF link (changes status to printed)' },
		{ name: 'Mark Paid', value: 'markPaid', action: 'Mark invoice as paid', description: 'Mark the correction as paid' },
		{ name: 'Send Email', value: 'sendEmail', action: 'Send invoice by email', description: 'Deliver the invoice via email (changes status to sent; inFakt sends at most 3000 e-mails a day on a paid account, 20 on a free one)' },
		{ name: 'Send to KSeF', value: 'sendToKsef', action: 'Send invoice to KSEF', description: 'Submit the invoice to the National e-Invoice System (KSeF). Asynchronous - the KSeF number arrives later.' },
		{ name: 'Update', value: 'update', action: 'Update an invoice', description: 'Update an existing invoice' },
	],
	default: 'create',
	displayOptions: { show: { invoiceType: ['corrective'] } },
};

// Advance — the standard set without Get Paid Status. inFakt marks an advance paid only through the
// synchronous route, so there is no task reference for Get Paid Status to resolve.
// Matches INVOICE_TYPE_CONFIG.advance.operations exactly.
const operationPropertyAdvance: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	options: [
		{ name: 'Cancel in KSeF', value: 'cancelKsef', action: 'Cancel invoice in KSEF', description: 'Withdraw an invoice already sent to KSeF: inFakt issues a correction that zeroes it and sends that to KSeF' },
		{ name: 'Create', value: 'create', action: 'Create an invoice', description: 'Create a new invoice (async - returns a reference, or the finished invoice with Wait For Completion)' },
		{ name: 'Delete', value: 'delete', action: 'Delete an invoice', description: 'Delete an existing invoice' },
		{ name: 'Download KSeF XML', value: 'downloadKsefXml', action: 'Download the KSEF XML', description: 'Download the invoice as the structured XML that inFakt submits to KSeF' },
		{ name: 'Get', value: 'get', action: 'Get an invoice', description: 'Get a single invoice by UUID' },
		{ name: 'Get Async Status', value: 'getAsyncStatus', action: 'Get async create status', description: 'Check the status of an async invoice creation task' },
		{ name: 'Get Many', value: 'find', action: 'Get many invoices', description: 'List or search invoices by criteria' },
		{ name: 'Get Next Number', value: 'getNextNumber', action: 'Get next invoice number', description: 'Retrieve the next available number in the ZAL series' },
		{ name: 'Get PDF', value: 'getPdf', action: 'Get invoice PDF', description: 'Download invoice PDF link (changes status to printed)' },
		{ name: 'Mark Accounted', value: 'markAccounted', action: 'Mark invoice as accounted', description: 'Include the invoice in the accounting draft' },
		{ name: 'Mark Paid', value: 'markPaid', action: 'Mark invoice as paid', description: 'Mark the invoice as paid. inFakt does this at once for this kind, so there is no task to check.' },
		{ name: 'Mark Unpaid', value: 'markUnpaid', action: 'Mark invoice as unpaid', description: 'Undo Mark Paid. inFakt clears the payment at once.' },
		{ name: 'Send Email', value: 'sendEmail', action: 'Send invoice by email', description: 'Deliver the invoice via email (changes status to sent; inFakt sends at most 3000 e-mails a day on a paid account, 20 on a free one)' },
		{ name: 'Send to KSeF', value: 'sendToKsef', action: 'Send invoice to KSEF', description: 'Submit the invoice to the National e-Invoice System (KSeF). Asynchronous - the KSeF number arrives later.' },
		{ name: 'Update', value: 'update', action: 'Update an invoice', description: 'Update an existing invoice' },
	],
	default: 'create',
	displayOptions: { show: { invoiceType: ['advance'] } },
};

// Operation selector for OSS invoices — MUST match INVOICE_TYPE_CONFIG.oss.operations exactly:
// create, getAsyncStatus, get, find, delete, getPdf, sendEmail, getNextNumber
const operationPropertyOss: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	options: [
		{ name: 'Create', value: 'create', action: 'Create an OSS invoice', description: 'Create a new OSS invoice (async - returns a reference, or the finished invoice with Wait For Completion)' },
		{ name: 'Delete', value: 'delete', action: 'Delete an OSS invoice', description: 'Delete an existing OSS invoice' },
		{ name: 'Get', value: 'get', action: 'Get an OSS invoice', description: 'Get a single OSS invoice by UUID' },
		{ name: 'Get Async Status', value: 'getAsyncStatus', action: 'Get async create status', description: 'Check the status of an async OSS invoice creation task' },
		{ name: 'Get Many', value: 'find', action: 'Get many OSS invoices', description: 'List or search OSS invoices by criteria' },
		{ name: 'Get Next Number', value: 'getNextNumber', action: 'Get next OSS invoice number', description: 'Retrieve the next available number in the OSS series' },
		{ name: 'Get PDF', value: 'getPdf', action: 'Get OSS invoice PDF', description: 'Download OSS invoice PDF link (changes status to printed)' },
		{ name: 'Send Email', value: 'sendEmail', action: 'Send OSS invoice by email', description: 'Deliver the OSS invoice via email (changes status to sent; inFakt sends at most 3000 e-mails a day on a paid account, 20 on a free one)' },
	],
	default: 'create',
	displayOptions: { show: { invoiceType: ['oss'] } },
};

// Operation selector for fiscal reports — MUST match INVOICE_TYPE_CONFIG.fiscal.operations exactly:

const operationPropertyFiscal: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	options: [
		{ name: 'Create', value: 'create', action: 'Create a fiscal report', description: 'Create a new fiscal report (async - returns a reference, or the finished fiscal report with Wait For Completion)' },
		{ name: 'Delete', value: 'delete', action: 'Delete a fiscal report', description: 'Delete an existing fiscal report' },
		{ name: 'Get', value: 'get', action: 'Get a fiscal report', description: 'Get a single fiscal report by UUID' },
		{ name: 'Get Async Status', value: 'getAsyncStatus', action: 'Get async create status', description: 'Check the status of an async fiscal report creation task' },
		{ name: 'Get Many', value: 'find', action: 'Get many fiscal reports', description: 'List or search fiscal reports by criteria' },
		{ name: 'Get Next Number', value: 'getNextNumber', action: 'Get next fiscal report number', description: 'Retrieve the next available number in the RO series' },
		{ name: 'Mark Accounted', value: 'markAccounted', action: 'Mark fiscal report as accounted', description: 'Include the report in the accounting draft' },
		{ name: 'Update', value: 'update', action: 'Update a fiscal report', description: 'Change the date or notes of a fiscal report. inFakt refuses new lines on an update.' },
	],
	default: 'create',
	displayOptions: { show: { invoiceType: ['fiscal'] } },
};

// Daily takings have no operation yet: inFakt documents /daily_revenues.json, but the node does not
// cover it. The option stays so saved workflows keep their value; a notice shows only its displayName,
// so the explanation goes there.
const dailyTakingsNotice: INodeProperties = {
	displayName:
		'Daily Takings is not available in this node yet, so this type has no operations. Choose another invoice type.',
	name: 'dailyTakingsNotice',
	type: 'notice',
	default: '',
	displayOptions: { show: { invoiceType: ['dailyTakings'] } },
	typeOptions: { theme: 'warning' },
};


// ---------------------------------------------------------------------------
// Shared fields — scoped to RICH_INVOICE_TYPES
// ---------------------------------------------------------------------------

const UUID_OPERATIONS = [
	'get', 'update', 'delete', 'getPdf', 'sendEmail', 'markPaid', 'markAccounted',
	'createShareLink', 'getShareLink', 'prolongShareLink', 'deleteShareLink',
	'createQuickPayment', 'getQuickPayment', 'deleteQuickPayment',
	'listAttachments', 'getAttachment',
	'sendToKsef', 'downloadKsefXml',
	'markUnpaid', 'sendReminder', 'cancelKsef',
];

const invoiceUuidField: INodeProperties = {
	displayName: 'Invoice UUID',
	name: 'invoiceUuid',
	type: 'string',
	required: true,
	default: '',
	placeholder: 'f431d987-...',
	displayOptions: { show: { operation: UUID_OPERATIONS, invoiceType: RICH_INVOICE_TYPES } },
	description: 'UUID of the invoice in inFakt',
};

const asyncReferenceField: INodeProperties = {
	displayName: 'Async Reference',
	name: 'asyncReference',
	type: 'string',
	required: true,
	default: '',
	placeholder: '00000000-0000-4000-8000-000000000002',
	displayOptions: { show: { operation: ['getAsyncStatus', 'getPaidStatus'], invoiceType: RICH_INVOICE_TYPES } },
	description: 'The invoice_task_reference_number returned by the Create or Mark Paid operation',
};

const attachmentIdField: INodeProperties = {
	displayName: 'Attachment ID',
	name: 'attachmentId',
	type: 'string',
	required: true,
	default: '',
	placeholder: '12345',
	displayOptions: { show: { operation: ['getAttachment'], invoiceType: RICH_INVOICE_TYPES } },
	description: 'Numeric ID of the attachment to retrieve (returned by Get Many Attachments)',
};

// ---------------------------------------------------------------------------
// Create fields — scoped to RICH_INVOICE_TYPES only
// ---------------------------------------------------------------------------

// A final invoice offers the same line table, but optional: left empty, inFakt takes the lines of
// the advance. Given, each line continues the advance's line in the same position.
function withFinalLineItems(fields: INodeProperties[]): INodeProperties[] {
	return fields.flatMap((field) => {
		if (field.name !== 'services') return [field];
		return [field, {
			...field,
			required: false,
			displayOptions: { show: { operation: ['create'], invoiceType: ['final'] } },
			description: "Line items of the final invoice, in groszy (1 PLN = 100 groszy). Leave empty to take the advance's lines. Each line given continues the advance's line in the same position, and lines past the advance's are added as new. To link lines differently, give each a related_id (the id of an advance line) in Services JSON.",
		}];
	});
}

const createFields: INodeProperties[] = withFinalLineItems([
	{
		displayName: 'Kind',
		name: 'kind',
		type: 'options',
		required: true,
		options: INVOICE_KIND_OPTIONS,
		default: 'vat',
		// Only the VAT invoice chooses between VAT and proforma; every other type is its own kind.
		displayOptions: { show: { operation: ['create'], invoiceType: ['vat'] } },
		description: 'Whether to issue a VAT invoice or a proforma',
	},
	{
		displayName: 'Payment Method',
		name: 'payment_method',
		type: 'options',
		required: true,
		options: PAYMENT_METHOD_OPTIONS,
		default: 'transfer',
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description:
			'Payment method for the invoice. Transfer needs a bank account on the inFakt company profile - without one inFakt refuses the invoice.',
	},
	{
		displayName: 'Currency',
		name: 'currency',
		type: 'string',
		default: 'PLN',
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: "ISO 4217 currency code (3 uppercase letters, e.g. PLN, EUR, USD). Every amount on this form is in this currency's minor unit - grosze for PLN, cents for EUR or USD (10000 = 100.00).",
	},
	{
		displayName: 'Invoice Date',
		name: 'invoice_date',
		type: 'dateTime',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Issue date (YYYY-MM-DD). If empty, API uses today.',
	},
	{
		displayName: 'Sale Date',
		name: 'sale_date',
		type: 'dateTime',
		default: '',
		// An advance has an Advance Date instead: inFakt ignores sale_date there.
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES.filter((t) => t !== 'advance') } },
		description: 'Sale / service completion date (YYYY-MM-DD)',
	},
	{
		displayName: 'Payment Date',
		name: 'payment_date',
		type: 'dateTime',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Payment due date (YYYY-MM-DD)',
	},
	{
		displayName: 'Client ID',
		name: 'client_id',
		type: 'number',
		default: 0,
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'ID of an existing client. If > 0, denormalized client fields below are ignored. Without it inFakt attaches the invoice to the client with the same NIP, or creates one if none has it; the fields below then go on the invoice only and do not update that client.',
	},
	{
		displayName: 'Client Company Name',
		name: 'client_company_name',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Used when Client ID is empty (creates a denormalized client snapshot)',
	},
	{
		displayName: 'Client First Name',
		name: 'client_first_name',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Client first name (for private persons / self-employed)',
	},
	{
		displayName: 'Client Last Name',
		name: 'client_last_name',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Client last name (for private persons / self-employed)',
	},
	{
		displayName: 'Client Tax Code (NIP)',
		name: 'client_tax_code',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Client tax identification number',
	},
	{
		displayName: 'Client Country',
		name: 'client_country',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: '2-letter country code (e.g. PL, DE) of a buyer typed in below. Leave empty with Client ID - inFakt then takes the country from the client record, while a country given here overrides it and decides how the buyer tax number is checked. Empty without Client ID means PL.',
	},
	{
		displayName: 'Sale Type',
		name: 'sale_type',
		type: 'options',
		options: [
			{ name: 'Not Set', value: '' },
			{ name: 'Service', value: 'service' },
			{ name: 'Goods', value: 'merchandise' },
		],
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Required by inFakt for a buyer from outside Poland (otherwise it refuses the invoice, asking for the sale type). Leave Not Set for a Polish buyer.',
	},
	{
		displayName: 'Client Street',
		name: 'client_street',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Client street name',
	},
	{
		displayName: 'Client Street Number',
		name: 'client_street_number',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Client building / street number',
	},
	{
		displayName: 'Client City',
		name: 'client_city',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Client city name',
	},
	{
		displayName: 'Client Post Code',
		name: 'client_post_code',
		type: 'string',
		default: '',
		placeholder: '00-001',
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Client postal code (XX-XXX for Poland)',
	},
	{
		displayName: 'Client Business Activity Kind',
		name: 'client_business_activity_kind',
		type: 'options',
		options: [{ name: '— Not Set —', value: '' }, ...BUSINESS_ACTIVITY_OPTIONS],
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Type of business activity of the client (for denormalized snapshot)',
	},
	{
		displayName: 'Services (Line Items)',
		name: 'services',
		type: 'fixedCollection',
		typeOptions: { multipleValues: true },
		default: { item: [] },
		placeholder: 'Add line item',
		required: true,
		// Margin invoice lines are priced differently - see marginTypeFields.
		// A final invoice gets its own copy below: its lines are optional.
		displayOptions: { show: { operation: ['create'], invoiceType: ['vat', 'corrective', 'advance'] } },
		description: 'Invoice line items. Amounts in groszy (1 PLN = 100 groszy).',
		options: [
			{
				name: 'item',
				displayName: 'Item',
				values: [
					{
						displayName: 'Discount (%)',
						name: 'discount',
						type: 'number',
						default: 0,
						description: 'Discount in percent',
					},
					FLAT_RATE_TAX_SYMBOL_FIELD,
					{
						displayName: 'Gross Price (Groszy)',
						name: 'gross_price',
						type: 'number',
						default: 0,
						description: 'Total gross price in groszy. When set, API computes net values.',
					},
					{
						displayName: 'GTU ID',
						name: 'gtu_id',
						type: 'number',
						default: 0,
						description: 'GTU code ID (optional)',
					},
					{
						displayName: 'Name',
						name: 'name',
						type: 'string',
							required:	true,
						default: '',
						description: 'Description of the service	/	product',
					},
					{
						displayName: 'PKWiU',
						name: 'pkwiu',
						type: 'string',
						default: '',
						description: 'Polish Classification of Products and Services code',
					},
					{
						displayName: 'Quantity',
						name: 'quantity',
						type: 'number',
						default: 1,
						description: 'Number of units',
					},
					{
						displayName: 'Tax Symbol',
						name: 'tax_symbol',
						type: 'options',
						options: TAX_SYMBOL_OPTIONS,
						default: '23',
						description: 'VAT rate symbol',
					},
					{
						displayName: 'Unit',
						name: 'unit',
						type: 'string',
						default: 'szt.',
						description: 'Unit of measure',
					},
					{
						displayName: 'Unit Net Price (Groszy)',
						name: 'unit_net_price',
						type: 'number',
						default: 0,
						description: 'Net price per unit in groszy (1 PLN	=	100 groszy). Provide either this or Gross Price. 0 counts as not given - inFakt does not accept a line priced 0.',
					},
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
		displayOptions: { show: { operation: ['create'], invoiceType: NET_PRICED_INVOICE_TYPES } },
		description: 'JSON array of line items for automation or AI agents. When provided, overrides the Services table above. Example: [{"name":"Consulting","unit_net_price":10000,"quantity":1,"tax_symbol":"23"}]',
	},
	{
		displayName: 'Notes',
		name: 'notes',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Free-form notes printed on the invoice',
	},
	{
		displayName: 'VAT Exemption Reason ID',
		name: 'vat_exemption_reason',
		type: 'number',
		default: 0,
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Legal basis of the VAT exemption, required when any line has tax_symbol "zw". The ID of an entry from Dictionary > VAT Exemption Reasons (e.g. 1 = art. 113 ust. 1 i 9). 0 = not set.',
	},
	{
		displayName: 'Bank Name',
		name: 'bank_name',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Bank name. Must match an account already saved in your inFakt company profile — this selects between your own accounts, it does not add a new one. Leave empty to use the default account.',
	},
	{
		displayName: 'Bank Account',
		name: 'bank_account',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Account number of one of the bank accounts saved in your inFakt company profile. An account inFakt does not know is rejected — add it in inFakt first. Leave empty to use the default account.',
	},
	{
		displayName: 'SWIFT',
		name: 'swift',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'SWIFT/BIC code (for foreign transfers)',
	},
	{
		displayName: 'Split Payment Type',
		name: 'split_payment_type',
		type: 'options',
		options: [
			{ name: '— Not Set —', value: '' },
			{ name: 'Required', value: 'required' },
			{ name: 'Optional', value: 'optional' },
		],
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Polish split payment mechanism. "Required" mandates it; "Optional" leaves the choice to the buyer.',
	},
	{
		displayName: 'Number',
		name: 'number',
		type: 'string',
		default: '',
		placeholder: 'FV/1/11/2026',
		displayOptions: { show: { operation: ['create'], invoiceType: ['vat'] } },
		description: 'Your own invoice number. Leave empty to let inFakt assign the next one in the series.',
	},
	{
		displayName: 'Check Duplicate Number',
		name: 'check_duplicate_number',
		type: 'boolean',
		default: false,
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Whether inFakt should refuse the invoice when its Number is already taken. Only a VAT invoice with Number set is checked; otherwise inFakt assigns the next free number and there is nothing to refuse.',
	},
	{
		displayName: 'Wait For Completion',
		name: 'waitForCompletion',
		type: 'boolean',
		default: false,
		displayOptions: { show: { operation: ['create'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Whether to poll the async status, for up to 60 seconds, until the invoice is created and return the created invoice (number, amounts, buyer). When off (default), returns the raw async reference immediately. If inFakt has not finished by then, the item has completed: false and the task reference - check it later with Get Async Status instead of running this again.',
	},
]);

// ---------------------------------------------------------------------------
// Find fields — scoped to RICH_INVOICE_TYPES only
// ---------------------------------------------------------------------------

const findFields: INodeProperties[] = [
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		displayOptions: { show: { operation: ['find'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Whether to return all results or only up to a given limit',
	},
	// One Search By per type, its options read from the filters that type's Find really sends: a
	// shared list offered Kind on types that ignore it, and had no way to reach the previous
	// advance filter.
	...RICH_INVOICE_TYPES.map(
		(type): INodeProperties => ({
			displayName: 'Search By',
			name: 'searchBy',
			type: 'options',
			required: true,
			options: ['all', 'paid_status', ...Object.keys(INVOICE_TYPE_CONFIG[type as keyof typeof INVOICE_TYPE_CONFIG].searchByRansack)]
				.map((value) => ({ name: SEARCH_BY_LABELS[value] ?? value, value }))
				.sort((a, b) => a.name.localeCompare(b.name)),
			default: 'all',
			displayOptions: { show: { operation: ['find'], invoiceType: [type] } },
			description: 'Criterion to filter invoices by',
		}),
	),
	{
		displayName: 'Query',
		name: 'query',
		type: 'string',
		default: '',
		displayOptions: {
			show: {
				operation: ['find'],
				invoiceType: RICH_INVOICE_TYPES,
				searchBy: QUERY_SEARCH_BY,
			},
		},
		description:
			'Value to search for (e.g. "1/01/2026", "0001110009", "draft", "vat", "2026-01-01", or an advance invoice ID)',
	},
	{
		displayName: 'Paid Status',
		name: 'paidStatus',
		type: 'options',
		options: [
			{ name: 'Paid', value: 'paid' },
			{ name: 'Unpaid', value: 'unpaid' },
		],
		default: 'unpaid',
		displayOptions: { show: { operation: ['find'], invoiceType: RICH_INVOICE_TYPES, searchBy: ['paid_status'] } },
		description: 'Filter invoices by paid status',
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		default: 50,
		typeOptions: { minValue: 1, maxValue: 100 },
		displayOptions: { show: { operation: ['find'], invoiceType: RICH_INVOICE_TYPES, returnAll: [false] } },
		description: 'Max number of results to return',
	},
	{
		displayName: 'Offset',
		name: 'offset',
		type: 'number',
		default: 0,
		typeOptions: { minValue: 0 },
		displayOptions: { show: { operation: ['find'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Number of records to skip (for pagination)',
	},
	{
		displayName: 'Order',
		name: 'order',
		type: 'string',
		default: 'invoice_date desc',
		displayOptions: { show: { operation: ['find'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Sort order, e.g. "invoice_date desc" or "number asc"',
	},
];

// ---------------------------------------------------------------------------
// Update fields — derived from create fields (all optional), scoped to RICH_INVOICE_TYPES
// ---------------------------------------------------------------------------

// An update has no task to wait for, so Wait For Completion would do nothing there. Dropdowns get
// a Keep Current option (Sale Type's "Not Set" read as if it cleared the field).
const updateFields: INodeProperties[] = createFields
	// Number is checked on Create only (sandbox, 2026-11-05); renumbering an issued invoice is not.
	.filter((field) => !['services', 'waitForCompletion', 'number', 'check_duplicate_number'].includes(field.name))
	.flatMap((field) => {
		// A field Create offers to some types only (Kind: VAT) stays with those types on Update.
		const types = (field.displayOptions?.show?.invoiceType as string[] | undefined) ?? RICH_INVOICE_TYPES;
		const update = toUpdateField(field, { operation: ['update'], invoiceType: types });
		if (field.name !== 'servicesJson') return [update];
		return [
			{
				...update,
				displayOptions: { show: { operation: ['update'], invoiceType: NET_PRICED_INVOICE_TYPES } },
				description:
					'JSON array of line items that REPLACES the invoice\'s current line items. Leave empty to keep the existing items and update only the other fields. Same item format as Create (prices in groszy); the node computes each line\'s gross from the net price + tax_symbol, which the inFakt update endpoint requires. Example: [{"name":"Consulting","unit_net_price":10000,"quantity":1,"tax_symbol":"23"}]',
			},
			{
				...update,
				displayOptions: { show: { operation: ['update'], invoiceType: ['margin'] } },
				description: `JSON array of margin line items that REPLACES the invoice's current line items. Leave empty to keep the existing items and update only the other fields. Same item format as Create, prices in groszy. Example: ${MARGIN_SERVICES_JSON_EXAMPLE}`,
			},
		] as INodeProperties[];
	});

// ---------------------------------------------------------------------------
// PDF / Email / Mark Paid / Next Number fields — scoped to RICH_INVOICE_TYPES
// ---------------------------------------------------------------------------

const pdfFields: INodeProperties[] = [
	{
		displayName: 'Document Type',
		name: 'documentType',
		type: 'options',
		options: DOCUMENT_TYPE_OPTIONS,
		default: 'original',
		displayOptions: { show: { operation: ['getPdf'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Which print variant to render',
	},
	{
		displayName: 'Locale',
		name: 'locale',
		type: 'options',
		options: LOCALE_OPTIONS,
		default: 'pl',
		displayOptions: { show: { operation: ['getPdf'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'PDF language',
	},
];

const emailFields: INodeProperties[] = [
	{
		displayName: 'Print Type',
		name: 'printType',
		type: 'options',
		options: DOCUMENT_TYPE_OPTIONS.filter((o) => o.value !== 'double_regular' && o.value !== 'original_copy'),
		default: 'original',
		displayOptions: { show: { operation: ['sendEmail'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Which print variant to attach',
	},
	{
		displayName: 'Email Locale',
		name: 'locale',
		type: 'options',
		options: LOCALE_OPTIONS,
		default: 'pl',
		displayOptions: { show: { operation: ['sendEmail'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Email and attachment language',
	},
	{
		displayName: 'Recipient',
		name: 'recipient',
		type: 'string',
		default: '',
		placeholder: 'name@email.com',
		displayOptions: { show: { operation: ['sendEmail'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Override recipient email. If empty, the client email is used.',
	},
	{
		displayName: 'Send Copy',
		name: 'sendCopy',
		type: 'boolean',
		default: false,
		displayOptions: { show: { operation: ['sendEmail'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Whether to send a copy to the account owner',
	},
];

// ---------------------------------------------------------------------------
// Send to KSeF - optional e-mail notice to the buyer, scoped to RICH_INVOICE_TYPES
// ---------------------------------------------------------------------------

const showKsefEmail = { operation: ['sendToKsef'], invoiceType: RICH_INVOICE_TYPES, informViaEmail: [true] };

const sendToKsefFields: INodeProperties[] = [
	{
		displayName: 'Inform Recipient via Email',
		name: 'informViaEmail',
		type: 'boolean',
		default: false,
		displayOptions: { show: { operation: ['sendToKsef'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Whether to also e-mail the invoice to the buyer, the way Send Email does (changes status to sent)',
	},
	{
		displayName: 'Print Type',
		name: 'ksefPrintType',
		type: 'options',
		options: DOCUMENT_TYPE_OPTIONS.filter((o) => o.value !== 'double_regular' && o.value !== 'original_copy'),
		default: 'original',
		displayOptions: { show: showKsefEmail },
		description: 'Which print variant to attach to the email',
	},
	{
		displayName: 'Email Locale',
		name: 'ksefLocale',
		type: 'options',
		options: LOCALE_OPTIONS,
		default: 'pl',
		displayOptions: { show: showKsefEmail },
		description: 'Email and attachment language',
	},
	{
		displayName: 'Recipient',
		name: 'ksefRecipient',
		type: 'string',
		default: '',
		placeholder: 'name@email.com',
		displayOptions: { show: showKsefEmail },
		description: 'Override recipient email. If empty, the client email is used.',
	},
	{
		displayName: 'Send Copy',
		name: 'ksefSendCopy',
		type: 'boolean',
		default: false,
		displayOptions: { show: showKsefEmail },
		description: 'Whether to send a copy to the account owner',
	},
];

const markPaidFields: INodeProperties[] = [
	{
		displayName: 'Paid Date',
		name: 'paidDate',
		type: 'dateTime',
		default: '',
		displayOptions: { show: { operation: ['markPaid'], invoiceType: RICH_INVOICE_TYPES } },
		description: 'Date of payment (YYYY-MM-DD, not earlier than invoice date). Defaults to today.',
	},
	{
		displayName: 'Allow Update of Sent or Paid Invoice',
		name: 'allowUpdateIssued',
		type: 'boolean',
		default: false,
		// inFakt turns a sent or paid invoice back into a draft on any update and drops its paid date.
		displayOptions: { show: { operation: ['update'], invoiceType: RICH_INVOICE_TYPES } },
		description:
			'Whether to update an invoice that was already sent or paid. inFakt turns it back into a draft and clears the paid date, so it is refused unless this is on.',
	},
	{
		displayName: 'Allow Correction',
		name: 'allowCorrection',
		type: 'boolean',
		default: false,
		displayOptions: { show: { operation: ['markPaid', 'markAccounted', 'markUnpaid'], invoiceType: [...RICH_INVOICE_TYPES, 'fiscal'] } },
		description: 'Whether to allow the change in a closed accounting period. inFakt then corrects the declarations already filed; without it, inFakt refuses the change.',
	},
	// inFakt documents allow_correction on these as well. Get PDF and Send Email count: they
	// issue a draft, and inFakt refused a PDF while the account had a filed declaration.
	...ALLOW_CORRECTION_ON.map((show) => allowCorrectionField(show)),
	{
		displayName: 'Wait For Completion',
		name: 'waitForCompletion',
		type: 'boolean',
		default: false,
		// Only the kinds marked paid through an async task; the others answer at once.
		displayOptions: { show: { operation: ['markPaid'], invoiceType: ASYNC_MARK_PAID_TYPES } },
		description: 'Whether to poll the async status, for up to 60 seconds, until the invoice is marked paid and return the invoice with its new status. When off (default), returns the raw async reference immediately. If inFakt has not finished by then, the item has completed: false and the task reference - check it later with Get Paid Status.',
	},
];

// Send Reminder - final and margin invoices only; the other types have no reminder route.
const reminderFields: INodeProperties[] = [
	{
		displayName: 'Recipient',
		name: 'reminderRecipient',
		type: 'string',
		default: '',
		placeholder: 'name@email.com',
		displayOptions: { show: { operation: ['sendReminder'] } },
		description: 'Override recipient email; several addresses separated by commas. If empty, the client email is used.',
	},
	{
		displayName: 'Content',
		name: 'reminderContent',
		type: 'string',
		typeOptions: { rows: 4 },
		default: '',
		displayOptions: { show: { operation: ['sendReminder'] } },
		description: 'Text of the reminder. If empty, inFakt uses its own.',
	},
	{
		displayName: 'Send Copy',
		name: 'reminderSendCopy',
		type: 'boolean',
		default: false,
		displayOptions: { show: { operation: ['sendReminder'] } },
		description: 'Whether to send a copy to the account owner',
	},
];

const nextNumberFields: INodeProperties[] = [
	{
		displayName: 'Kind',
		name: 'nextNumberKind',
		type: 'options',
		options: [
			{ name: 'Proforma', value: 'proforma' },
			{ name: 'VAT', value: 'vat' },
		],
		default: 'vat',
		// Only the VAT type shares one series between two kinds. Every other invoice type
		// numbers itself, so offering a choice there would be a field that changes nothing.
		displayOptions: { show: { operation: ['getNextNumber'], invoiceType: ['vat'] } },
		description: 'Invoice kind to retrieve the next number for',
	},
	{
		displayName: 'Date',
		name: 'nextNumberDate',
		type: 'dateTime',
		default: '',
		displayOptions: { show: { operation: ['getNextNumber'], invoiceType: [...RICH_INVOICE_TYPES, 'oss', 'fiscal'] } },
		description: 'Reference date (YYYY-MM-DD). Defaults to today.',
	},
];

// ---------------------------------------------------------------------------
// Type-specific fields — corrective invoice
// ---------------------------------------------------------------------------

const CORRECTION_REASON_OPTIONS = [
	{ name: 'Mistake', value: 'mistake' },
	{ name: 'Other', value: 'other' },
];

const correctiveTypeFields: INodeProperties[] = [
	{
		displayName: 'Original Invoice ID',
		name: 'parent_id',
		type: 'number',
		required: true,
		default: 0,
		displayOptions: { show: { operation: ['create'], invoiceType: ['corrective'] } },
		description: 'Numeric ID of the original VAT invoice being corrected (the "ID" field from inFakt — not the UUID). Give the line items as they should be after the correction: the node reads the original and pairs each line with the one at the same position (a line left out goes out with quantity 0), and inFakt issues the correction for the difference.',
	},
	{
		displayName: 'Correction Reason',
		name: 'correction_reason',
		type: 'options',
		required: true,
		options: CORRECTION_REASON_OPTIONS,
		default: 'mistake',
		displayOptions: { show: { operation: ['create'], invoiceType: ['corrective'] } },
		description: 'Reason for issuing the correction',
	},
	{
		displayName: 'Confirmation Received',
		name: 'confirmation',
		type: 'boolean',
		default: false,
		displayOptions: { show: { operation: ['create'], invoiceType: ['corrective'] } },
		description:
			'Whether a signed/confirmed correction has been received from the buyer. Set it here: inFakt ignores it on Update and has no way to record it later.',
	},
	{
		displayName: 'Confirmation Date',
		name: 'confirmation_date',
		type: 'dateTime',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: ['corrective'], confirmation: [true] } },
		description: 'Date the correction was confirmed by the buyer (YYYY-MM-DD). Required when confirmation is true.',
	},
];

// ---------------------------------------------------------------------------
// Type-specific fields — final invoice
// ---------------------------------------------------------------------------

const advanceTypeFields: INodeProperties[] = [
	{
		displayName: 'Advance Date',
		name: 'advance_date',
		type: 'dateTime',
		default: '',
		displayOptions: { show: { operation: ['create', 'update'], invoiceType: ['advance'] } },
		description: 'Date the advance was received (YYYY-MM-DD). inFakt prints it where other invoices have the sale date. Left empty: the issue date on Create, unchanged on Update.',
	},
	{
		displayName: 'Advance Price (Groszy)',
		name: 'advance_price',
		type: 'number',
		required: true,
		default: 0,
		displayOptions: { show: { operation: ['create'], invoiceType: ['advance'] } },
		description: 'Gross amount of the advance received, in groszy. The line items describe the whole order; this is the part paid up front.',
	},
	{
		displayName: 'Advance Price (Groszy)',
		name: 'advance_price',
		type: 'number',
		default: 0,
		displayOptions: { show: { operation: ['update'], invoiceType: ['advance'] } },
		description: 'New gross amount of the advance, in groszy. Leave 0 to keep the current amount.',
	},
];

const finalTypeFields: INodeProperties[] = [
	{
		displayName: 'Previous Advance Invoice ID',
		name: 'previous_advance_id',
		type: 'number',
		required: true,
		default: 0,
		displayOptions: { show: { operation: ['create'], invoiceType: ['final'] } },
		description: 'Numeric ID of the advance invoice being settled (the "ID" field — not the UUID). The advance must already exist in inFakt.',
	},
];


// ---------------------------------------------------------------------------
// Type-specific fields — margin invoice
// ---------------------------------------------------------------------------

const MARGIN_KIND_OPTIONS = [
	{ name: 'Second-Hand Goods', value: 'second_hand_goods' },
	{ name: 'Travel Agencies', value: 'travel_agencies' },
	{ name: 'Works of Art', value: 'works_of_art' },
	{ name: 'Collectables And Antiques', value: 'collectables_and_antiques' },
];

const marginTypeFields: INodeProperties[] = [
	{
		displayName: 'Margin Kind',
		name: 'margin_kind',
		type: 'options',
		required: true,
		options: MARGIN_KIND_OPTIONS,
		default: 'second_hand_goods',
		displayOptions: { show: { operation: ['create'], invoiceType: ['margin'] } },
		description: 'Margin procedure — selects how VAT is computed on the margin',
	},
	{
		displayName: 'Services (Line Items)',
		name: 'services',
		type: 'fixedCollection',
		typeOptions: { multipleValues: true },
		default: { item: [] },
		placeholder: 'Add line item',
		required: true,
		displayOptions: { show: { operation: ['create'], invoiceType: ['margin'] } },
		description: 'Margin invoice line items. Each line gives its sell price and its margin, in groszy (1 PLN = 100 groszy); VAT is computed from the margin. In Services JSON use the same field names.',
		options: [
			{
				name: 'item',
				displayName: 'Item',
				values: [
					FLAT_RATE_TAX_SYMBOL_FIELD,
					{ displayName: 'GTU ID', name: 'gtu_id', type: 'number', default: 0, description: 'GTU code ID (optional)' },
					{ displayName: 'Margin Amount Price (Groszy)', name: 'margin_amount_price', type: 'number', required: true, default: 0, description: 'Margin on this line (sell price minus purchase price) in groszy. VAT is computed from this value.' },
					{ displayName: 'Name', name: 'name', type: 'string', required: true, default: '', description: 'Description of the item sold' },
					{ displayName: 'Quantity', name: 'quantity', type: 'number', default: 1, description: 'Number of units' },
					{ displayName: 'Sell Price Including Margin (Groszy)', name: 'gross_with_margin_amount_price', type: 'number', required: true, default: 0, description: 'Gross sell price of the line, margin included, in groszy' },
					{ displayName: 'Unit', name: 'unit', type: 'string', default: 'szt.', description: 'Unit of measure' },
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
		displayOptions: { show: { operation: ['create'], invoiceType: ['margin'] } },
		description: `JSON array of margin line items for automation or AI agents. When provided, overrides the Services table above. Each line gives its sell price and its margin in groszy. Example: ${MARGIN_SERVICES_JSON_EXAMPLE}`,
	},
];

// ---------------------------------------------------------------------------
// Type-specific fields — OSS invoice
// All names MUST match the param names read by collectInvoiceTypeParams / executeTyped*
// ---------------------------------------------------------------------------

const OSS_SALE_TYPE_OPTIONS = [
	{ name: 'Service', value: 'service' },
];

const OSS_SERVICE_TYPE_OPTIONS = [
	{ name: 'Broadcasting', value: 'broadcasting' },
	{ name: 'Electronic', value: 'electronic' },
	{ name: 'Telecommunications', value: 'telecommunications' },
];

const OSS_SERVICE_PLACE_OPTIONS = [
	{ name: 'Bank Account', value: 'bank_account' },
	{ name: 'Billing Address', value: 'billing_address' },
	{ name: 'Fixed Line', value: 'fixed_line' },
	{ name: 'IBAN', value: 'iban' },
	{ name: 'IP Address', value: 'ip_address' },
	{ name: 'Landline', value: 'landline' },
	{ name: 'Mobile Number', value: 'mobile_number' },
	{ name: 'Other', value: 'other' },
	{ name: 'Phone Number', value: 'phone_number' },
	{ name: 'Shipping Address', value: 'shipping_address' },
	{ name: 'SIM Card', value: 'sim_card' },
];

const ossTypeFields: INodeProperties[] = [
	// OSS create fields — names match OSS_INVOICE_FIELDS from mappers.ts
	{
		displayName: 'Country',
		name: 'country',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'DE',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: '2-letter ISO code of the destination EU country (e.g. DE, FR, ES, IT)',
	},
	{
		displayName: 'Currency',
		name: 'currency',
		type: 'string',
		required: true,
		default: 'EUR',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: "ISO 4217 currency code (3 uppercase letters, typically EUR for OSS). Every amount on this form is in this currency's minor unit - grosze for PLN, cents for EUR or USD (10000 = 100.00).",
	},
	{
		displayName: 'Issue Date',
		name: 'issue_date',
		type: 'dateTime',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'OSS invoice issue date (YYYY-MM-DD). If empty, API uses today.',
	},
	{
		displayName: 'Service Date',
		name: 'service_date',
		type: 'dateTime',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'Date the service was supplied (YYYY-MM-DD) - the OSS tax point. Cannot be in the future. If empty, inFakt uses today.',
	},
	{
		displayName: 'Payment Date',
		name: 'payment_date',
		type: 'dateTime',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'Payment date (YYYY-MM-DD). Not later than the service date. If empty, inFakt uses today.',
	},
	{
		displayName: 'Client First Name',
		name: 'client_first_name',
		type: 'string',
		required: true,
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'Client first name (B2C consumer)',
	},
	{
		displayName: 'Client Last Name',
		name: 'client_last_name',
		type: 'string',
		required: true,
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'Client last name (B2C consumer)',
	},
	{
		displayName: 'Client Email',
		name: 'client_email',
		type: 'string',
		default: '',
		placeholder: 'name@email.com',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'Optional client email (used when sending the invoice)',
	},
	{
		displayName: 'Client Street',
		name: 'client_street',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'Client street name',
	},
	{
		displayName: 'Client Street Number',
		name: 'client_street_number',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'Client building / street number',
	},
	{
		displayName: 'Client Flat Number',
		name: 'client_flat_number',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'Client flat / apartment number (optional)',
	},
	{
		displayName: 'Client City',
		name: 'client_city',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'Client city name',
	},
	{
		displayName: 'Client Post Code',
		name: 'client_post_code',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'Client postal code',
	},
	{
		displayName: 'Sale Type',
		name: 'sale_type',
		type: 'options',
		required: true,
		options: OSS_SALE_TYPE_OPTIONS,
		default: 'service',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'OSS sale type. inFakt currently accepts only "service" via API.',
	},
	{
		displayName: 'Service Type',
		name: 'service_type',
		type: 'options',
		required: true,
		options: OSS_SERVICE_TYPE_OPTIONS,
		default: 'electronic',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'OSS TBE service category (telecommunications, broadcasting, electronic)',
	},
	{
		displayName: 'Service Place Primary',
		name: 'service_place_primary',
		type: 'options',
		required: true,
		options: OSS_SERVICE_PLACE_OPTIONS,
		default: 'billing_address',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'Primary method used to determine the place where the service is supplied',
	},
	{
		displayName: 'Service Place Secondary',
		name: 'service_place_secondary',
		type: 'options',
		options: [{ name: '— Not Set —', value: '' }, ...OSS_SERVICE_PLACE_OPTIONS],
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'Optional secondary method to confirm the place of service',
	},
	{
		displayName: 'Tax Rate',
		name: 'tax_rate',
		type: 'string',
		required: true,
		default: '',
		placeholder: '19',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'Destination-country VAT rate as a number (e.g. 19 for DE, 20 for FR, 21 for ES). Applied to every line item that does not set a rate of its own.',
	},
	{
		displayName: 'Notes',
		name: 'notes',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'Free-form notes printed on the OSS invoice',
	},
	{
		displayName: 'Seller Signature',
		name: 'seller_signature',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'Optional seller signature printed on the OSS invoice',
	},
	{
		displayName: 'Recipient Signature',
		name: 'recipient_signature',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'Optional recipient signature printed on the OSS invoice',
	},
	{
		displayName: 'Advance Price (Cents)',
		name: 'advance_price',
		type: 'number',
		default: 0,
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: "Optional advance amount already paid, in the currency's minor unit (cents for EUR, grosze for PLN). Cannot exceed total gross.",
	},
	{
		displayName: 'Check Duplicate Number',
		name: 'check_duplicate_number',
		type: 'boolean',
		default: false,
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'Whether to ask inFakt for a duplicate check. Has no effect here: this node does not set the document number, inFakt assigns the next free one, so there is nothing to check.',
	},
	{
		displayName: 'Services (Line Items)',
		name: 'services',
		type: 'fixedCollection',
		typeOptions: { multipleValues: true },
		default: { item: [] },
		placeholder: 'Add line item',
		required: true,
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: "OSS invoice line items. Amounts are in the currency's minor unit - cents for EUR, grosze for PLN (100.00 = 10000).",
		options: [
			{
				name: 'item',
				displayName: 'Item',
				values: [
					FLAT_RATE_TAX_SYMBOL_FIELD,
					{ displayName: 'Gross Price (Cents)', name: 'gross_price', type: 'number', default: 0, description: "Total gross price in the currency's minor unit (optional alternative to net price)" },
					{ displayName: 'Name', name: 'name', type: 'string', required: true, default: '', description: 'Description of the service' },
					{ displayName: 'Quantity', name: 'quantity', type: 'number', default: 1, description: 'Number of units' },
					{ displayName: 'Tax Rate', name: 'tax_rate', type: 'string', default: '', placeholder: '19', description: 'VAT rate for this line. Leave empty to use the invoice-level Tax Rate - inFakt applies the rate stated on the line, not the one on the document.' },
					{ displayName: 'Unit', name: 'unit', type: 'string', default: '', description: 'Unit of measure (optional)' },
					{ displayName: 'Unit Net Price (Cents)', name: 'unit_net_price', type: 'number', default: 0, description: "Net price per unit in the currency's minor unit. Provide either this or Gross Price. 0 counts as not given - inFakt does not accept a line priced 0." },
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
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'JSON array of OSS line items for automation or AI agents. When provided, overrides the Services table above. Example: [{"name":"Service","unit_net_price":10000,"quantity":1}]',
	},
	{
		displayName: 'Wait For Completion',
		name: 'waitForCompletion',
		type: 'boolean',
		default: false,
		displayOptions: { show: { operation: ['create'], invoiceType: ['oss'] } },
		description: 'Whether to poll the async status, for up to 60 seconds, until the invoice is created and return the created invoice. If inFakt has not finished by then, the item has completed: false and the task reference - check it later with Get Async Status instead of running this again.',
	},
	// OSS find fields — names match executeTypedFind params
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		displayOptions: { show: { operation: ['find'], invoiceType: ['oss'] } },
		description: 'Whether to return all results or only up to a given limit',
	},
	{
		displayName: 'Search By',
		name: 'searchBy',
		type: 'options',
		required: true,
		options: [
			{ name: 'All (List)', value: 'all' },
			{ name: 'Currency', value: 'currency' },
			{ name: 'Issue Date From', value: 'issue_date_from' },
			{ name: 'Issue Date To', value: 'issue_date_to' },
			{ name: 'Number', value: 'number' },
			{ name: 'Service Type', value: 'service_type' },
		],
		default: 'all',
		displayOptions: { show: { operation: ['find'], invoiceType: ['oss'] } },
		description: 'Criterion to filter OSS invoices by',
	},
	{
		displayName: 'Query',
		name: 'query',
		type: 'string',
		default: '',
		displayOptions: {
			show: {
				operation: ['find'],
				invoiceType: ['oss'],
				searchBy: ['number', 'currency', 'issue_date_from', 'issue_date_to', 'service_type'],
			},
		},
		description: 'Value to search for (e.g. invoice number "OSS 1/Q1/2026", currency "EUR", date "2026-01-01", or service type "electronic"). inFakt exposes no filter on the destination country - list the invoices and filter on the country field in the workflow.',
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		default: 50,
		typeOptions: { minValue: 1, maxValue: 100 },
		displayOptions: { show: { operation: ['find'], invoiceType: ['oss'], returnAll: [false] } },
		description: 'Max number of results to return',
	},
	{
		displayName: 'Offset',
		name: 'offset',
		type: 'number',
		default: 0,
		typeOptions: { minValue: 0 },
		displayOptions: { show: { operation: ['find'], invoiceType: ['oss'] } },
		description: 'Number of records to skip (for pagination)',
	},
	{
		displayName: 'Order',
		name: 'order',
		type: 'string',
		default: 'issue_date desc',
		displayOptions: { show: { operation: ['find'], invoiceType: ['oss'] } },
		description: 'Sort order, e.g. "issue_date desc" or "number asc"',
	},
	// OSS UUID field — name matches cfg.uuidParam = 'invoiceUuid'
	{
		displayName: 'Invoice UUID',
		name: 'invoiceUuid',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'f431d987-...',
		displayOptions: { show: { operation: ['get', 'delete', 'getPdf', 'sendEmail'], invoiceType: ['oss'] } },
		description: 'UUID of the OSS invoice in inFakt',
	},
	// OSS async reference — name matches 'asyncReference'
	{
		displayName: 'Async Reference',
		name: 'asyncReference',
		type: 'string',
		required: true,
		default: '',
		placeholder: '00000000-0000-4000-8000-000000000002',
		displayOptions: { show: { operation: ['getAsyncStatus'], invoiceType: ['oss'] } },
		description: 'The invoice_task_reference_number returned by the Create operation',
	},
	// OSS PDF fields — names match executeTypedGetPdf params
	{
		displayName: 'Document Type',
		name: 'documentType',
		type: 'options',
		options: DOCUMENT_TYPE_OPTIONS,
		default: 'original',
		displayOptions: { show: { operation: ['getPdf'], invoiceType: ['oss'] } },
		description: 'Which print variant to render',
	},
	{
		displayName: 'Locale',
		name: 'locale',
		type: 'options',
		options: LOCALE_OPTIONS,
		default: 'pl',
		displayOptions: { show: { operation: ['getPdf'], invoiceType: ['oss'] } },
		description: 'PDF language. inFakt currently refuses Polish + English for an OSS invoice, although its documentation lists it.',
	},
	// OSS email fields — names match executeTypedSendEmail params
	{
		displayName: 'Print Type',
		name: 'printType',
		type: 'options',
		options: DOCUMENT_TYPE_OPTIONS.filter((o) => o.value !== 'double_regular' && o.value !== 'original_copy'),
		default: 'original',
		displayOptions: { show: { operation: ['sendEmail'], invoiceType: ['oss'] } },
		description: 'Which print variant to attach',
	},
	{
		displayName: 'Email Locale',
		name: 'locale',
		type: 'options',
		// inFakt documents only pl and en for this e-mail and refuses pe.
		options: LOCALE_OPTIONS.filter((o) => o.value !== 'pe'),
		default: 'pl',
		displayOptions: { show: { operation: ['sendEmail'], invoiceType: ['oss'] } },
		description: 'Email and attachment language',
	},
	{
		displayName: 'Recipient',
		name: 'recipient',
		type: 'string',
		default: '',
		placeholder: 'name@email.com',
		displayOptions: { show: { operation: ['sendEmail'], invoiceType: ['oss'] } },
		description: 'Override recipient email. If empty, the client email is used.',
	},
	{
		displayName: 'Send Copy',
		name: 'sendCopy',
		type: 'boolean',
		default: false,
		displayOptions: { show: { operation: ['sendEmail'], invoiceType: ['oss'] } },
		description: 'Whether to send a copy to the account owner',
	},
];

// ---------------------------------------------------------------------------
// Type-specific fields — fiscal report
// All names MUST match the param names read by collectInvoiceTypeParams / executeTyped*
// ---------------------------------------------------------------------------

const fiscalTypeFields: INodeProperties[] = [
	// Fiscal create fields — names match FISCAL_REPORT_FIELDS from mappers.ts
	{
		displayName: 'Invoice Date',
		name: 'invoice_date',
		type: 'dateTime',
		default: '',
		displayOptions: { show: { operation: ['create', 'update'], invoiceType: ['fiscal'] } },
		description: 'Issue date of the fiscal report (YYYY-MM-DD). Left empty: today on Create, unchanged on Update.',
	},
	{
		displayName: 'Notes',
		name: 'notes',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create', 'update'], invoiceType: ['fiscal'] } },
		description: 'Free-form notes on the fiscal report',
	},
	{
		displayName: 'Check Duplicate Number',
		name: 'check_duplicate_number',
		type: 'boolean',
		default: false,
		displayOptions: { show: { operation: ['create'], invoiceType: ['fiscal'] } },
		description: 'Whether to ask inFakt for a duplicate check. Has no effect here: this node does not set the document number, inFakt assigns the next free one, so there is nothing to check.',
	},
	{
		displayName: 'Services (Line Items)',
		name: 'services',
		type: 'fixedCollection',
		typeOptions: { multipleValues: true },
		default: { item: [] },
		placeholder: 'Add line item',
		required: true,
		displayOptions: { show: { operation: ['create'], invoiceType: ['fiscal'] } },
		description: 'Fiscal report line items, typically one per VAT rate aggregated from the cash register. Each line is priced by its gross value, in groszy (1 PLN = 100 groszy).',
		options: [
			{
				name: 'item',
				displayName: 'Item',
				values: [
					FLAT_RATE_TAX_SYMBOL_FIELD,
					{ displayName: 'Gross Price (Groszy)', name: 'gross_price', type: 'number', required: true, default: 0, description: 'Total gross price of the line in groszy (1 PLN = 100 groszy). Required - a fiscal report is priced by gross, and the API computes net and VAT from it.' },
					{ displayName: 'GTU ID', name: 'gtu_id', type: 'number', default: 0, description: 'GTU code ID (optional)' },
					{ displayName: 'Name', name: 'name', type: 'string', required: true, default: '', description: 'Description of the line item (e.g. "Retail sales 23%")' },
					{ displayName: 'PKWiU', name: 'pkwiu', type: 'string', default: '', description: 'Polish Classification of Products and Services code' },
					{ displayName: 'Quantity', name: 'quantity', type: 'number', default: 1, description: 'Number of units' },
					{ displayName: 'Tax Symbol', name: 'tax_symbol', type: 'options', options: TAX_SYMBOL_OPTIONS, default: '23', description: 'VAT rate symbol' },
					{ displayName: 'Unit', name: 'unit', type: 'string', default: 'szt.', description: 'Unit of measure' },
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
		displayOptions: { show: { operation: ['create'], invoiceType: ['fiscal'] } },
		description: 'JSON array of line items for automation or AI agents. When provided, overrides the Services table above. Price each line by its gross value. Example: [{"name":"Sales 23%","gross_price":12300,"quantity":1,"tax_symbol":"23"}]',
	},
	{
		displayName: 'Wait For Completion',
		name: 'waitForCompletion',
		type: 'boolean',
		default: false,
		displayOptions: { show: { operation: ['create'], invoiceType: ['fiscal'] } },
		description: 'Whether to poll the async status, for up to 60 seconds, until the fiscal report is created and return the created report. If inFakt has not finished by then, the item has completed: false and the task reference - check it later with Get Async Status instead of running this again.',
	},
	// Fiscal find fields — names match executeTypedFind params
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		displayOptions: { show: { operation: ['find'], invoiceType: ['fiscal'] } },
		description: 'Whether to return all results or only up to a given limit',
	},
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
		displayOptions: { show: { operation: ['find'], invoiceType: ['fiscal'] } },
		description: 'Criterion to filter fiscal reports by',
	},
	{
		displayName: 'Query',
		name: 'query',
		type: 'string',
		default: '',
		displayOptions: {
			show: {
				operation: ['find'],
				invoiceType: ['fiscal'],
				searchBy: ['number', 'status', 'invoice_date_from', 'invoice_date_to'],
			},
		},
		description: 'Value to search for (e.g. report number "RO 1/01/2026", status "issued", or date "2026-01-01")',
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		default: 50,
		typeOptions: { minValue: 1, maxValue: 100 },
		displayOptions: { show: { operation: ['find'], invoiceType: ['fiscal'], returnAll: [false] } },
		description: 'Max number of results to return',
	},
	{
		displayName: 'Offset',
		name: 'offset',
		type: 'number',
		default: 0,
		typeOptions: { minValue: 0 },
		displayOptions: { show: { operation: ['find'], invoiceType: ['fiscal'] } },
		description: 'Number of records to skip (for pagination)',
	},
	{
		displayName: 'Order',
		name: 'order',
		type: 'string',
		default: 'invoice_date desc',
		displayOptions: { show: { operation: ['find'], invoiceType: ['fiscal'] } },
		description: 'Sort order, e.g. "invoice_date desc" or "number asc"',
	},
	// Fiscal UUID field — name matches cfg.uuidParam = 'invoiceUuid'
	{
		displayName: 'Fiscal Report UUID',
		name: 'invoiceUuid',
		type: 'string',
		required: true,
		default: '',
		placeholder: '00000000-0000-4000-8000-000000000001',
		displayOptions: { show: { operation: ['get', 'delete', 'update', 'markAccounted'], invoiceType: ['fiscal'] } },
		description: 'UUID of the fiscal report in inFakt',
	},
	// Fiscal async reference — name matches 'asyncReference'
	{
		displayName: 'Async Reference',
		name: 'asyncReference',
		type: 'string',
		required: true,
		default: '',
		placeholder: '00000000-0000-4000-8000-000000000002',
		displayOptions: { show: { operation: ['getAsyncStatus'], invoiceType: ['fiscal'] } },
		description: 'The invoice_task_reference_number returned by the Create operation',
	},
];

// ---------------------------------------------------------------------------
// Export combined description — every property scoped to resource: ['invoice']
// ---------------------------------------------------------------------------

function scopeToInvoiceResource(props: INodeProperties[]): INodeProperties[] {
	return props.map((prop) => {
		const existing = prop.displayOptions?.show ?? {};
		return {
			...prop,
			displayOptions: {
				...prop.displayOptions,
				show: { ...existing, resource: ['invoice'] },
			},
		} as INodeProperties;
	});
}

export const invoiceDescription: INodeProperties[] = scopeToInvoiceResource([
	// The invoiceType + operation selectors must also carry resource: ['invoice'],
	// otherwise they would display for every other resource (client, product, …).
	invoiceTypeProperty,
	operationPropertyVat,
	operationPropertyMargin,
	operationPropertyFinal,
	operationPropertyStandard,
	operationPropertyAdvance,
	operationPropertyOss,
	operationPropertyFiscal,
	dailyTakingsNotice,
	invoiceUuidField,
	asyncReferenceField,
	attachmentIdField,
	...createFields,
	...findFields,
	...updateFields,
	...pdfFields,
	...emailFields,
	...sendToKsefFields,
	...markPaidFields,
	...reminderFields,
	...nextNumberFields,
	...correctiveTypeFields,
	...advanceTypeFields,
	...finalTypeFields,
	...marginTypeFields,
	...ossTypeFields,
	...fiscalTypeFields,
]);
