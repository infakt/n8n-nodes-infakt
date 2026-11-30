import type { IDataObject } from 'n8n-workflow';
import { toIsoDate } from './params';
import { echoValue } from './masking';
import { ACCOUNTING_STATUS_OPTIONS, PAYMENT_STATUS_OPTIONS } from './CostDescription';

// Filter name in the form -> Ransack key of GET /documents/costs.json.
const TEXT: Record<string, string> = {
	search: 'q[search_input]',
	sellerName: 'q[seller_name_i_cont]',
	sellerTaxCode: 'q[seller_tax_code_i_cont]',
	number: 'q[number_i_cont]',
	description: 'q[description_i_cont]',
	categoryContains: 'q[category_i_cont]',
};

const DATES: Record<string, string> = {
	issueDateFrom: 'q[issue_date_gteq]',
	issueDateTo: 'q[issue_date_lteq]',
	receivedDateFrom: 'q[received_date_gteq]',
	receivedDateTo: 'q[received_date_lteq]',
	dueDateFrom: 'q[due_date_gteq]',
	dueDateTo: 'q[due_date_lteq]',
	createdFrom: 'q[created_at_gteq]',
	createdTo: 'q[created_at_lteq]',
	accountedFrom: 'q[accounted_at_date_gteq]',
	accountedTo: 'q[accounted_at_date_lteq]',
};

const AMOUNTS: Record<string, string> = {
	netMin: 'q[net_in_cents_gteq]',
	netMax: 'q[net_in_cents_lteq]',
	grossMin: 'q[gross_in_cents_gteq]',
	grossMax: 'q[gross_in_cents_lteq]',
};

// Comma-separated in the form, a list on the wire.
const LISTS: Record<string, string> = {
	currencies: 'q[currency_in]',
	categories: 'q[category_in]',
};

const MULTI: Record<string, string> = {
	paymentStatus: 'q[payment_document_statuses_symbol_in]',
	accountingStatus: 'q[cost_accounting_document_statuses_symbol_in]',
};

const FLAGS: Record<string, string> = {
	withAttachments: 'q[with_attachments_eq]',
	withNotes: 'q[with_notes_eq]',
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// n8n hands a filter set by an expression over as the upstream node had it - "5000" from a sheet,
// one status as text, a boolean - because the fields declare no validateType. Each is read for
// what it means; a value that means nothing is refused, since a dropped filter makes inFakt answer
// with every cost.
const isBlank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && !v.trim());

function readAmount(name: string, v: unknown): number | undefined {
	if (isBlank(v)) return undefined;
	const raw = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : NaN;
	// An amount computed in an expression - {{ $json.gross * 100 }} - can come out as
	// 12309.999999999998. That is 12310 groszy, not a fraction of one.
	const n = Math.abs(raw - Math.round(raw)) < 1e-6 ? Math.round(raw) : raw;
	if (!Number.isInteger(n) || n < 0) {
		throw new Error(`Filter "${name}" must be a whole number of groszy, 0 or more.`);
	}
	// 0 is what the form holds until a value is typed in: no filter.
	return n > 0 ? n : undefined;
}

const STATUS_VALUES: Record<string, string[]> = {
	accountingStatus: ACCOUNTING_STATUS_OPTIONS.map((o) => String(o.value)),
	paymentStatus: PAYMENT_STATUS_OPTIONS.map((o) => String(o.value)),
};

// A sheet may hold "UNPAID" or "Unpaid" for the form's "unpaid". inFakt does not read either,
// so anything that is not a known status value is refused rather than sent.
function readStatuses(name: string, v: unknown): string[] {
	if (isBlank(v)) return [];
	let values: string[];
	if (Array.isArray(v)) values = v.map((x) => String(x));
	else if (typeof v === 'string') values = v.split(',');
	else throw new Error(`Filter "${name}" must be a list of statuses or one status as text.`);
	values = values.map((x) => x.trim().toLowerCase()).filter(Boolean);
	const allowed = STATUS_VALUES[name] ?? [];
	const unknown = values.find((x) => !allowed.includes(x));
	if (unknown !== undefined) {
		throw new Error(`Filter "${name}" has an unknown status ${echoValue(unknown)}. Use one of: ${allowed.join(', ')}.`);
	}
	return values;
}

function readFlag(name: string, v: unknown): boolean | undefined {
	if (isBlank(v)) return undefined;
	const text = typeof v === 'string' ? v.trim().toLowerCase() : v;
	if (text === true || text === 'true') return true;
	if (text === false || text === 'false') return false;
	throw new Error(`Filter "${name}" must be true or false.`);
}

/**
 * Turns the Filters collection of Cost > Get Many into query parameters. inFakt drops a filter
 * value it cannot read and answers with the whole list, so a malformed date is refused here
 * instead of returning every cost.
 */
export function buildCostListQuery(filters: Record<string, unknown>): IDataObject {
	const qs: IDataObject = {};
	for (const [name, key] of Object.entries(TEXT)) {
		const v = String(filters[name] ?? '').trim();
		if (v) qs[key] = v;
	}
	for (const [name, key] of Object.entries(DATES)) {
		// The form's date picker adds a time; an expression may give a Luxon DateTime.
		const v = toIsoDate(filters[name]);
		if (!v) continue;
		if (!ISO_DATE.test(v)) throw new Error(`Filter "${name}" must be a date as YYYY-MM-DD, got ${echoValue(v)}.`);
		qs[key] = v;
	}
	for (const [name, key] of Object.entries(AMOUNTS)) {
		const v = readAmount(name, filters[name]);
		if (v !== undefined) qs[key] = v;
	}
	for (const [name, key] of Object.entries(LISTS)) {
		const values = String(filters[name] ?? '').split(',').map((x) => x.trim()).filter(Boolean);
		// Kept from the time the form took a list: inFakt answers two categories with a 500.
		if (name === 'categories' && values.length > 1) {
			throw new Error('Filter "Category" takes one category - inFakt fails with a server error on more than one.');
		}
		if (values.length) qs[key] = values;
	}
	for (const [name, key] of Object.entries(MULTI)) {
		const values = readStatuses(name, filters[name]);
		if (values.length) qs[key] = values;
	}
	for (const [name, key] of Object.entries(FLAGS)) {
		const v = readFlag(name, filters[name]);
		// Kept in an older workflow, No would be ignored by inFakt and return every cost.
		if (name === 'withAttachments' && v === false) {
			throw new Error('Filter "With Attachments" cannot be No - inFakt ignores it and would return every cost.');
		}
		if (v !== undefined) qs[key] = v;
	}
	return qs;
}
