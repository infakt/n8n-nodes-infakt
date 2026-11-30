import type { IDataObject, IExecuteFunctions, INode, INodeExecutionData, JsonObject } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { validateGroszeAmount } from './validators';
import { fieldLabel } from './fieldLabels';
import {
	INTERNAL_INVOICE_FIELDS,
	INTERNAL_SERVICE_FIELDS,
	buildInternalInvoiceDeleteOutput,
	buildInternalInvoiceFindQueryParams,
	buildInternalInvoicePayload,
	pickPresent,
} from './mappers';
import { makeErrorHandler, type ApiErrorHandler } from './errors';
import { infaktRequest, pathSegment } from './http';
import { allowCorrectionQs, asTrimmedString, DATE_FIELDS, getBoolParam, getDateParam, getStringParam, toIsoDate } from './params';
import { listCollection, readFindCriterion, readPaging } from './list';
import { getAsyncTaskStatus, settleAsyncTask, submitAsyncTask } from './asyncTask';
import { echoValue } from './masking';

// inFakt internal invoices live under the dedicated /internal_invoices endpoint.
// Envelope: { internal_invoice }. Numbering uses FW series.
// No client / payment / email / PDF operations exist for this resource.
const ENDPOINT = 'internal_invoices';

const ALLOWED_TRANSACTION_KIND_SYMBOLS = [
	'free_transfer_of_goods',
	'nonaccounting_sales',
	'inventory_for_vat',
	'refund_cash_register_tax_relief',
	'car_purchase_from_eu',
];

const INTERNAL_INVOICE_ERR_OPTS = {
	entityLabel: 'Internal Invoice',
	scopes: 'api:invoices:read, api:invoices:write',
};

export const handleApiError: ApiErrorHandler = makeErrorHandler(INTERNAL_INVOICE_ERR_OPTS);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface InternalServiceInput {
	tax_symbol?: string;
	net_price?: number;
	gross_price?: number;
	unit_net_price?: number;   // refused by inFakt - only read to explain the refusal
}

interface InternalServicesCollection {
	item?: InternalServiceInput[];
}

function collectServices(ctx: IExecuteFunctions, index: number): InternalServiceInput[] {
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
		return parsed as InternalServiceInput[];
	}
	const raw = ctx.getNodeParameter('services', index, { item: [] }) as InternalServicesCollection;
	const items = Array.isArray(raw?.item) ? raw.item : [];
	return items.map((item) => {
		const out: InternalServiceInput = {};
		for (const field of INTERNAL_SERVICE_FIELDS) {
			const v = (item as Record<string, unknown>)[field];
			if (v !== undefined && v !== null && v !== '' && v !== 0) {
				(out as Record<string, unknown>)[field] = v;
			}
		}
		return out;
	});
}

function collectInternalInvoiceParams(ctx: IExecuteFunctions, index: number): Record<string, unknown> {
	const params: Record<string, unknown> = {};
	for (const field of INTERNAL_INVOICE_FIELDS) {
		const raw = ctx.getNodeParameter(field, index, '') as unknown;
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
	params.services = collectServices(ctx, index);
	return params;
}

function runInternalInvoiceValidations(
	params: Record<string, unknown>,
	node: INode,
	itemIndex: number,
	requireServices: boolean,
): void {
	if (params.transaction_kind_symbol) {
		const symbol = params.transaction_kind_symbol as string;
		if (!ALLOWED_TRANSACTION_KIND_SYMBOLS.includes(symbol)) {
			throw new NodeOperationError(
				node,
				`Invalid ${fieldLabel('transaction_kind_symbol')} ${echoValue(symbol)}. Allowed values: ${ALLOWED_TRANSACTION_KIND_SYMBOLS.join(', ')}.`,
				{ itemIndex },
			);
		}
	}

	const lines = (params.services as InternalServiceInput[] | undefined) ?? [];
	lines.forEach((s, i) => {
		for (const field of ['net_price', 'gross_price'] as const) {
			const r = validateGroszeAmount(s[field], fieldLabel(field));
			if (!r.valid) throw new NodeOperationError(node, `Service #${i + 1}: ${r.error}`, { itemIndex });
		}
	});

	if (requireServices) {
		if (!params.transaction_kind_symbol) {
			throw new NodeOperationError(node, 'Transaction Kind is required for internal invoices.', { itemIndex });
		}

		const services = params.services as InternalServiceInput[] | undefined;
		if (!services || services.length === 0) {
			throw new NodeOperationError(node, 'At least one service (line item) is required.', { itemIndex });
		}
		const isSet = (v: unknown) => v !== undefined && v !== null && v !== '' && Number(v) !== 0;
		services.forEach((s, i) => {
			if (!s.tax_symbol) {
				throw new NodeOperationError(node, `Service #${i + 1}: ${fieldLabel('tax_symbol')} is required.`, { itemIndex });
			}
			if (!isSet(s.net_price) && !isSet(s.gross_price)) {
				// Name the field people reach for first: the endpoint refuses a unit price with
				// "Cena netto musi być różna od zera", which says neither which line nor why.
				const hint = isSet(s.unit_net_price)
					? ` ${fieldLabel('unit_net_price')} is not accepted on an internal invoice line - give the value of the line instead.`
					: '';
				throw new NodeOperationError(
					node,
					`Service #${i + 1}: either ${fieldLabel('net_price')} or ${fieldLabel('gross_price')} must be provided - the value of the whole line.${hint}`,
					{ itemIndex },
				);
			}
		});
	}
}

// ---------------------------------------------------------------------------
// Per-operation executors
// ---------------------------------------------------------------------------

async function executeCreate(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const params = collectInternalInvoiceParams(this, index);
	runInternalInvoiceValidations(params, this.getNode(), index, true);

	const body = buildInternalInvoicePayload(params);
	const waitForCompletion = getBoolParam(this, 'waitForCompletion', index);

	let result: JsonObject;
	try {
		result = await submitAsyncTask(this, `${baseUrl}/async/${ENDPOINT}.json`, body, {
			baseUrl,
			endpoint: ENDPOINT,
			wait: waitForCompletion,
		});
	} catch (error) {
		handleApiError(error, this.getNode());
	}
	return settleAsyncTask(this, result, waitForCompletion, INTERNAL_INVOICE_ERR_OPTS, `${baseUrl}/${ENDPOINT}`);
}

async function executeGetAsyncStatus(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	return getAsyncTaskStatus(this, index, baseUrl, ENDPOINT, handleApiError);
}

async function executeGet(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const uuid = getStringParam(this, 'internalInvoiceUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Internal Invoice UUID is required.', { itemIndex: index });
	}

	try {
		return (await infaktRequest(this, {
			method: 'GET',
			url: `${baseUrl}/${ENDPOINT}/${pathSegment(uuid)}.json`,
			json: true,
		})) as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeFind(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject[]> {
	const { returnAll, limit } = readPaging(this, index);
	const qs = buildInternalInvoiceFindQueryParams({
		...readFindCriterion(this, index),
		limit,
		offset: 0,
		order: getStringParam(this, 'order', index) || undefined,
	});

	return listCollection(this, `${baseUrl}/${ENDPOINT}.json`, qs, { returnAll, limit }, handleApiError);
}

async function executeUpdate(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const uuid = getStringParam(this, 'internalInvoiceUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Internal Invoice UUID is required.', { itemIndex: index });
	}

	const params = collectInternalInvoiceParams(this, index);
	delete (params as { services?: unknown }).services;
	runInternalInvoiceValidations(params, this.getNode(), index, false);

	const body = buildInternalInvoicePayload(params);

	try {
		const response = (await infaktRequest(this, {
			method: 'PUT',
			url: `${baseUrl}/${ENDPOINT}/${pathSegment(uuid)}.json`,
			qs: allowCorrectionQs(this, index),
			body,
			json: true,
		})) as JsonObject;

		return { ...response, was_updated: true };
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeDelete(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const uuid = getStringParam(this, 'internalInvoiceUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Internal Invoice UUID is required.', { itemIndex: index });
	}

	try {
		await infaktRequest(this, {
			method: 'DELETE',
			url: `${baseUrl}/${ENDPOINT}/${pathSegment(uuid)}.json`,
			qs: allowCorrectionQs(this, index),
			json: true,
		});
		return buildInternalInvoiceDeleteOutput(uuid) as unknown as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeGetNextNumber(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const qs = pickPresent({
		date: getDateParam(this, 'nextNumberDate', index),
	}) as IDataObject;

	try {
		return (await infaktRequest(this, {
			method: 'GET',
			url: `${baseUrl}/${ENDPOINT}/next_number.json`,
			qs,
			json: true,
		})) as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeMarkAccounted(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const uuid = getStringParam(this, 'internalInvoiceUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Internal Invoice UUID is required.', { itemIndex: index });
	}

	try {
		return (await infaktRequest(this, {
			method: 'PUT',
			url: `${baseUrl}/${ENDPOINT}/${pathSegment(uuid)}/mark_as_accounted.json`,
			qs: allowCorrectionQs(this, index),
			json: true,
		})) as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

export async function executeInternalInvoiceOperation(
	this: IExecuteFunctions,
	operation: string,
	index: number,
	baseUrl: string,
): Promise<JsonObject | JsonObject[] | INodeExecutionData> {
	switch (operation) {
		case 'create':
			return executeCreate.call(this, index, baseUrl);
		case 'getAsyncStatus':
			return executeGetAsyncStatus.call(this, index, baseUrl);
		case 'get':
			return executeGet.call(this, index, baseUrl);
		case 'find':
			return executeFind.call(this, index, baseUrl);
		case 'update':
			return executeUpdate.call(this, index, baseUrl);
		case 'delete':
			return executeDelete.call(this, index, baseUrl);
		case 'getNextNumber':
			return executeGetNextNumber.call(this, index, baseUrl);
		case 'markAccounted':
			return executeMarkAccounted.call(this, index, baseUrl);
		default:
			throw new NodeOperationError(this.getNode(), `Unknown internal invoice operation: ${operation}`, {
				itemIndex: index,
			});
	}
}

export { runInternalInvoiceValidations };
