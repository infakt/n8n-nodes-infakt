import type { IDataObject, IExecuteFunctions, INode, INodeExecutionData, JsonObject } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import {
	validateCountryCode,
	validateCurrencyCode,
	validateEmail,
	validateGroszeAmount,
	validateNip,
} from './validators';
import {
	buildInvoiceTypePayload,
	buildInvoiceTypeFindQueryParams,
	pairCorrectionLines,
	isOwnKey,
	pickPresent,
} from './mappers';
import { handleApiError as handleApiErrorCore, makeErrorHandler, type ApiErrorHandler } from './errors';
import { infaktRequest, pathSegment, PAID_STILL_RUNNING_MESSAGE } from './http';
import { getInvoiceTypeConfig } from './invoiceTypes';
import type { InvoiceTypeConfig } from './invoiceTypes';
import { binaryResult } from './binaryResult';
import { fieldLabel } from './fieldLabels';
import { allowCorrectionQs, asTrimmedString, DATE_FIELDS, getDateParam, getStringParam, getNumberParam, getBoolParam, toIsoDate } from './params';
import { listCollection, readFindCriterion, readPaging } from './list';
import { getAsyncTaskStatus, settleAsyncTask, submitAsyncTask } from './asyncTask';
import { echoValue } from './masking';

const INVOICE_ERR_OPTS = {
	entityLabel: 'Invoice',
	scopes: 'api:invoices:read, api:invoices:write',
};

export const handleApiError: ApiErrorHandler = makeErrorHandler(INVOICE_ERR_OPTS);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Module-scope constants — hoisted out of per-item validation/normalization so
// they are allocated once instead of on every processed item.
const NUMERIC_RATE_RE = /^\d+(\.\d+)?$/;
const ALLOWED_MARGIN_KINDS = [
	'second_hand_goods',
	'travel_agencies',
	'works_of_art',
	'collectables_and_antiques',
];
const ALLOWED_SERVICE_TYPES = ['broadcasting', 'electronic', 'telecommunications'];

// The invoice types inFakt sends and marks paid - the ones an update can turn back into a draft.
const RICH_TYPES = ['vat', 'corrective', 'advance', 'final', 'margin'];
interface UpdatableLineItem {
	unit_net_price?: number;
	gross_price?: number;
	quantity?: number;
	tax_symbol?: string;
	tax_rate?: number;
	discount?: number | string;
}

// inFakt's `PUT /invoices/{uuid}.json` update — unlike the async create endpoint — does NOT
// derive gross from net for line items: each item must carry a non-zero `unit_net_price` AND
// `gross_price` (verified on sandbox). When the caller supplies only the net price (the natural
// shape that also works on Create), compute the line gross from a numeric `tax_symbol` (or OSS
// `tax_rate`) so updates "just work". An explicitly provided `gross_price` is left untouched.
// Prices are in groszy. A discount (in percent) comes off the unit price first, rounded to the
// grosz, the way inFakt prices the line: 3333 x 3 at 15% and 23% is 2833 a unit, 8499 net,
// 10454 gross (sandbox, 2026-11-05).
function fillLineItemGrossForUpdate(services: UpdatableLineItem[]): void {
	for (const s of services) {
		if (s.gross_price !== undefined || s.unit_net_price === undefined) continue;
		const quantity = s.quantity ?? 1;
		const rawRate = s.tax_symbol !== undefined ? s.tax_symbol : s.tax_rate;
		const rate = NUMERIC_RATE_RE.test(String(rawRate)) ? Number(rawRate) / 100 : 0;
		const discount = Number(s.discount);
		const unit = Number.isFinite(discount) && discount > 0
			? Math.round(s.unit_net_price * (1 - discount / 100))
			: s.unit_net_price;
		s.gross_price = Math.round(unit * quantity * (1 + rate));
	}
}

// ---------------------------------------------------------------------------
// Per-operation executors
// ---------------------------------------------------------------------------

async function executeCreateShareLink(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const uuid = getStringParam(this, 'invoiceUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Invoice UUID is required.', { itemIndex: index });
	}

	try {
		return (await infaktRequest(this, {
			method: 'POST',
			url: `${baseUrl}/invoices/${pathSegment(uuid)}/share_links.json`,
			body: {},
			json: true,
		})) as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeGetShareLink(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const uuid = getStringParam(this, 'invoiceUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Invoice UUID is required.', { itemIndex: index });
	}

	let response: unknown;
	try {
		response = await infaktRequest(this, {
			method: 'GET',
			url: `${baseUrl}/invoices/${pathSegment(uuid)}/share_links.json`,
			json: true,
		});
	} catch (error) {
		handleApiError(error, this.getNode());
	}
	// An invoice with no link (never created, or deleted) comes back empty, which reached the
	// workflow as a bare {} - indistinguishable from a broken response. Say there is no link.
	if (response && typeof response === 'object' && Object.keys(response).length > 0) {
		return response as JsonObject;
	}
	return { invoiceUuid: uuid, share_link: null } as unknown as JsonObject;
}

async function executeProlongShareLink(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const uuid = getStringParam(this, 'invoiceUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Invoice UUID is required.', { itemIndex: index });
	}

	try {
		return (await infaktRequest(this, {
			method: 'POST',
			url: `${baseUrl}/invoices/${pathSegment(uuid)}/share_links/prolong.json`,
			body: {},
			json: true,
		})) as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeDeleteShareLink(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const uuid = getStringParam(this, 'invoiceUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Invoice UUID is required.', { itemIndex: index });
	}

	try {
		await infaktRequest(this, {
			method: 'DELETE',
			url: `${baseUrl}/invoices/${pathSegment(uuid)}/share_links.json`,
			json: true,
		});
		return { deleted: true, invoiceUuid: uuid } as unknown as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeCreateQuickPayment(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const uuid = getStringParam(this, 'invoiceUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Invoice UUID is required.', { itemIndex: index });
	}

	try {
		return (await infaktRequest(this, {
			method: 'POST',
			url: `${baseUrl}/invoices/${pathSegment(uuid)}/quick_payments.json`,
			body: {},
			json: true,
		})) as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeGetQuickPayment(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const uuid = getStringParam(this, 'invoiceUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Invoice UUID is required.', { itemIndex: index });
	}

	try {
		return (await infaktRequest(this, {
			method: 'GET',
			url: `${baseUrl}/invoices/${pathSegment(uuid)}/quick_payments.json`,
			json: true,
		})) as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeDeleteQuickPayment(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const uuid = getStringParam(this, 'invoiceUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Invoice UUID is required.', { itemIndex: index });
	}

	try {
		await infaktRequest(this, {
			method: 'DELETE',
			url: `${baseUrl}/invoices/${pathSegment(uuid)}/quick_payments.json`,
			json: true,
		});
		return { deleted: true, invoiceUuid: uuid } as unknown as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeListAttachments(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject[]> {
	const uuid = getStringParam(this, 'invoiceUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Invoice UUID is required.', { itemIndex: index });
	}

	try {
		const response = (await infaktRequest(this, {
			method: 'GET',
			url: `${baseUrl}/invoices/${pathSegment(uuid)}/attachments.json`,
			json: true,
		})) as JsonObject;
		// API typically returns an array or { entities: [...] }; normalize both.
		if (Array.isArray(response)) return response as JsonObject[];
		return ((response.entities ?? response.attachments ?? []) as JsonObject[]);
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeGetAttachment(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const uuid = getStringParam(this, 'invoiceUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Invoice UUID is required.', { itemIndex: index });
	}
	const attachmentId = getStringParam(this, 'attachmentId', index);
	if (!attachmentId) {
		throw new NodeOperationError(this.getNode(), 'Attachment ID is required.', { itemIndex: index });
	}

	try {
		return (await infaktRequest(this, {
			method: 'GET',
			url: `${baseUrl}/invoices/${pathSegment(uuid)}/attachments/${pathSegment(attachmentId)}.json`,
			json: true,
		})) as JsonObject;
	} catch (error) {
		// The invoice UUID has already been accepted by the URL, so a 404 here is about the
		// attachment. Reporting "Invoice not found" sends people hunting for the wrong thing.
		handleApiErrorCore(error, this.getNode(), { ...INVOICE_ERR_OPTS, entityLabel: 'Attachment' });
	}
}

// ---------------------------------------------------------------------------
// Generic config-driven executor (executeInvoiceTypeOperation)
// ---------------------------------------------------------------------------

interface TypedServiceInput {
	name?: string;
	[key: string]: unknown;
}

// In the item table every number field starts at 0, so for prices and discounts 0 has to mean
// "not given" - otherwise each line would send a net and a gross price of 0. Quantity starts at
// 1, so a 0 there was typed on purpose and goes to inFakt, which refuses it with its own message
// instead of the node quietly billing one unit. inFakt refuses a line priced 0 as well (sandbox,
// 2026-11-05), so there is no free line to allow.
const TABLE_ZERO_IS_A_VALUE = new Set(['quantity']);

interface TypedServicesCollection {
	item?: TypedServiceInput[];
}

function collectTypedServices(ctx: IExecuteFunctions, index: number, cfg: InvoiceTypeConfig): TypedServiceInput[] {
	const json = asTrimmedString(ctx.getNodeParameter('servicesJson', index, ''));
	if (json) {
		let parsed: unknown;
		try {
			parsed = JSON.parse(json);
		} catch {
			throw new NodeOperationError(ctx.getNode(), 'Services JSON (servicesJson) must be a valid JSON array.', {
				itemIndex: index,
			});
		}
		if (!Array.isArray(parsed)) {
			throw new NodeOperationError(
				ctx.getNode(),
				'Services JSON (servicesJson) must be a JSON array (e.g. [{...}, {...}]).',
				{ itemIndex: index },
			);
		}
		return parsed as TypedServiceInput[];
	}
	const raw = ctx.getNodeParameter('services', index, { item: [] }) as TypedServicesCollection;
	const items = Array.isArray(raw?.item) ? raw.item : [];
	return items.map((item) => {
		const out: TypedServiceInput = {};
		for (const field of cfg.serviceFields) {
			const v = (item as Record<string, unknown>)[field];
			if (v !== undefined && v !== null && v !== '' && (v !== 0 || TABLE_ZERO_IS_A_VALUE.has(field))) {
				out[field] = v;
			}
		}
		if ((item as Record<string, unknown>).name) {
			out.name = (item as Record<string, unknown>).name as string;
		}
		return out;
	});
}

export function collectInvoiceTypeParams(
	ctx: IExecuteFunctions,
	index: number,
	cfg: InvoiceTypeConfig,
): Record<string, unknown> {
	const params: Record<string, unknown> = {};
	for (const field of cfg.fields) {
		const raw = ctx.getNodeParameter(field, index, '') as unknown;
		if (field === 'client_id') {
			const n = typeof raw === 'number' ? raw : Number(raw);
			if (n && n > 0) params.client_id = n;
			continue;
		}
		// An exemption reason is an ID from /vat_exemptions.json; 0 is the form's "not set".
		if (field === 'vat_exemption_reason') {
			const n = typeof raw === 'number' ? raw : Number(raw);
			if (n && n > 0) params.vat_exemption_reason = n;
			continue;
		}
		// 0 is the form's "not set" - sent on update it would wipe the advance amount.
		if (field === 'advance_price') {
			const n = typeof raw === 'number' ? raw : Number(raw);
			if (n && n > 0) params.advance_price = n;
			continue;
		}
		if (field === 'check_duplicate_number') {
			if (raw === true) params[field] = true;
			continue;
		}
		if (DATE_FIELDS.has(field)) {
			const day = toIsoDate(raw);
			if (day) params[field] = day;
			continue;
		}
		if (typeof raw === 'string') {
			const trimmed = raw.trim();
			if (trimmed) params[field] = trimmed;
		} else if (raw !== undefined && raw !== null && raw !== '') {
			params[field] = raw;
		}
	}
	// Force kind from config when not user-selected
	if (cfg.forcedKind) {
		params.kind = cfg.forcedKind;
	} else if (cfg.type !== 'vat') {
		// A kind left over from the form (VAT or proforma) does not belong to an advance, final
		// or corrective invoice - their collection sets it.
		delete params.kind;
	}
	params.services = collectTypedServices(ctx, index, cfg);

	// An OSS invoice carries the destination rate twice: once on the document and once on every
	// line. Only the line one is applied - a document-level rate with lines that leave theirs
	// empty produces an invoice with VAT of zero, which looks settled and is not. So the
	// document rate becomes the default for any line that does not state its own.
	if (cfg.type === 'oss' && params.tax_rate !== undefined && params.tax_rate !== '') {
		for (const s of params.services as TypedServiceInput[]) {
			if (s.tax_rate === undefined || s.tax_rate === null || s.tax_rate === '') {
				s.tax_rate = params.tax_rate;
			}
		}
	}
	return params;
}

// Every price a line can carry, in grosze, across the invoice family.
const LINE_MONEY_FIELDS = [
	'unit_net_price',
	'gross_price',
	'net_price',
	'gross_with_margin_amount_price',
	'margin_amount_price',
] as const;

function runInvoiceTypeValidations(
	params: Record<string, unknown>,
	node: INode,
	itemIndex: number,
	cfg: InvoiceTypeConfig,
	requireServices: boolean,
): void {
	if (params.currency) {
		const r = validateCurrencyCode(params.currency as string);
		if (!r.valid) throw new NodeOperationError(node, r.error!, { itemIndex });
	}

	if (params.client_country) {
		const r = validateCountryCode(params.client_country as string);
		if (!r.valid) throw new NodeOperationError(node, r.error!, { itemIndex });
	}

	if (params.client_tax_code) {
		const country = (params.client_country as string) || 'PL';
		const r = validateNip(params.client_tax_code as string, country);
		if (!r.valid) throw new NodeOperationError(node, r.error!, { itemIndex });
	}

	// Validate the shape of any provided line items (create AND update — line items are
	// editable on update via the Services JSON field). The "at least one" requirement stays
	// create-only (enforced inside the requireServices block below).
	const providedServices = params.services as TypedServiceInput[] | undefined;
	if (providedServices && providedServices.length > 0) {
		providedServices.forEach((s, i) => {
			if (!s.name) {
				throw new NodeOperationError(node, `Service #${i + 1}: ${fieldLabel('name')} is required.`, { itemIndex });
			}
			for (const field of LINE_MONEY_FIELDS) {
				const r = validateGroszeAmount(s[field], fieldLabel(field));
				if (!r.valid) throw new NodeOperationError(node, `Service #${i + 1}: ${r.error}`, { itemIndex });
			}
			// A fiscal report is the exception: its endpoint prices a line by the gross value and
			// refuses one that carries only a net price, with an error that names neither the line
			// nor the field. Catching it here costs one comparison and saves that guessing.
			if (cfg.type === 'fiscal') {
				const gross = s.gross_price;
				if (gross === undefined || gross === null || Number(gross) === 0) {
					throw new NodeOperationError(
						node,
						`Service #${i + 1}: ${fieldLabel('gross_price')} is required on a fiscal report line - the API computes net and VAT from it, and rejects a line priced by ${fieldLabel('unit_net_price')} alone.`,
						{ itemIndex },
					);
				}
				// One line per VAT rate is what a fiscal report is; without the rate inFakt answers
				// "Stawka VAT nie może być pusta" without saying which line.
				if (!s.tax_symbol) {
					throw new NodeOperationError(
						node,
						`Service #${i + 1}: ${fieldLabel('tax_symbol')} is required on a fiscal report line - a report has one line per VAT rate.`,
						{ itemIndex },
					);
				}
			} else if (cfg.type === 'margin') {
				// A margin line is priced by its sell price and its margin; a VAT-style line makes
				// inFakt fail with an internal error that names nothing.
				for (const field of ['gross_with_margin_amount_price', 'margin_amount_price']) {
					if (s[field] === undefined || s[field] === null || s[field] === '') {
						throw new NodeOperationError(
							node,
							`Service #${i + 1}: ${fieldLabel(field)} is required on a margin invoice line.`,
							{ itemIndex },
						);
					}
				}
			} else if (s.unit_net_price === undefined && s.gross_price === undefined) {
				throw new NodeOperationError(
					node,
					`Service #${i + 1}: either ${fieldLabel('unit_net_price')} or ${fieldLabel('gross_price')} must be provided. In the Services table a price of 0 counts as not given, and inFakt does not accept a line priced 0.`,
					{ itemIndex },
				);
			}
		});
	}

	if (requireServices) {
		// Required-on-create fields — only enforced during create (not update)
		for (const field of cfg.requiredOnCreate) {
			const val = params[field];
			if (val === undefined || val === null || val === '') {
				throw new NodeOperationError(node, `${fieldLabel(field)} is required for ${cfg.label}.`, { itemIndex });
			}
			// Numeric ID fields must be positive integers
			if (field.endsWith('_id')) {
				const n = typeof val === 'number' ? val : Number(val);
				if (!n || n <= 0) {
					throw new NodeOperationError(node, `${fieldLabel(field)} must be a positive numeric ID.`, { itemIndex });
				}
			}
		}

		// Corrective-specific: correction_reason is a closed list of two. The API answers an
		// unknown value with a generic validation failure, so name the allowed ones here.
		if (cfg.type === 'corrective') {
			const reason = params.correction_reason as string | undefined;
			if (!reason) {
				throw new NodeOperationError(node, 'Correction Reason is required.', { itemIndex });
			}
			if (reason !== 'mistake' && reason !== 'other') {
				throw new NodeOperationError(
					node,
					'Correction Reason must be either "mistake" or "other".',
					{ itemIndex },
				);
			}
		}

		// Margin-specific: the procedure is a closed list, and inFakt answers an unknown one with
		// a generic validation failure that never names the field.
		if (cfg.type === 'margin') {
			const marginKind = params.margin_kind as string | undefined;
			if (marginKind && !ALLOWED_MARGIN_KINDS.includes(marginKind)) {
				throw new NodeOperationError(
					node,
					`Invalid ${fieldLabel('margin_kind')}. Allowed values: ${ALLOWED_MARGIN_KINDS.join(', ')}.`,
					{ itemIndex },
				);
			}
		}

		// OSS-specific: the scheme itself constrains the document far more than a domestic
		// invoice, and every rule below is one the API enforces without saying which field
		// broke it.
		if (cfg.type === 'oss') {
			const saleType = params.sale_type as string | undefined;
			if (!saleType) {
				throw new NodeOperationError(node, 'Sale Type is required.', { itemIndex });
			}
			// OSS covers cross-border services to consumers; goods are settled elsewhere.
			if (saleType !== 'service') {
				throw new NodeOperationError(
					node,
					'OSS invoices only support the Sale Type Service (sale_type "service"). Goods are not eligible for the OSS scheme.',
					{ itemIndex },
				);
			}

			const serviceType = params.service_type as string | undefined;
			if (serviceType && !ALLOWED_SERVICE_TYPES.includes(serviceType)) {
				throw new NodeOperationError(
					node,
					`Invalid ${fieldLabel('service_type')}. Allowed values: ${ALLOWED_SERVICE_TYPES.join(', ')}.`,
					{ itemIndex },
				);
			}

			// The destination rate is a number, not one of the Polish tax symbols - "23" is a
			// rate here, while "zw" would be meaningless.
			const taxRate = params.tax_rate;
			if (taxRate !== undefined && taxRate !== null && taxRate !== '') {
				const n = typeof taxRate === 'number' ? taxRate : Number(taxRate);
				if (Number.isNaN(n)) {
					throw new NodeOperationError(node, `${fieldLabel('tax_rate')} must be a number.`, { itemIndex });
				}
			}

			// A service dated in the future is refused; the node says so instead of a bare
			// validation failure. inFakt takes the date as service_date - sale_date, which the node
			// sent before, is not an OSS field and was dropped, leaving the service dated today.
			const today = new Date().toISOString().slice(0, 10);
			const serviceDate = params.service_date as string | undefined;
			if (serviceDate && serviceDate > today) {
				throw new NodeOperationError(
					node,
					`${fieldLabel('service_date')} ${serviceDate} cannot be in the future (today: ${today}).`,
					{ itemIndex },
				);
			}

			// OSS names the destination country in 'country' - there is no client record to
			// take it from, the buyer is a consumer named inline.
			if (params.country) {
				const r = validateCountryCode(params.country as string);
				if (!r.valid) throw new NodeOperationError(node, r.error!, { itemIndex });
			}

			if (params.client_email) {
				const r = validateEmail(params.client_email as string);
				if (!r.valid) throw new NodeOperationError(node, r.error!, { itemIndex });
			}
		}

		if (cfg.requiresServices && (!providedServices || providedServices.length === 0)) {
			throw new NodeOperationError(node, 'At least one service (line item) is required.', { itemIndex });
		}

		// inFakt refuses a "zw" line without the legal basis of the exemption, and its message
		// names a field the line does not have - the reason belongs to the invoice.
		if (
			cfg.fields.includes('vat_exemption_reason') &&
			!params.vat_exemption_reason &&
			providedServices?.some((s) => String(s.tax_symbol ?? '').toLowerCase() === 'zw')
		) {
			throw new NodeOperationError(
				node,
				'VAT Exemption Reason is required when a line has the Tax Symbol zw (exempt). Use the ID of the legal basis from Dictionary > VAT Exemption Reasons (e.g. 1 = art. 113 ust. 1 i 9).',
				{ itemIndex },
			);
		}

		// Only check client presence for types that have a client_id field. A correction takes its
		// client from the invoice it corrects.
		const hasClientField = cfg.fields.includes('client_id') && cfg.type !== 'corrective';
		if (hasClientField && !params.client_id && !params.client_company_name && !params.client_last_name) {
			throw new NodeOperationError(
				node,
				'Either Client ID or denormalized client fields (company name / last name) are required.',
				{ itemIndex },
			);
		}
	}

	// Corrective-specific: a confirmation without its date is an incomplete record. It is set on
	// Create only - inFakt ignores it on Update and has no route to record it later (production,
	// 2026-11-05), so Update offers no such field.
	if (cfg.type === 'corrective' && params.confirmation === true && !params.confirmation_date) {
		throw new NodeOperationError(
			node,
			'Confirmation Date is required when Confirmation Received is true.',
			{ itemIndex },
		);
	}
}

async function executeTypedCreate(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
	cfg: InvoiceTypeConfig,
): Promise<JsonObject> {
	const params = collectInvoiceTypeParams(this, index, cfg);
	// With a Client ID the country stays unsent, so inFakt takes it from the client record. The
	// form used to default it to PL, which made inFakt check a foreign VAT ID as a Polish NIP and
	// refuse every invoice for a foreign client. A buyer typed in without a country is Polish, as
	// before.
	if (
		cfg.fields.includes('client_country') &&
		cfg.type !== 'corrective' &&
		!params.client_id &&
		!params.client_country
	) {
		params.client_country = 'PL';
	}
	runInvoiceTypeValidations(params, this.getNode(), index, cfg, true);

	const waitForCompletion = getBoolParam(this, 'waitForCompletion', index);

	if (cfg.type === 'corrective') {
		const parentId = params.parent_id;
		try {
			await prepareCorrection(this, baseUrl, params);
		} catch (error) {
			// The 404 is about the original, not the correction the mapper would name.
			if ((error as JsonObject)?.httpCode === '404') {
				throw new NodeOperationError(
					this.getNode(),
					`Original invoice ${String(parentId)} not found. Original Invoice ID takes the numeric id of the invoice being corrected.`,
					{ itemIndex: index },
				);
			}
			handleApiErrorCore(error, this.getNode(), cfg);
		}
	}

	if (cfg.type === 'final') {
		const advanceId = params.previous_advance_id;
		try {
			await linkFinalLines(this, baseUrl, params);
		} catch (error) {
			if ((error as JsonObject)?.httpCode === '404') {
				throw new NodeOperationError(
					this.getNode(),
					`Advance invoice ${String(advanceId)} not found. Previous Advance Invoice ID takes the numeric id of the advance being settled.`,
					{ itemIndex: index },
				);
			}
			handleApiErrorCore(error, this.getNode(), cfg);
		}
	}

	let result: JsonObject;
	try {
		const body = buildInvoiceTypePayload(params, cfg);
		result = await submitAsyncTask(this, `${baseUrl}/async/${cfg.endpoint}.json`, body, {
			baseUrl,
			endpoint: cfg.endpoint,
			wait: waitForCompletion,
		});
	} catch (error) {
		handleApiErrorCore(error, this.getNode(), cfg);
	}
	return settleAsyncTask(this, result, waitForCompletion, cfg, `${baseUrl}/${cfg.endpoint}`);
}

// inFakt links a correction to the original through corrected_invoice_uuid (it sets parent_id from
// it; parent_id sent directly is ignored), and takes the lines as pairs of before and after. The
// original supplies the uuid, number and date, the client and the before lines.
async function prepareCorrection(
	ctx: IExecuteFunctions,
	baseUrl: string,
	params: Record<string, unknown>,
): Promise<void> {
	const original = (await infaktRequest(ctx, {
		method: 'GET',
		url: `${baseUrl}/invoices/${pathSegment(params.parent_id)}.json`,
		json: true,
	})) as JsonObject;
	params.corrected_invoice_number = original.number;
	if (typeof original.uuid === 'string') params.corrected_invoice_uuid = original.uuid;
	if (typeof original.invoice_date === 'string') params.corrected_invoice_date = original.invoice_date;
	if (!params.client_id && typeof original.client_id === 'number') params.client_id = original.client_id;
	params.services = pairCorrectionLines(
		(original.services as Array<Record<string, unknown>> | undefined) ?? [],
		params.services as Array<Record<string, unknown>>,
	);
	delete params.parent_id;
}

// inFakt keeps the lines of a final invoice only when at least one names the advance line it
// continues (related_id); otherwise it drops them all, silently, and copies the advance's.
// Lines given without any link are linked by position to the advance's lines - the final invoice
// settles the same order - and lines past the advance's are sent as new. Lines that already name a
// related_id go as they are; no lines at all leave inFakt to take the advance's, as documented.
async function linkFinalLines(
	ctx: IExecuteFunctions,
	baseUrl: string,
	params: Record<string, unknown>,
): Promise<void> {
	const lines = params.services as Array<Record<string, unknown>> | undefined;
	if (!Array.isArray(lines) || lines.length === 0) return;
	if (lines.some((line) => line.related_id !== undefined && line.related_id !== null && line.related_id !== '')) return;
	const advance = (await infaktRequest(ctx, {
		method: 'GET',
		url: `${baseUrl}/invoices/${pathSegment(params.previous_advance_id)}.json`,
		json: true,
	})) as JsonObject;
	const advanceLines = (advance.services as Array<Record<string, unknown>> | undefined) ?? [];
	lines.forEach((line, i) => {
		const id = advanceLines[i]?.id;
		if (typeof id === 'number') line.related_id = id;
	});
}

async function executeTypedGetAsyncStatus(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
	cfg: InvoiceTypeConfig,
): Promise<JsonObject> {
	return getAsyncTaskStatus(this, index, baseUrl, cfg.endpoint, makeErrorHandler(cfg));
}

async function executeTypedGet(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
	cfg: InvoiceTypeConfig,
): Promise<JsonObject> {
	const uuid = getStringParam(this, cfg.uuidParam, index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), `${cfg.label} UUID is required.`, { itemIndex: index });
	}

	try {
		return (await infaktRequest(this, {
			method: 'GET',
			url: `${baseUrl}/${cfg.endpoint}/${pathSegment(uuid)}.json`,
			json: true,
		})) as JsonObject;
	} catch (error) {
		handleApiErrorCore(error, this.getNode(), cfg);
	}
}

async function executeTypedFind(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
	cfg: InvoiceTypeConfig,
): Promise<JsonObject[]> {
	const { returnAll, limit } = readPaging(this, index);
	// A criterion the type no longer offers - Sale Date on a fiscal report, kept in a saved workflow
	// - would be dropped and the whole list returned as if it matched. Checked before the query,
	// which n8n hands over empty once the form no longer shows it for that criterion.
	const searchBy = getStringParam(this, 'searchBy', index) || 'all';
	if (!['all', 'paid_status'].includes(searchBy) && !isOwnKey(cfg.searchByRansack, searchBy)) {
		throw new NodeOperationError(
			this.getNode(),
			`${cfg.label} cannot be searched by ${echoValue(searchBy)} - inFakt ignores that filter and would return the whole list.`,
			{ itemIndex: index },
		);
	}
	const criterion = readFindCriterion(this, index);

	const qs = buildInvoiceTypeFindQueryParams(
		{
			...criterion,
			paidStatus: getStringParam(this, 'paidStatus', index),
			limit,
			offset: getNumberParam(this, 'offset', index, 0),
			order: getStringParam(this, 'order', index) || undefined,
		},
		cfg,
	);

	return listCollection(this, `${baseUrl}/${cfg.endpoint}.json`, qs, { returnAll, limit }, makeErrorHandler(cfg));
}

async function executeTypedUpdate(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
	cfg: InvoiceTypeConfig,
): Promise<JsonObject> {
	const uuid = getStringParam(this, cfg.uuidParam, index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), `${cfg.label} UUID is required.`, { itemIndex: index });
	}

	const params = collectInvoiceTypeParams(this, index, cfg);
	// On update, line items are optional: send them only when the user supplied them (via the
	// Services JSON field), otherwise omit so the remaining fields update partially.
	if (!Array.isArray(params.services) || (params.services as unknown[]).length === 0) {
		delete (params as { services?: unknown }).services;
	} else {
		fillLineItemGrossForUpdate(params.services as UpdatableLineItem[]);
	}
	runInvoiceTypeValidations(params, this.getNode(), index, cfg, false);

	// inFakt turns a sent or paid invoice back into a draft on any update, even of the notes
	// alone, and clears its paid date (sandbox, 2026-11-05) - so the current state is read first.
	const guarded = RICH_TYPES.includes(cfg.type) && !getBoolParam(this, 'allowUpdateIssued', index);
	let current: JsonObject | undefined;
	const readCurrent = async (): Promise<JsonObject> =>
		(current ??= (await infaktRequest(this, {
			method: 'GET',
			url: `${baseUrl}/${cfg.endpoint}/${pathSegment(uuid)}.json`,
			json: true,
		})) as JsonObject);

	if (guarded) {
		let status: unknown;
		try {
			status = (await readCurrent())?.status;
		} catch (error) {
			handleApiErrorCore(error, this.getNode(), cfg);
		}
		if (status === 'sent' || status === 'paid') {
			throw new NodeOperationError(
				this.getNode(),
				`${cfg.label} ${String(current?.number ?? uuid)} is ${status}. inFakt would turn it back into a draft${status === 'paid' ? ' and clear its paid date' : ''}. Issue a correction, or turn on Allow Update of Sent or Paid Invoice.`,
				{ itemIndex: index },
			);
		}
	}

	try {
		// inFakt resets an advance's amount to 0 on any update that leaves advance_price out
		// (production, 2026-11-02), so a partial update has to carry the current amount over.
		if (cfg.type === 'advance' && params.advance_price === undefined) {
			await readCurrent();
			if (typeof current?.advance_price === 'number' && current.advance_price > 0) {
				params.advance_price = current.advance_price;
			}
		}

		// New lines for a correction pair up with the lines as they were, which the correction
		// itself keeps as its correction: false lines.
		delete params.parent_id;
		if (cfg.type === 'corrective' && Array.isArray(params.services)) {
			await readCurrent();
			const before = ((current?.services as Array<Record<string, unknown>> | undefined) ?? [])
				.filter((s) => s.correction === false)
				.sort((a, b) => Number(a.group) - Number(b.group));
			params.services = pairCorrectionLines(before, params.services as Array<Record<string, unknown>>);
			fillLineItemGrossForUpdate(params.services as UpdatableLineItem[]);
		}

		const body = buildInvoiceTypePayload(params, cfg);
		const response = (await infaktRequest(this, {
			method: 'PUT',
			url: `${baseUrl}/${cfg.endpoint}/${pathSegment(uuid)}.json`,
			qs: allowCorrectionQs(this, index),
			body,
			json: true,
		})) as JsonObject;

		return { ...response, was_updated: true };
	} catch (error) {
		handleApiErrorCore(error, this.getNode(), cfg);
	}
}

async function executeTypedDelete(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
	cfg: InvoiceTypeConfig,
): Promise<JsonObject> {
	const uuid = getStringParam(this, cfg.uuidParam, index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), `${cfg.label} UUID is required.`, { itemIndex: index });
	}

	try {
		await infaktRequest(this, {
			method: 'DELETE',
			url: `${baseUrl}/${cfg.endpoint}/${pathSegment(uuid)}.json`,
			qs: allowCorrectionQs(this, index),
			json: true,
		});
		return { deleted: true, [cfg.deleteKey]: uuid } as unknown as JsonObject;
	} catch (error) {
		handleApiErrorCore(error, this.getNode(), cfg);
	}
}

async function executeTypedGetPdf(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
	cfg: InvoiceTypeConfig,
): Promise<INodeExecutionData> {
	const uuid = getStringParam(this, cfg.uuidParam, index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), `${cfg.label} UUID is required.`, { itemIndex: index });
	}

	const qs = pickPresent({
		document_type: getStringParam(this, 'documentType', index) || 'original',
		locale: getStringParam(this, 'locale', index) || 'pl',
		...allowCorrectionQs(this, index),
	}) as IDataObject;

	try {
		const response = (await infaktRequest(this, {
			method: 'GET',
			url: `${baseUrl}/${cfg.endpoint}/${pathSegment(uuid)}/pdf.json`,
			qs,
			encoding: 'arraybuffer',
		})) as Buffer | ArrayBuffer | string;
		const buffer = Buffer.isBuffer(response) ? response : Buffer.from(response as ArrayBuffer);
		const filename = `${cfg.type}-invoice-${uuid}.pdf`;
		const binaryData = await this.helpers.prepareBinaryData(buffer, filename, 'application/pdf');
		return binaryResult({
			json: { [cfg.uuidParam]: uuid, filename, mimeType: 'application/pdf' },
			binary: { data: binaryData },
		});
	} catch (error) {
		handleApiErrorCore(error, this.getNode(), cfg);
	}
}

async function executeTypedSendEmail(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
	cfg: InvoiceTypeConfig,
): Promise<JsonObject> {
	const uuid = getStringParam(this, cfg.uuidParam, index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), `${cfg.label} UUID is required.`, { itemIndex: index });
	}

	const recipient = getStringParam(this, 'recipient', index);
	if (recipient) {
		const r = validateEmail(recipient);
		if (!r.valid) throw new NodeOperationError(this.getNode(), r.error!, { itemIndex: index });
	}

	const body = pickPresent({
		print_type: getStringParam(this, 'printType', index) || 'original',
		locale: getStringParam(this, 'locale', index) || 'pl',
		recipient,
		send_copy: getBoolParam(this, 'sendCopy', index),
	});

	let response: unknown;
	try {
		response = await infaktRequest(this, {
			method: 'POST',
			url: `${baseUrl}/${cfg.actionEndpoint ?? cfg.endpoint}/${pathSegment(uuid)}/deliver_via_email.json`,
			qs: allowCorrectionQs(this, index),
			body,
			json: true,
		});
	} catch (error) {
		handleApiErrorCore(error, this.getNode(), cfg);
	}
	// Most types answer a delivered e-mail with an empty body, which n8n would pass on as an item
	// holding "" - nothing the next node can map. Margin invoices answer { uuid, number, status }
	// instead. Give every type the same { sent, <type>Uuid } so a workflow does not have to know
	// which one it sent, keeping whatever inFakt added. Thrown outside the try, which would remap it.
	const extra = response && typeof response === 'object' ? (response as JsonObject) : {};
	if (typeof extra.status === 'string' && extra.status !== 'success') {
		const number = typeof extra.number === 'string' ? extra.number : 'the document';
		throw new NodeOperationError(
			this.getNode(),
			`inFakt did not send ${number} by e-mail (status: ${extra.status}).`,
			{ itemIndex: index },
		);
	}
	return { ...extra, sent: true, [cfg.deleteKey]: uuid } as unknown as JsonObject;
}

async function isProforma(
	ctx: IExecuteFunctions,
	baseUrl: string,
	cfg: InvoiceTypeConfig,
	uuid: string,
): Promise<boolean> {
	try {
		const invoice = (await infaktRequest(ctx, {
			method: 'GET',
			url: `${baseUrl}/${cfg.endpoint}/${pathSegment(uuid)}.json`,
			json: true,
		})) as JsonObject | null;
		return invoice?.kind === 'proforma';
	} catch {
		return false;
	}
}

async function executeTypedMarkPaid(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
	cfg: InvoiceTypeConfig,
): Promise<JsonObject> {
	const given = getStringParam(this, cfg.uuidParam, index);
	if (!given) {
		throw new NodeOperationError(this.getNode(), `${cfg.label} UUID is required.`, { itemIndex: index });
	}
	// Get and Update take the numeric id as well, but the paid route answers 404 to it (sandbox,
	// 2026-11-05), so a numeric id is first turned into the document's UUID.
	let uuid = given;
	if (/^\d+$/.test(given)) {
		try {
			const doc = (await infaktRequest(this, {
				method: 'GET',
				url: `${baseUrl}/${cfg.endpoint}/${pathSegment(given)}.json`,
				json: true,
			})) as JsonObject | null;
			if (typeof doc?.uuid === 'string' && doc.uuid) uuid = doc.uuid;
		} catch (error) {
			handleApiErrorCore(error, this.getNode(), cfg);
		}
	}

	const body = pickPresent({
		paid_date: getDateParam(this, 'paidDate', index),
		allow_correction: getBoolParam(this, 'allowCorrection', index),
	});

	// The synchronous route answers with the document (margin) or with an empty 204 (advance, correction),
	// never with a task reference, so the outcome is reported here instead.
	const route = cfg.syncMarkPaid ? `${cfg.endpoint}/${pathSegment(uuid)}` : `async/${cfg.endpoint}/${pathSegment(uuid)}`;
	const waitForCompletion =
		!cfg.syncMarkPaid && getBoolParam(this, 'waitForCompletion', index);
	let result: JsonObject;
	try {
		// submitAsyncTask hands back {} for an empty answer, and with no task reference it does not poll.
		result = await submitAsyncTask(this, `${baseUrl}/${route}/paid.json`, body, {
			baseUrl,
			endpoint: cfg.endpoint,
			wait: waitForCompletion,
			stillRunningMessage: PAID_STILL_RUNNING_MESSAGE,
		});
	} catch (error) {
		// inFakt answers 404 when asked to mark a proforma paid, which reads as if the invoice were
		// gone (sandbox, 2026-11-05). Only then is the document read, to tell the two apart.
		if (cfg.userKind && (error as JsonObject)?.httpCode === '404' && (await isProforma(this, baseUrl, cfg, uuid))) {
			throw new NodeOperationError(
				this.getNode(),
				'inFakt does not mark a proforma as paid - it answers as if the invoice did not exist. Mark Paid works on the VAT invoice.',
				{ itemIndex: index },
			);
		}
		handleApiErrorCore(error, this.getNode(), cfg);
	}
	if (cfg.syncMarkPaid) {
		// inFakt refuses with HTTP 200 and status "failure" (number is "" for an unknown uuid), so
		// the refusal never reaches the error mapper. Thrown outside the try, which would remap it.
		if (result.status === 'failure') {
			const number = typeof result.number === 'string' && result.number ? result.number : uuid;
			throw new NodeOperationError(
				this.getNode(),
				`inFakt did not mark ${number} as paid (status: failure). Check that the ${cfg.label} exists and is not cancelled.`,
				{ itemIndex: index },
			);
		}
		return { uuid, status: 'paid', ...result };
	}

	// Without the wait, a Get right after the task was queued still read the invoice as unpaid.
	// The uuid goes last: a status payload carrying invoice_uuid: null must not skip the read-back.
	return settleAsyncTask(this, { ...result, invoice_uuid: uuid }, waitForCompletion, cfg, `${baseUrl}/${cfg.endpoint}`);
}

async function executeTypedMarkAccounted(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
	cfg: InvoiceTypeConfig,
): Promise<JsonObject> {
	const uuid = getStringParam(this, cfg.uuidParam, index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), `${cfg.label} UUID is required.`, { itemIndex: index });
	}

	// Without allow_correction, a change in a closed accounting period is refused with 422.
	const allowCorrection = getBoolParam(this, 'allowCorrection', index);
	let response: JsonObject;
	try {
		response = (await infaktRequest(this, {
			method: 'PUT',
			url: `${baseUrl}/${cfg.actionEndpoint ?? cfg.endpoint}/${pathSegment(uuid)}/mark_as_accounted.json`,
			...(allowCorrection ? { qs: { allow_correction: true } } : {}),
			json: true,
		})) as JsonObject;
	} catch (error) {
		handleApiErrorCore(error, this.getNode(), cfg);
	}
	// inFakt refuses with HTTP 200, so the refusal never reaches the error mapper. Thrown outside
	// the try, which would remap it. The sandbox answered { success: false, entities: [{ status:
	// 'failure' }] } (2026-11-05); the docs describe a flat { uuid, number, status }. Both count.
	// It gives no reason; on the sandbox it refuses a paid or already accounted document.
	if (response && (response.success === false || response.status === 'failure')) {
		const entity = (Array.isArray(response.entities) ? response.entities[0] : response) as JsonObject | undefined;
		const number = typeof entity?.number === 'string' ? entity.number : 'the document';
		const status = typeof entity?.status === 'string' ? entity.status : 'failure';
		throw new NodeOperationError(
			this.getNode(),
			`inFakt did not mark ${number} as accounted (status: ${status}). inFakt refuses this for a paid invoice or one already accounted.`,
			{ itemIndex: index },
		);
	}
	return response;
}

// Mark Unpaid and Send Reminder answer { uuid, number, status } and report a refusal as HTTP 200
// with status "failure" (number is "" for an unknown uuid), so it never reaches the error mapper.
function assertActionSucceeded(
	ctx: IExecuteFunctions,
	result: JsonObject,
	uuid: string,
	what: string,
	index: number,
): void {
	if (result?.status !== 'failure') return;
	const number = typeof result.number === 'string' && result.number ? result.number : uuid;
	throw new NodeOperationError(ctx.getNode(), `inFakt did not ${what} ${number} (status: failure).`, {
		itemIndex: index,
	});
}

async function executeTypedMarkUnpaid(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
	cfg: InvoiceTypeConfig,
): Promise<JsonObject> {
	const uuid = getStringParam(this, cfg.uuidParam, index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), `${cfg.label} UUID is required.`, { itemIndex: index });
	}
	// Without allow_correction, a change in a closed accounting period is refused with 422.
	const allowCorrection = getBoolParam(this, 'allowCorrection', index);
	let result: JsonObject;
	try {
		result = (await infaktRequest(this, {
			method: 'POST',
			url: `${baseUrl}/${cfg.endpoint}/${pathSegment(uuid)}/unpaid.json`,
			...(allowCorrection ? { qs: { allow_correction: true } } : {}),
			json: true,
		})) as JsonObject;
	} catch (error) {
		handleApiErrorCore(error, this.getNode(), cfg);
	}
	// Thrown outside the try, which would remap it.
	assertActionSucceeded(this, result, uuid, 'mark as unpaid', index);
	return { uuid, ...result };
}

async function executeTypedSendReminder(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
	cfg: InvoiceTypeConfig,
): Promise<JsonObject> {
	const uuid = getStringParam(this, cfg.uuidParam, index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), `${cfg.label} UUID is required.`, { itemIndex: index });
	}
	// inFakt takes several addresses separated by commas; each one is checked.
	const recipient = getStringParam(this, 'reminderRecipient', index);
	for (const address of recipient.split(',').map((a) => a.trim()).filter(Boolean)) {
		const r = validateEmail(address);
		if (!r.valid) throw new NodeOperationError(this.getNode(), r.error!, { itemIndex: index });
	}
	const body = pickPresent({
		recipient,
		content: getStringParam(this, 'reminderContent', index),
		send_copy: getBoolParam(this, 'reminderSendCopy', index),
	});
	let result: JsonObject;
	try {
		result = (await infaktRequest(this, {
			method: 'POST',
			url: `${baseUrl}/${cfg.endpoint}/${pathSegment(uuid)}/reminder.json`,
			body,
			json: true,
		})) as JsonObject;
	} catch (error) {
		handleApiErrorCore(error, this.getNode(), cfg);
	}
	assertActionSucceeded(this, result, uuid, 'send a payment reminder for', index);
	return { uuid, ...result };
}

// Cancelling in KSeF issues a correction that zeroes the invoice and sends it to KSeF. The route
// exists only under /invoices, which is where advance and final invoices go to KSeF as well.
async function executeTypedCancelKsef(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
	cfg: InvoiceTypeConfig,
): Promise<JsonObject> {
	const uuid = getStringParam(this, cfg.uuidParam, index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), `${cfg.label} UUID is required.`, { itemIndex: index });
	}
	try {
		return (await infaktRequest(this, {
			method: 'POST',
			url: `${baseUrl}/${cfg.actionEndpoint ?? cfg.endpoint}/${pathSegment(uuid)}/cancel_ksef.json`,
			json: true,
		})) as JsonObject;
	} catch (error) {
		handleApiErrorCore(error, this.getNode(), cfg);
	}
}

async function executeTypedGetNextNumber(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
	cfg: InvoiceTypeConfig,
): Promise<JsonObject> {
	// Two shapes of the same question. Corrective, advance, final and OSS invoices and fiscal
	// reports are numbered on collections of their own - /corrective_invoices/next_number.json and
	// friends - which take no kind, because the route already says which series is meant. Everything else asks the shared
	// /invoices route and names the kind: the VAT type lets the user choose between vat and
	// proforma, which share one series, and a type with a fixed kind supplies its own.
	const endpoint = cfg.nextNumberEndpoint ?? 'invoices';
	const kind = cfg.nextNumberEndpoint
		? undefined
		: cfg.userKind
			? getStringParam(this, 'nextNumberKind', index) || cfg.nextNumberKind
			: cfg.nextNumberKind ?? getStringParam(this, 'nextNumberKind', index);

	const qs = pickPresent({
		kind,
		date: getDateParam(this, 'nextNumberDate', index),
	}) as IDataObject;

	try {
		return (await infaktRequest(this, {
			method: 'GET',
			url: `${baseUrl}/${endpoint}/next_number.json`,
			qs,
			json: true,
		})) as JsonObject;
	} catch (error) {
		handleApiErrorCore(error, this.getNode(), cfg);
	}
}

// Advance and final invoices go to KSeF through the shared /invoices/{uuid}/send_to_ksef.json
// (actionEndpoint) - /final_invoices/... answers 404. A correction is a 404 under /invoices, so it
// goes through its own collection, as the margin invoice does (not verified against KSeF: the
// test account has no KSeF integration). Sending is asynchronous: the answer carries status "sent" and no ksef_number yet.
async function executeTypedSendToKsef(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
	cfg: InvoiceTypeConfig,
): Promise<JsonObject> {
	const uuid = getStringParam(this, cfg.uuidParam, index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), `${cfg.label} UUID is required.`, { itemIndex: index });
	}

	let body: IDataObject = {};
	if (getBoolParam(this, 'informViaEmail', index)) {
		const recipient = getStringParam(this, 'ksefRecipient', index);
		if (recipient) {
			const r = validateEmail(recipient);
			if (!r.valid) throw new NodeOperationError(this.getNode(), r.error!, { itemIndex: index });
		}
		body = {
			inform_via_email: pickPresent({
				print_type: getStringParam(this, 'ksefPrintType', index) || 'original',
				locale: getStringParam(this, 'ksefLocale', index) || 'pl',
				recipient,
				send_copy: getBoolParam(this, 'ksefSendCopy', index),
			}),
		};
	}

	try {
		return (await infaktRequest(this, {
			method: 'POST',
			url: `${baseUrl}/${cfg.actionEndpoint ?? cfg.endpoint}/${pathSegment(uuid)}/send_to_ksef.json`,
			body,
			json: true,
		})) as JsonObject;
	} catch (error) {
		handleApiErrorCore(error, this.getNode(), cfg);
	}
}

async function executeTypedDownloadKsefXml(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
	cfg: InvoiceTypeConfig,
): Promise<INodeExecutionData> {
	const uuid = getStringParam(this, cfg.uuidParam, index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), `${cfg.label} UUID is required.`, { itemIndex: index });
	}

	try {
		const response = (await infaktRequest(this, {
			method: 'GET',
			url: `${baseUrl}/${cfg.endpoint}/${pathSegment(uuid)}/download_xml.json`,
			encoding: 'arraybuffer',
		})) as Buffer | ArrayBuffer;
		const buffer = Buffer.isBuffer(response) ? response : Buffer.from(response);
		const filename = `${cfg.type}-invoice-${uuid}.xml`;
		const binaryData = await this.helpers.prepareBinaryData(buffer, filename, 'application/xml');
		return binaryResult({
			json: { [cfg.uuidParam]: uuid, filename, mimeType: 'application/xml' },
			binary: { data: binaryData },
		});
	} catch (error) {
		handleApiErrorCore(error, this.getNode(), cfg);
	}
}

export async function executeInvoiceTypeOperation(
	this: IExecuteFunctions,
	invoiceType: string,
	operation: string,
	index: number,
	baseUrl: string,
): Promise<JsonObject | JsonObject[] | INodeExecutionData> {
	const cfg = getInvoiceTypeConfig(invoiceType, this.getNode(), index);
	// A type declared with no operations is one whose API contract is not published yet. Saying
	// so is the point - the alternative is an "unsupported operation" message that reads like a
	// bug in the workflow.
	if (cfg.operations.length === 0) {
		throw new NodeOperationError(
			this.getNode(),
			`Invoice type "${cfg.label}" is not yet available (pending inFakt API confirmation).`,
			{ itemIndex: index },
		);
	}
	if (!cfg.operations.includes(operation)) {
		throw new NodeOperationError(
			this.getNode(),
			`Operation "${operation}" is not supported for invoice type "${cfg.label}".`,
			{ itemIndex: index },
		);
	}
	switch (operation) {
		case 'create': return executeTypedCreate.call(this, index, baseUrl, cfg);
		case 'getAsyncStatus': return executeTypedGetAsyncStatus.call(this, index, baseUrl, cfg);
		case 'get': return executeTypedGet.call(this, index, baseUrl, cfg);
		case 'find': return executeTypedFind.call(this, index, baseUrl, cfg);
		case 'update': return executeTypedUpdate.call(this, index, baseUrl, cfg);
		case 'delete': return executeTypedDelete.call(this, index, baseUrl, cfg);
		case 'getPdf': return executeTypedGetPdf.call(this, index, baseUrl, cfg);
		case 'sendEmail': return executeTypedSendEmail.call(this, index, baseUrl, cfg);
		case 'markPaid': return executeTypedMarkPaid.call(this, index, baseUrl, cfg);
		case 'getPaidStatus': return executeTypedGetAsyncStatus.call(this, index, baseUrl, cfg);
		case 'markAccounted': return executeTypedMarkAccounted.call(this, index, baseUrl, cfg);
		case 'getNextNumber': return executeTypedGetNextNumber.call(this, index, baseUrl, cfg);
		case 'sendToKsef': return executeTypedSendToKsef.call(this, index, baseUrl, cfg);
		case 'downloadKsefXml': return executeTypedDownloadKsefXml.call(this, index, baseUrl, cfg);
		case 'markUnpaid': return executeTypedMarkUnpaid.call(this, index, baseUrl, cfg);
		case 'sendReminder': return executeTypedSendReminder.call(this, index, baseUrl, cfg);
		case 'cancelKsef': return executeTypedCancelKsef.call(this, index, baseUrl, cfg);
		// vat-only rich ops (share/quick/attachments) delegate to the base-invoice router
		default: return executeInvoiceOperation.call(this, operation, index, baseUrl);
	}
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

async function executeInvoiceOperation(
	this: IExecuteFunctions,
	operation: string,
	index: number,
	baseUrl: string,
): Promise<JsonObject | JsonObject[] | INodeExecutionData> {
	switch (operation) {
		case 'createShareLink':
			return executeCreateShareLink.call(this, index, baseUrl);
		case 'getShareLink':
			return executeGetShareLink.call(this, index, baseUrl);
		case 'prolongShareLink':
			return executeProlongShareLink.call(this, index, baseUrl);
		case 'deleteShareLink':
			return executeDeleteShareLink.call(this, index, baseUrl);
		case 'createQuickPayment':
			return executeCreateQuickPayment.call(this, index, baseUrl);
		case 'getQuickPayment':
			return executeGetQuickPayment.call(this, index, baseUrl);
		case 'deleteQuickPayment':
			return executeDeleteQuickPayment.call(this, index, baseUrl);
		case 'listAttachments':
			return executeListAttachments.call(this, index, baseUrl);
		case 'getAttachment':
			return executeGetAttachment.call(this, index, baseUrl);
		default:
			throw new NodeOperationError(this.getNode(), `Unknown invoice operation: ${operation}`, {
				itemIndex: index,
			});
	}
}
