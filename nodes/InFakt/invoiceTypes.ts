import type { INode } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import {
	INVOICE_FIELDS,
	CORRECTIVE_INVOICE_FIELDS,
	CORRECTIVE_SERVICE_FIELDS,
	ADVANCE_INVOICE_FIELDS,
	FINAL_INVOICE_FIELDS,
	FINAL_SERVICE_FIELDS,
	MARGIN_INVOICE_FIELDS,
	MARGIN_SERVICE_FIELDS,
	FISCAL_REPORT_FIELDS,
	OSS_INVOICE_FIELDS,
	SERVICE_FIELDS,
	FISCAL_SERVICE_FIELDS,
	OSS_SERVICE_FIELDS,
} from './mappers';

type InvoiceType =
	| 'vat' | 'corrective' | 'advance' | 'final' | 'margin' | 'oss' | 'fiscal' | 'dailyTakings';

export interface InvoiceTypeConfig {
	type: InvoiceType;
	label: string;
	endpoint: string;          // no leading slash, e.g. 'invoices'
	envelope: string;          // body key, e.g. 'invoice'
	forcedKind?: string;       // kind hardcoded in the payload (vat_correction/advance/final)
	userKind?: boolean;        // true when the user picks the kind (vat/proforma)
	fields: readonly string[];
	serviceFields: readonly string[];
	requiresServices: boolean;
	findFilter?: Record<string, string>;        // always added to the Find query string
	searchByRansack: Record<string, string>;    // searchBy -> Ransack key
	searchByValues?: Record<string, Record<string, string>>;  // searchBy -> UI value -> API value
	requiredOnCreate: string[];
	operations: string[];
	nextNumberKind?: string;
	nextNumberEndpoint?: string;   // collection with its own next_number route, when not 'invoices'
	syncMarkPaid?: boolean;        // Mark Paid through /{endpoint}/{uuid}/paid.json - the async route answers 404
	actionEndpoint?: string;       // Send Email, Mark Accounted and Send to KSeF, when they live only under another collection
	uuidParam: string;
	deleteKey: string;
	entityLabel: string;
	scopes: string;
}

const STANDARD_SEARCH: Record<string, string> = {
	number: 'q[number_eq]',
	client_tax_code: 'q[client_tax_code_eq]',
	status: 'q[status_eq]',
	invoice_date_from: 'q[invoice_date_gteq]',
	invoice_date_to: 'q[invoice_date_lteq]',
};

// Operations shared by every invoice that lives under /invoices.
const STANDARD_OPS = [
	'create', 'getAsyncStatus', 'get', 'find', 'update', 'delete',
	'getPdf', 'sendEmail', 'markPaid', 'getPaidStatus', 'markAccounted',
	// KSeF accepts VAT, corrective, advance, final and margin invoices - exactly the types whose
	// operation lists are built on this base. OSS and the fiscal report have lists of their own.
	'sendToKsef', 'downloadKsefXml',
];

// inFakt marks a correction, an advance, a final invoice and a margin invoice as paid only
// synchronously: /async/.../paid.json answers 404 for them, while the plain
// /{endpoint}/{uuid}/paid.json marks the document at once (verified on the production account,
// 2026-11-02). So there is no reference for Get Paid Status to resolve.
const SYNC_PAID_OPS = STANDARD_OPS.filter((op) => op !== 'getPaidStatus');

// The VAT invoice adds numbering and the sharing features that inFakt offers for it alone.
const VAT_OPS = [
	...STANDARD_OPS,
	'getNextNumber',
	'createShareLink', 'getShareLink', 'prolongShareLink', 'deleteShareLink',
	'createQuickPayment', 'getQuickPayment', 'deleteQuickPayment',
	'listAttachments', 'getAttachment',
	'cancelKsef',
];

export const INVOICE_TYPE_CONFIG: Record<InvoiceType, InvoiceTypeConfig> = {
	vat: {
		type: 'vat', label: 'Invoice VAT', endpoint: 'invoices', envelope: 'invoice',
		userKind: true, fields: INVOICE_FIELDS, serviceFields: SERVICE_FIELDS, requiresServices: true,
		// /invoices holds every kind, corrections and advances included, so Find has to narrow
		// down here exactly as the other types do - otherwise picking Invoice VAT and listing
		// would hand the workflow documents it has no business marking paid or e-mailing.
		// Search By = Kind overrides this (the query is applied after the filter), which is how
		// proformas - the other kind this type issues - are listed.
		findFilter: { 'q[kind_eq]': 'vat' },
		searchByRansack: { ...STANDARD_SEARCH, kind: 'q[kind_eq]' }, requiredOnCreate: [],
		operations: VAT_OPS, nextNumberKind: 'vat',
		uuidParam: 'invoiceUuid', deleteKey: 'invoiceUuid',
		entityLabel: 'Invoice', scopes: 'api:invoices:read, api:invoices:write',
	},
	corrective: {
		// Corrections have a collection of their own. Sent to /async/invoices.json with kind
		// vat_correction, a "correction" comes out as an ordinary VAT invoice in the VAT series with
		// parent_id set; and a real correction is a 404 under /invoices (production, 2026-11-02).
		// Mark Paid is synchronous, and inFakt has no Mark Accounted for corrections (404 on both
		// collections).
		type: 'corrective', label: 'Corrective Invoice VAT', endpoint: 'corrective_invoices',
		envelope: 'corrective_invoice', fields: CORRECTIVE_INVOICE_FIELDS,
		serviceFields: CORRECTIVE_SERVICE_FIELDS, requiresServices: true,
		searchByRansack: { ...STANDARD_SEARCH },
		requiredOnCreate: ['parent_id', 'correction_reason'],
		operations: [...SYNC_PAID_OPS.filter((op) => op !== 'markAccounted'), 'getNextNumber'],
		nextNumberEndpoint: 'corrective_invoices', syncMarkPaid: true,
		uuidParam: 'invoiceUuid', deleteKey: 'correctiveInvoiceUuid',
		entityLabel: 'Corrective Invoice', scopes: 'api:invoices:read, api:invoices:write',
	},
	advance: {
		// Advances have a collection of their own. Through /invoices inFakt drops advance_price on
		// create and resets it to 0 on every update - the advance then reads "PLN 0/100" - and Get
		// does not return it at all (production, 2026-11-02). Mark Paid is synchronous: the async
		// route answers 404 for an advance. Send Email, Mark Accounted and Send to KSeF exist only
		// under /invoices (/advance_invoices answers 404 for the last two).
		type: 'advance', label: 'Advance Invoice', endpoint: 'advance_invoices', envelope: 'advance_invoice',
		actionEndpoint: 'invoices', fields: ADVANCE_INVOICE_FIELDS, serviceFields: SERVICE_FIELDS,
		requiresServices: true,
		searchByRansack: { ...STANDARD_SEARCH, kind: 'q[kind_eq]' }, requiredOnCreate: ['advance_price'],
		// Cancel in KSeF lives under /invoices, like Send to KSeF (actionEndpoint).
		operations: [...SYNC_PAID_OPS, 'getNextNumber', 'markUnpaid', 'cancelKsef'],
		nextNumberEndpoint: 'advance_invoices',
		syncMarkPaid: true,
		uuidParam: 'invoiceUuid', deleteKey: 'advanceInvoiceUuid',
		entityLabel: 'Advance Invoice', scopes: 'api:invoices:read, api:invoices:write',
	},
	final: {
		// Final invoices have a collection of their own. Through /async/invoices.json inFakt cannot
		// link the document to its advance and refuses every one with "previous_advance_id: Proszę
		// podać poprawny ID ostatniej zaliczki" (production, 2026-11-02). Mark Paid is synchronous,
		// as for advances; Send Email, Mark Accounted and Send to KSeF stay under /invoices.
		type: 'final', label: 'Final Invoice', endpoint: 'final_invoices', envelope: 'final_invoice',
		actionEndpoint: 'invoices', fields: FINAL_INVOICE_FIELDS, serviceFields: FINAL_SERVICE_FIELDS,
		// Without lines a final invoice takes the advance's, which inFakt documents.
		requiresServices: false,
		searchByRansack: { ...STANDARD_SEARCH, previous_advance_id: 'q[previous_advance_id_eq]' },
		requiredOnCreate: ['previous_advance_id'],
		operations: [...SYNC_PAID_OPS, 'getNextNumber', 'markUnpaid', 'sendReminder', 'cancelKsef'],
		nextNumberEndpoint: 'final_invoices',
		syncMarkPaid: true,
		uuidParam: 'invoiceUuid', deleteKey: 'finalInvoiceUuid',
		entityLabel: 'Final Invoice', scopes: 'api:invoices:read, api:invoices:write',
	},
	margin: {
		type: 'margin', label: 'Margin Invoice', endpoint: 'margin_invoices', envelope: 'margin_invoice',
		// With an { invoice } envelope inFakt drops the client and refuses every margin invoice
		// ("client_id: Proszę wybrać klienta.") and silently ignores updates - on production as well as
		// the sandbox. Lines carry the sell price and margin of their own; a VAT-style line with
		// gross_price makes inFakt fail with an internal error.
		forcedKind: 'margin', fields: MARGIN_INVOICE_FIELDS, serviceFields: MARGIN_SERVICE_FIELDS,
		// Margin invoices have a collection of their own, so Find needs no filter - everything
		// under /margin_invoices is already a margin invoice. There is no search by margin kind:
		// q[margin_kind_eq] is ignored (works_of_art returned a second_hand_goods invoice,
		// production test account, 2026-11-16).
		requiresServices: true, searchByRansack: { ...STANDARD_SEARCH },
		requiredOnCreate: ['margin_kind'],
		operations: [...SYNC_PAID_OPS, 'getNextNumber', 'markUnpaid', 'sendReminder'], syncMarkPaid: true,
		// The MAR series is numbered through the shared /invoices/next_number.json, by kind.
		nextNumberKind: 'margin',
		uuidParam: 'invoiceUuid', deleteKey: 'marginInvoiceUuid',
		entityLabel: 'Margin Invoice', scopes: 'api:invoices:read, api:invoices:write',
	},
	oss: {
		type: 'oss', label: 'Invoice OSS', endpoint: 'oss_invoices', envelope: 'oss_invoice',
		fields: OSS_INVOICE_FIELDS, serviceFields: OSS_SERVICE_FIELDS, requiresServices: true,
		// OSS documents are searched by where they went and when, not by the buyer's tax code -
		// there is none, the buyer is a consumer. The date column is issue_date, not invoice_date.
		// No country filter: q[country_eq] is a recognised key that matches nothing for any
		// value tried - the ISO code, the Polish name, the English name - while q[country_code_eq]
		// and friends are unknown keys, and inFakt answers an unknown key with the whole
		// collection. A search that silently returns everything, or nothing, is worse than one
		// the form never offers.
		searchByRansack: {
			number: 'q[number_eq]', currency: 'q[currency_eq]',
			issue_date_from: 'q[issue_date_gteq]', issue_date_to: 'q[issue_date_lteq]',
			service_type: 'q[service_type_eq]',
		},
		// The one filter on this collection that is keyed by the enum's position rather than by
		// the name the document reports: q[service_type_eq]=electronic matches nothing, =1 matches
		// the electronic invoices. Sandbox-verified against a collection of 15 - 1 returned the
		// single electronic invoice, 2 the twelve broadcasting ones, 3 the two telecommunications
		// ones, together the whole collection, so the mapping is complete. The form goes on
		// offering the names and they are translated here.
		searchByValues: {
			service_type: { electronic: '1', broadcasting: '2', telecommunications: '3' },
		},
		requiredOnCreate: ['client_first_name', 'client_last_name', 'country', 'service_type', 'service_place_primary', 'tax_rate'],
		// inFakt answers 404 on Update, Mark Paid and Mark Accounted for this collection, so the
		// way to change an OSS invoice is to delete it and issue a new one.
		operations: ['create', 'getAsyncStatus', 'get', 'find', 'delete', 'getPdf', 'sendEmail', 'getNextNumber'],
		nextNumberEndpoint: 'oss_invoices',
		uuidParam: 'invoiceUuid', deleteKey: 'ossInvoiceUuid',
		entityLabel: 'OSS Invoice', scopes: 'api:invoices:read, api:invoices:write',
	},
	fiscal: {
		type: 'fiscal', label: 'Fiscal Report', endpoint: 'fiscal_reports', envelope: 'fiscal_report',
		fields: FISCAL_REPORT_FIELDS, serviceFields: FISCAL_SERVICE_FIELDS, requiresServices: true,
		searchByRansack: {
			number: 'q[number_eq]', status: 'q[status_eq]',
			invoice_date_from: 'q[invoice_date_gteq]', invoice_date_to: 'q[invoice_date_lteq]',
			// No sale date: inFakt ignores q[sale_date_*] here and returns the whole list.
		},
		requiredOnCreate: [],
		// A report of a cash register has no recipient to e-mail it to and no payment to record -
		// the sale it sums up was settled at the till.
		// Update changes the date and notes only: inFakt refuses every line sent on an update with
		// "Stawka VAT nie może być pusta", whatever the line carries - gross alone, net, VAT and
		// gross, or the ids of the lines already there (production test account, 2026-11-16).
		operations: ['create', 'getAsyncStatus', 'get', 'find', 'update', 'delete', 'markAccounted', 'getNextNumber'],
		nextNumberEndpoint: 'fiscal_reports',
		uuidParam: 'invoiceUuid', deleteKey: 'fiscalReportUuid',
		entityLabel: 'Fiscal Report', scopes: 'api:invoices:read, api:invoices:write',
	},
	// Daily takings (utargi dzienne). inFakt documents /daily_revenues.json, but the node does not
	// cover it yet. The type is declared with no operations so the UI can say so out loud instead
	// of hiding the gap.
	dailyTakings: {
		type: 'dailyTakings', label: 'Daily Takings', endpoint: 'daily_revenues', envelope: 'daily_revenue',
		fields: [], serviceFields: SERVICE_FIELDS, requiresServices: false,
		searchByRansack: {}, requiredOnCreate: [],
		operations: [],
		uuidParam: 'invoiceUuid', deleteKey: 'dailyTakingsUuid',
		entityLabel: 'Daily Takings', scopes: 'api:invoices:read, api:invoices:write',
	},
};

export function getInvoiceTypeConfig(type: string, node: INode, itemIndex: number): InvoiceTypeConfig {
	const cfg = (INVOICE_TYPE_CONFIG as Record<string, InvoiceTypeConfig>)[type];
	if (!cfg) throw new NodeOperationError(node, `Unknown invoice type: ${type}`, { itemIndex });
	return cfg;
}
