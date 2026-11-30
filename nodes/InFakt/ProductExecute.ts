import type { IExecuteFunctions, JsonObject } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import {
	PRODUCT_FIELDS,
	PRODUCT_TAX_SYMBOL_UNFILTERABLE,
	buildProductPayload,
	buildProductFindQueryParams,
	buildProductDeleteOutput,
} from './mappers';
import { makeErrorHandler, type ApiErrorHandler } from './errors';
import { infaktRequest, pathSegment } from './http';
import { getStringParam, getBoolParam } from './params';
import { listCollection, readFindCriterion, readPaging } from './list';
import { echoValue } from './masking';

// Products live under the dedicated /products endpoint.
// Envelope: { product }. Synchronous CRUD — no async operations.
const ENDPOINT = 'products';

export const handleApiError: ApiErrorHandler = makeErrorHandler({
	entityLabel: 'Product',
	scopes: 'api:invoices:read, api:invoices:write',
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function collectProductParams(ctx: IExecuteFunctions, index: number): Record<string, unknown> {
	const params: Record<string, unknown> = {};
	for (const field of PRODUCT_FIELDS) {
		const raw = ctx.getNodeParameter(field, index, '') as unknown;
		// An ID from /vat_exemptions.json. inFakt stores anything else - the legal basis written out
		// as text, say - as 0 and says nothing, so the product ends up with no reason at all.
		if (field === 'vat_exemption_reason') {
			const text = String(raw ?? '').trim();
			if (text === '' || text === '0') continue;
			if (!/^\d+$/.test(text)) {
				throw new NodeOperationError(
					ctx.getNode(),
					`VAT Exemption Reason ID must be the numeric ID of an entry from Dictionary > VAT Exemption Reasons, not ${echoValue(text)}.`,
					{ itemIndex: index },
				);
			}
			params[field] = Number(text);
			continue;
		}
		if (typeof raw === 'string') {
			const trimmed = raw.trim();
			if (trimmed) params[field] = trimmed;
		} else if (raw !== undefined && raw !== null && raw !== 0) {
			params[field] = raw;
		}
	}
	return params;
}

// ---------------------------------------------------------------------------
// Per-operation executors
// ---------------------------------------------------------------------------

async function executeCreate(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const name = getStringParam(this, 'name', index);
	if (!name) {
		throw new NodeOperationError(this.getNode(), 'Name is required.', { itemIndex: index });
	}

	const params = collectProductParams(this, index);

	const body = buildProductPayload(params);

	try {
		const response = (await infaktRequest(this, {
			method: 'POST',
			url: `${baseUrl}/${ENDPOINT}.json`,
			body,
			json: true,
		})) as JsonObject;

		return { ...response, was_created: true };
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeGet(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const uuid = getStringParam(this, 'productUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Product UUID is required.', { itemIndex: index });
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
	const { searchBy, query } = readFindCriterion(this, index);

	if (searchBy === 'tax_symbol' && PRODUCT_TAX_SYMBOL_UNFILTERABLE.includes(query.toLowerCase())) {
		throw new NodeOperationError(
			this.getNode(),
			`inFakt offers no product filter for the tax symbol ${echoValue(query)}.`,
			{
				itemIndex: index,
				description:
					'Search by All and filter the results in the workflow instead - filtering on this symbol would answer with nothing rather than with an error.',
			},
		);
	}

	const qs = buildProductFindQueryParams({
		searchBy,
		query,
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
	const uuid = getStringParam(this, 'productUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Product UUID is required.', { itemIndex: index });
	}

	const params = collectProductParams(this, index);
	if (getBoolParam(this, 'removeDiscount', index, false)) params.discount = 0;

	try {
		// inFakt resets a product's discount to 0 on any update that leaves it out, while every
		// other field keeps its value (sandbox, 2026-11-05) - so the current discount is carried over.
		if (params.discount === undefined) {
			const current = (await infaktRequest(this, {
				method: 'GET',
				url: `${baseUrl}/${ENDPOINT}/${pathSegment(uuid)}.json`,
				json: true,
			})) as JsonObject;
			const discount = Number(current?.discount);
			if (Number.isFinite(discount) && discount > 0) params.discount = discount;
		}

		const body = buildProductPayload(params);
		const response = (await infaktRequest(this, {
			method: 'PUT',
			url: `${baseUrl}/${ENDPOINT}/${pathSegment(uuid)}.json`,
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
	const uuid = getStringParam(this, 'productUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Product UUID is required.', { itemIndex: index });
	}

	try {
		await infaktRequest(this, {
			method: 'DELETE',
			url: `${baseUrl}/${ENDPOINT}/${pathSegment(uuid)}.json`,
			json: true,
		});
		return buildProductDeleteOutput(uuid) as unknown as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

export async function executeProductOperation(
	this: IExecuteFunctions,
	operation: string,
	index: number,
	baseUrl: string,
): Promise<JsonObject | JsonObject[]> {
	switch (operation) {
		case 'create':
			return executeCreate.call(this, index, baseUrl);
		case 'get':
			return executeGet.call(this, index, baseUrl);
		case 'find':
			return executeFind.call(this, index, baseUrl);
		case 'update':
			return executeUpdate.call(this, index, baseUrl);
		case 'delete':
			return executeDelete.call(this, index, baseUrl);
		default:
			throw new NodeOperationError(this.getNode(), `Unknown product operation: ${operation}`, {
				itemIndex: index,
			});
	}
}
