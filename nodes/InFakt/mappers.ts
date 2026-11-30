import type { InvoiceTypeConfig } from './invoiceTypes';
import { echoValue } from './masking';

export const CLIENT_FIELDS = [
	'business_activity_kind',
	'first_name',
	'last_name',
	'company_name',
	'nip',
	'email',
	'phone_number',
	'street',
	'street_number',
	'flat_number',
	'city',
	'postal_code',
	'country',
	'web_site',
	'note',
	'payment_method',
	'days_to_payment',
] as const;

export const INVOICE_FIELDS = [
	'kind',
	'number',
	'payment_method',
	'currency',
	'invoice_date',
	'sale_date',
	'payment_date',
	'client_id',
	'client_company_name',
	'client_tax_code',
	'client_country',
	'client_street',
	'client_street_number',
	'client_city',
	'client_post_code',
	'client_business_activity_kind',
	'client_first_name',
	'client_last_name',
	'notes',
	'bank_name',
	'bank_account',
	'swift',
	'split_payment_type',
	'check_duplicate_number',
	'sale_type',
	'vat_exemption_reason',
] as const;

// A correction names the invoice it corrects, states why, and records whether the buyer confirmed
// it. The user names the original by numeric id (parent_id); inFakt links a correction by the
// original's uuid (corrected_invoice_uuid) and ignores parent_id, so the node looks the original
// up, sends its uuid, number and date, and never sends parent_id.
export const CORRECTIVE_INVOICE_FIELDS = [
	...INVOICE_FIELDS,
	'parent_id',
	'corrected_invoice_number',
	'corrected_invoice_uuid',
	'corrected_invoice_date',
	'correction_reason',
	'confirmation',
	'confirmation_date',
] as const;

// An advance is a plain invoice plus the amount received and the day it came in. The amount is
// what makes the document an advance - without it inFakt issues one for 0. The day is
// advance_date: inFakt ignores sale_date on an advance and shows advance_date in its place.
export const ADVANCE_INVOICE_FIELDS = [
	...INVOICE_FIELDS.filter((f) => f !== 'sale_date'),
	'advance_price',
	'advance_date',
] as const;

// A final invoice settles an advance, and names it by numeric id rather than by UUID.
export const FINAL_INVOICE_FIELDS = [
	...INVOICE_FIELDS,
	'previous_advance_id',
] as const;

// A margin invoice lives at its own endpoint and adds the procedure it is issued under. The margin
// itself is given per line, and inFakt sums it into the invoice.
export const MARGIN_INVOICE_FIELDS = [
	...INVOICE_FIELDS,
	'margin_kind',
] as const;

// A fiscal report summarises a cash register for a period: no buyer, no payment, no numbering
// options - just the date and the lines it aggregates. Sale date and currency are not in its
// body: inFakt drops both without a word, so they are not offered.
export const FISCAL_REPORT_FIELDS = [
	'invoice_date',
	'notes',
	'check_duplicate_number',
] as const;

// flat_rate_tax_symbol is the line's flat-rate income tax (ryczałt). inFakt documents it on every
// line type below except the internal invoice's; an account on the flat rate is refused without it
// on a correction, margin, OSS and fiscal report (production test account, 2026-11-18), and
// an account not on the flat rate is refused a VAT invoice that carries it ("Proszę usunąć stawki
// ryczałtu", sandbox, 2026-11-18) - so it goes out only when given.
export const SERVICE_FIELDS = [
	'name',
	'tax_symbol',
	'flat_rate_tax_symbol',
	'unit',
	'quantity',
	'unit_net_price',
	'gross_price',
	'pkwiu',
	'gtu_id',
	'discount',
] as const;

// A final invoice line may name the advance line it continues (related_id). inFakt keeps the lines
// it is sent only when at least one of them does; otherwise it replaces them all with the lines of
// the advance (sandbox, 2026-11-16).
export const FINAL_SERVICE_FIELDS = [...SERVICE_FIELDS, 'related_id'] as const;

// A correction line says which line of the original it belongs to (group) and whether it is that
// line as it was (correction false) or as it should be (correction true).
export const CORRECTIVE_SERVICE_FIELDS = [...SERVICE_FIELDS, 'group', 'correction'] as const;

// The parts of a line inFakt returns that it also takes back when the line is resent.
const CORRECTION_LINE_FIELDS = [
	'name', 'tax_symbol', 'flat_rate_tax_symbol', 'unit', 'quantity', 'unit_net_price', 'pkwiu', 'gtu_id',
] as const;

// inFakt refuses a correction unless every line comes twice under one group: as it was and as it
// should be. The user gives the lines as they should be; this pairs them by position with the
// lines as they were. A line the user drops goes out with quantity 0, and a line the user adds is
// paired with an empty one. A corrected line without a flat-rate symbol keeps the original's: the
// rate belongs to what was sold, and a flat-rate account is refused a line without one.
// Lines that already say how they pair are sent as they are.
export function pairCorrectionLines(
	before: Array<Record<string, unknown>>,
	after: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
	if (after.some((s) => s.group !== undefined || s.correction !== undefined)) return after;
	const lines: Array<Record<string, unknown>> = [];
	for (let i = 0; i < Math.max(before.length, after.length); i++) {
		const was = before[i] ? pickPresent(before[i], CORRECTION_LINE_FIELDS) : { ...after[i], quantity: 0 };
		const is = after[i] ? withFlatRateOf(after[i], was) : { ...was, quantity: 0 };
		lines.push({ ...was, group: i + 1, correction: false }, { ...is, group: i + 1, correction: true });
	}
	return lines;
}

function withFlatRateOf(line: Record<string, unknown>, original: Record<string, unknown>): Record<string, unknown> {
	if (isPresent(line.flat_rate_tax_symbol) || !isPresent(original.flat_rate_tax_symbol)) return line;
	return { ...line, flat_rate_tax_symbol: original.flat_rate_tax_symbol };
}

// A margin invoice line carries its sell price including the margin and the margin itself; VAT is
// computed from the margin. inFakt answers a line priced like a VAT invoice with an internal error.
export const MARGIN_SERVICE_FIELDS = [
	'name',
	'unit',
	'quantity',
	'gross_with_margin_amount_price',
	'margin_amount_price',
	'flat_rate_tax_symbol',
	'gtu_id',
] as const;

// A fiscal report line is priced by its gross value: the endpoint refuses a line that carries
// only a net unit price ("Cena netto musi być różna od zera"), and computes net and VAT from the
// gross itself. Unit net price and discount are therefore absent - they would be silently ignored.
export const FISCAL_SERVICE_FIELDS = [
	'name',
	'tax_symbol',
	'flat_rate_tax_symbol',
	'unit',
	'quantity',
	'gross_price',
	'pkwiu',
	'gtu_id',
] as const;

// OSS invoices are issued to consumers in another EU country, so the buyer is named inline
// rather than picked from /clients, and the document carries the evidence of where the service
// was supplied - that is what the OSS scheme is settled on.
export const OSS_INVOICE_FIELDS = [
	'currency',
	'issue_date',
	'service_date',
	'payment_date',
	'country',
	'client_first_name',
	'client_last_name',
	'client_email',
	'client_street',
	'client_street_number',
	'client_flat_number',
	'client_city',
	'client_post_code',
	'sale_type',
	'service_type',
	'service_place_primary',
	'service_place_secondary',
	'tax_rate',
	'notes',
	'seller_signature',
	'recipient_signature',
	'advance_price',
	'check_duplicate_number',
] as const;

// An OSS line carries the destination country rate as a number, not one of the Polish tax
// symbols, and has no PKWiU or GTU - those are domestic reporting codes.
export const OSS_SERVICE_FIELDS = [
	'name',
	'quantity',
	'unit',
	'unit_net_price',
	'gross_price',
	'tax_rate',
	'flat_rate_tax_symbol',
] as const;

// Internal invoices (faktury wewnętrzne) — dedicated /internal_invoices endpoint.
// No client / payment fields — internal documents have no counterparty and aren't paid.
// transaction_kind_symbol is required; allowed values come from GET /transaction_kinds.json.
// No sale date or currency: inFakt drops both without a word.
export const INTERNAL_INVOICE_FIELDS = [
	'transaction_kind_symbol',
	'invoice_date',
	'notes',
	'check_duplicate_number',
] as const;

// An internal invoice line is a VAT bucket, not a priced product: it carries a rate and the
// value of the line, and nothing else survives. Sandbox-verified - a line priced by
// unit_net_price alone is refused ("Cena netto musi być różna od zera"); net_price or
// gross_price is the value of the whole line, and quantity does not multiply it (quantity 2 with
// net_price 10000 is a line of 10000); the name comes back as "BRAK" whatever was sent, and
// unit, PKWiU, GTU and discount are not returned at all. The rate is required. inFakt does not
// document a flat-rate symbol on these lines, yet refuses a flat-rate account's non-accounting
// internal invoice for the missing rate, so it is passed on when given.
export const INTERNAL_SERVICE_FIELDS = [
	'tax_symbol',
	'flat_rate_tax_symbol',
	'net_price',
	'gross_price',
] as const;

// Internal evidences (dowody wewnętrzne) — KPiR documents for cases without an invoice.
// Required: classification_symbol and service_name (inFakt: "Proszę podać opis").
// The amount is quantity x unit_price with the result in total_price - the fields the document
// comes back with. gross_price and net_price are accepted and silently discarded, which leaves an
// evidence of zero; and inFakt does not derive total_price from unit_price or the other way round.
// No sale date or currency: inFakt drops both without a word.
export const INTERNAL_EVIDENCE_FIELDS = [
	'classification_symbol',
	'service_name',
	'invoice_date',
	'quantity',
	'unit_price',
	'total_price',
	'flat_rate_tax_symbol',
	'notes',
	'check_duplicate_number',
] as const;

function isPresent(value: unknown): boolean {
	return value !== undefined && value !== null && value !== '';
}

export function pickPresent(
	params: Record<string, unknown>,
	allowedFields?: readonly string[],
): Record<string, unknown> {
	const result: Record<string, unknown> = {};
	const fields = allowedFields ?? Object.keys(params);
	for (const field of fields) {
		if (isPresent(params[field])) {
			result[field] = params[field];
		}
	}
	return result;
}

interface InvoiceFindOptions {
	searchBy: string;
	query?: string;
	paidStatus?: string;
	limit: number;
	offset: number;
	order?: string;
}

/** How a resource's Search By options become Ransack filters. */
interface FindQueryConfig {
	// Search By value -> Ransack key. A value not listed here (All among them) adds no filter.
	searchByRansack: Record<string, string>;
	// Search By value -> typed-in value -> value the filter takes. A few filters are keyed by
	// something other than what the document reports back (an enum position); where a translation
	// exists the query goes through it, anything else - the raw API value included - passes on.
	searchByValues?: Record<string, Record<string, string>>;
	// Added to every query, whatever is searched by.
	findFilter?: Record<string, string>;
}

interface FindQueryOptions {
	searchBy: string;
	query?: string;
	// Left out where the paging adds limit and offset itself.
	limit?: number;
	offset?: number;
	order?: string;
}

/**
 * Whether key is one of map's own keys. A plain lookup is not enough to trust a Search By value:
 * map['constructor'] or map['toString'] is truthy too, and would pass as a known criterion.
 */
export function isOwnKey(map: object | undefined, key: string): boolean {
	return map !== undefined && Object.prototype.hasOwnProperty.call(map, key);
}

/** The one place a Find's form turns into a query string. */
export function buildFindQuery(opts: FindQueryOptions, cfg: FindQueryConfig): Record<string, string | number> {
	const qs: Record<string, string | number> = {};
	if (opts.limit !== undefined) {
		qs.limit = opts.limit;
		qs.offset = opts.offset ?? 0;
	}
	if (opts.order) qs.order = opts.order;
	if (cfg.findFilter) Object.assign(qs, cfg.findFilter);
	if (opts.searchBy === 'all') return qs;
	// inFakt ignores a filter it does not know and answers with the whole collection, so a
	// criterion from an expression, an AI agent or an old saved workflow must not be dropped.
	if (!isOwnKey(cfg.searchByRansack, opts.searchBy)) {
		throw new Error(`Unknown Search By "${opts.searchBy}" - inFakt would ignore it and return the whole list.`);
	}
	const key = cfg.searchByRansack[opts.searchBy];
	if (opts.query) {
		const aliases = isOwnKey(cfg.searchByValues, opts.searchBy) ? cfg.searchByValues?.[opts.searchBy] : undefined;
		const alias = String(opts.query).trim().toLowerCase();
		qs[key] = aliases && isOwnKey(aliases, alias) ? aliases[alias] : opts.query;
	}
	return qs;
}

export function buildInvoiceTypePayload(
	params: Record<string, unknown>,
	cfg: InvoiceTypeConfig,
): Record<string, unknown> {
	const top = pickPresent(params, cfg.fields);
	const rawServices = params.services;
	if (Array.isArray(rawServices) && rawServices.length > 0) {
		top.services = rawServices.map((s) => pickPresent(s as Record<string, unknown>, cfg.serviceFields));
	}
	return { [cfg.envelope]: top };
}

export function buildInvoiceTypeFindQueryParams(
	opts: InvoiceFindOptions,
	cfg: InvoiceTypeConfig,
): Record<string, string | number> {
	if (opts.searchBy === 'paid_status') {
		// Paid status reads its own field, not the query.
		return {
			...buildFindQuery({ ...opts, searchBy: 'all' }, cfg),
			'q[paid_date_null]': opts.paidStatus === 'unpaid' ? 'true' : 'false',
		};
	}
	return buildFindQuery(opts, cfg);
}

// ---------------------------------------------------------------------------
// Internal Invoice (faktura wewnętrzna) — dedicated /internal_invoices endpoint.
// Envelope: { internal_invoice }. Numbering uses FW series. No client / payment fields.
// ---------------------------------------------------------------------------

export function buildInternalInvoicePayload(
	params: Record<string, unknown>,
): { internal_invoice: Record<string, unknown> } {
	const top = pickPresent(params, INTERNAL_INVOICE_FIELDS);
	const rawServices = params.services;
	if (Array.isArray(rawServices) && rawServices.length > 0) {
		top.services = rawServices.map((s) => pickPresent(s as Record<string, unknown>, INTERNAL_SERVICE_FIELDS));
	}
	return { internal_invoice: top };
}

// No search by transaction kind: q[transaction_kind_symbol_eq] is ignored like an unknown key -
// it returns the whole collection even for a kind no document has - and none of the variants
// tried (transaction_kind_eq, _cont, _id_eq by ordinal, _name_eq) does any better.
const INTERNAL_INVOICE_SEARCH_BY_TO_RANSACK: Record<string, string> = {
	number: 'q[number_eq]',
	status: 'q[status_eq]',
	invoice_date_from: 'q[invoice_date_gteq]',
	invoice_date_to: 'q[invoice_date_lteq]',
};

export function buildInternalInvoiceFindQueryParams(
	opts: InvoiceFindOptions,
): Record<string, string | number> {
	return buildFindQuery(opts, { searchByRansack: INTERNAL_INVOICE_SEARCH_BY_TO_RANSACK });
}

export function buildInternalInvoiceDeleteOutput(
	internalInvoiceUuid: string,
): { deleted: boolean; internalInvoiceUuid: string } {
	return { deleted: true, internalInvoiceUuid };
}

// ---------------------------------------------------------------------------
// Internal Evidence (dowód wewnętrzny) — dedicated /internal_evidences endpoint.
// Envelope: { internal_evidence }. Numbering uses DW series. No services array;
// amounts are top-level (net_price / gross_price in groszy).
// ---------------------------------------------------------------------------

export function buildInternalEvidencePayload(
	params: Record<string, unknown>,
): { internal_evidence: Record<string, unknown> } {
	return { internal_evidence: pickPresent(params, INTERNAL_EVIDENCE_FIELDS) };
}

// No search by status: q[status_eq] matches nothing for draft even when every document is a
// draft, and no ordinal matches either.
const INTERNAL_EVIDENCE_SEARCH_BY_TO_RANSACK: Record<string, string> = {
	number: 'q[number_eq]',
	classification_symbol: 'q[classification_symbol_eq]',
	invoice_date_from: 'q[invoice_date_gteq]',
	invoice_date_to: 'q[invoice_date_lteq]',
};

// The category filter is keyed by the enum's position, not by the symbol the document reports -
// the same quirk as the OSS service type. q[classification_symbol_eq]=sold matches nothing,
// =7 matches the sold evidences. Only sold is known: it is the one category the API accepted
// out of the 25 names tried. Anything else passes through, so a known ordinal still works.
const INTERNAL_EVIDENCE_CLASSIFICATION_ORDINALS: Record<string, string> = { sold: '7' };

export function buildInternalEvidenceFindQueryParams(
	opts: InvoiceFindOptions,
): Record<string, string | number> {
	return buildFindQuery(opts, {
		searchByRansack: INTERNAL_EVIDENCE_SEARCH_BY_TO_RANSACK,
		searchByValues: { classification_symbol: INTERNAL_EVIDENCE_CLASSIFICATION_ORDINALS },
	});
}

export function buildInternalEvidenceDeleteOutput(
	internalEvidenceUuid: string,
): { deleted: boolean; internalEvidenceUuid: string } {
	return { deleted: true, internalEvidenceUuid };
}

export function buildClientPayload(params: Record<string, unknown>): { client: Record<string, unknown> } {
	return { client: pickPresent(params, CLIENT_FIELDS) };
}

export const CLIENT_SEARCH_BY_TO_RANSACK: Record<string, string> = {
	nip: 'q[nip_eq]',
	email: 'q[email_eq]',
	company_name: 'q[company_name_cont]',
};

export function buildFindQueryParams(
	searchBy: string,
	query: string,
	limit: number,
): Record<string, string | number> {
	const ransackKey = isOwnKey(CLIENT_SEARCH_BY_TO_RANSACK, searchBy) ? CLIENT_SEARCH_BY_TO_RANSACK[searchBy] : undefined;
	// inFakt ignores a key it does not know and returns every client, so an unknown criterion
	// must not become a query key named "undefined".
	if (!ransackKey) throw new Error(`Unknown client search criterion ${echoValue(searchBy)}.`);
	return buildFindQuery({ searchBy, query, limit }, { searchByRansack: CLIENT_SEARCH_BY_TO_RANSACK });
}

export function buildDeleteOutput(clientId: number): { deleted: boolean; clientId: number } {
	return { deleted: true, clientId };
}

// The only two places the API key goes. http.ts builds its host check from this same map, so the
// hosts are written down once.
export const INFAKT_HOSTS = {
	production: 'https://api.infakt.pl',
	sandbox: 'https://api.sandbox-infakt.pl',
} as const;

type InfaktEnvironment = keyof typeof INFAKT_HOSTS;

/**
 * An empty environment is the credential's default, production. Any other value that is not one
 * of the two is a mistake, and it used to send traffic to production without a word.
 */
export function resolveBaseUrl(environment: string | undefined): string {
	const env = environment === undefined || environment === '' ? 'production' : environment;
	if (!Object.prototype.hasOwnProperty.call(INFAKT_HOSTS, env)) {
		throw new Error('The inFakt credential has an unknown Environment. Choose Production or Sandbox.');
	}
	return `${INFAKT_HOSTS[env as InfaktEnvironment]}/api/v3`;
}

// ---------------------------------------------------------------------------
// Product (produkt / usługa) — dedicated /products endpoint.
// Envelope: { product }. Synchronous CRUD — no async operations.
// Required on create: name. No client / invoice / async fields.
// ---------------------------------------------------------------------------

// Sandbox probe confirmed: API returns id, uuid, name, symbol, pkwiu, cn, pkob, unit,
// tax_symbol, flat_rate_tax_symbol, unit_net_price, purchase_unit_net_price, discount,
// gtu_id, vat_exemption_reason. Fields 'currency' and 'description' are NOT in the API.
export const PRODUCT_FIELDS = [
	'name',
	'symbol',
	'unit',
	'tax_symbol',
	'unit_net_price',
	'purchase_unit_net_price',
	'pkwiu',
	'cn',
	'pkob',
	'flat_rate_tax_symbol',
	'gtu_id',
	'discount',
	'vat_exemption_reason',
] as const;

export function buildProductPayload(
	params: Record<string, unknown>,
): { product: Record<string, unknown> } {
	return { product: pickPresent(params, PRODUCT_FIELDS) };
}

const PRODUCT_SEARCH_BY_TO_RANSACK: Record<string, string> = {
	name: 'q[name_cont]',
	tax_symbol: 'q[tax_symbol_eq]',
};

// q[tax_symbol_eq] is keyed by the rate's position in inFakt's own enum, not by the symbol
// printed on the invoice: sandbox-verified, one product per symbol and one query per number.
// 'oo' (odwrotne obciążenie) answers to no number at all - see PRODUCT_TAX_SYMBOL_UNFILTERABLE.
const PRODUCT_TAX_SYMBOL_ORDINALS: Record<string, string> = {
	'22': '1',
	'7': '2',
	'3': '3',
	'0': '4',
	np: '5',
	zw: '6',
	'23': '7',
	'8': '8',
	'5': '9',
};

export const PRODUCT_TAX_SYMBOL_UNFILTERABLE = ['oo'];

interface ProductFindOptions {
	searchBy: string;
	query?: string;
	limit: number;
	offset: number;
	order?: string;
}

export function buildProductFindQueryParams(
	opts: ProductFindOptions,
): Record<string, string | number> {
	return buildFindQuery(opts, {
		searchByRansack: PRODUCT_SEARCH_BY_TO_RANSACK,
		searchByValues: { tax_symbol: PRODUCT_TAX_SYMBOL_ORDINALS },
	});
}

export function buildProductDeleteOutput(
	productUuid: string,
): { deleted: boolean; productUuid: string } {
	return { deleted: true, productUuid };
}

// ---------------------------------------------------------------------------
// Bank accounts — /bank_accounts, envelope { bank_account }, integer id-keyed.
// Fields per inFakt API: account_number (req), bank_name (req), swift, currency,
// custom_name, default (boolean).
// ---------------------------------------------------------------------------

export const BANK_ACCOUNT_FIELDS = [
	'account_number',
	'bank_name',
	'swift',
	'currency',
	'custom_name',
	'default',
] as const;

export function buildBankAccountPayload(
	params: Record<string, unknown>,
): { bank_account: Record<string, unknown> } {
	return { bank_account: pickPresent(params, BANK_ACCOUNT_FIELDS) };
}

const BANK_ACCOUNT_SEARCH_BY_TO_RANSACK: Record<string, string> = {
	bank_name: 'q[bank_name_cont]',
	currency: 'q[currency_eq]',
};

interface BankAccountFindOptions {
	searchBy: string;
	query?: string;
	order?: string;
}

export function buildBankAccountFindQueryParams(
	opts: BankAccountFindOptions,
): Record<string, string | number> {
	return buildFindQuery(opts, { searchByRansack: BANK_ACCOUNT_SEARCH_BY_TO_RANSACK });
}

export function buildBankAccountDeleteOutput(
	bankAccountId: string,
): { deleted: boolean; bankAccountId: string } {
	return { deleted: true, bankAccountId };
}
