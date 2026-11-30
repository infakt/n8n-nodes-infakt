import type { IDataObject, IExecuteFunctions, INode, INodeExecutionData, JsonObject } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import {
	INTERNAL_EVIDENCE_FIELDS,
	buildInternalEvidenceDeleteOutput,
	buildInternalEvidenceFindQueryParams,
	buildInternalEvidencePayload,
	pickPresent,
} from './mappers';
import { makeErrorHandler, type ApiErrorHandler } from './errors';
import { infaktRequest, pathSegment } from './http';
import { binaryResult } from './binaryResult';
import { allowCorrectionQs, DATE_FIELDS, getBoolParam, getDateParam, getStringParam, toIsoDate } from './params';
import { listCollection, readFindCriterion, readPaging } from './list';
import { getAsyncTaskStatus, settleAsyncTask, submitAsyncTask } from './asyncTask';

// inFakt internal evidences (dowody wewnętrzne) live under the dedicated
// /internal_evidences endpoint. Envelope: { internal_evidence }. Numbering uses DW series.
// No client / payment / email / mark_paid / mark_accounted operations exist for this resource.
const ENDPOINT = 'internal_evidences';

const INTERNAL_EVIDENCE_ERR_OPTS = {
	entityLabel: 'Internal Evidence',
	scopes: 'api:invoices:read, api:invoices:write',
};

export const handleApiError: ApiErrorHandler = makeErrorHandler(INTERNAL_EVIDENCE_ERR_OPTS);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function collectInternalEvidenceParams(ctx: IExecuteFunctions, index: number): Record<string, unknown> {
	const params: Record<string, unknown> = {};
	for (const field of INTERNAL_EVIDENCE_FIELDS) {
		const raw = ctx.getNodeParameter(field, index, '') as unknown;
		if (field === 'check_duplicate_number') {
			if (raw === true) params[field] = true;
			continue;
		}
		if (field === 'quantity' || field === 'unit_price' || field === 'total_price') {
			const n = typeof raw === 'number' ? raw : Number(raw);
			if (n && n > 0) params[field] = n;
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
	return params;
}

function runInternalEvidenceValidations(
	params: Record<string, unknown>,
	node: INode,
	itemIndex: number,
	requireAll: boolean,
): void {
	if (requireAll) {
		if (!params.classification_symbol) {
			throw new NodeOperationError(node, 'Classification Symbol is required for internal evidences.', { itemIndex });
		}
		if (!params.service_name) {
			throw new NodeOperationError(node, 'Service Name (description) is required for internal evidences.', { itemIndex });
		}
		if (!params.unit_price && !params.total_price) {
			throw new NodeOperationError(node, 'Either Unit Price or Total Price is required.', { itemIndex });
		}
	}
}

// inFakt keeps quantity, unit_price and total_price as given and derives neither price from the
// other: an evidence created with a unit price alone has a total of zero. On Create the node
// fills in whichever is missing. Not on Update - there the stored quantity is unknown, so a
// derived figure could be wrong; the caller sends both when changing the amount. A total that
// does not divide by the quantity has no whole-grosz unit price: rounding one made a document
// whose figures did not add up, so the caller is asked for the unit price instead.
function completeInternalEvidenceAmount(
	params: Record<string, unknown>,
	node: INode,
	itemIndex: number,
): Record<string, unknown> {
	const quantity = (params.quantity as number | undefined) ?? 1;
	const out: Record<string, unknown> = { ...params, quantity };
	if (params.unit_price && !params.total_price) {
		out.total_price = Math.round((params.unit_price as number) * quantity);
	} else if (params.total_price && !params.unit_price) {
		const total = params.total_price as number;
		if (total % quantity !== 0) {
			throw new NodeOperationError(
				node,
				`Total Price ${total} does not divide into ${quantity} equal whole grosze. Give the Unit Price as well.`,
				{ itemIndex },
			);
		}
		out.unit_price = total / quantity;
	}
	return out;
}

// ---------------------------------------------------------------------------
// Per-operation executors
// ---------------------------------------------------------------------------

async function executeCreate(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const collected = collectInternalEvidenceParams(this, index);
	runInternalEvidenceValidations(collected, this.getNode(), index, true);
	const params = completeInternalEvidenceAmount(collected, this.getNode(), index);

	const body = buildInternalEvidencePayload(params);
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
	return settleAsyncTask(this, result, waitForCompletion, INTERNAL_EVIDENCE_ERR_OPTS, `${baseUrl}/${ENDPOINT}`);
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
	const uuid = getStringParam(this, 'internalEvidenceUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Internal Evidence UUID is required.', { itemIndex: index });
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
	const qs = buildInternalEvidenceFindQueryParams({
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
	const uuid = getStringParam(this, 'internalEvidenceUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Internal Evidence UUID is required.', { itemIndex: index });
	}

	const params = collectInternalEvidenceParams(this, index);
	runInternalEvidenceValidations(params, this.getNode(), index, false);

	const body = buildInternalEvidencePayload(params);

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
	const uuid = getStringParam(this, 'internalEvidenceUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Internal Evidence UUID is required.', { itemIndex: index });
	}

	try {
		await infaktRequest(this, {
			method: 'DELETE',
			url: `${baseUrl}/${ENDPOINT}/${pathSegment(uuid)}.json`,
			qs: allowCorrectionQs(this, index),
			json: true,
		});
		return buildInternalEvidenceDeleteOutput(uuid) as unknown as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeGetPdf(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<INodeExecutionData> {
	const uuid = getStringParam(this, 'internalEvidenceUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Internal Evidence UUID is required.', { itemIndex: index });
	}

	const qs = pickPresent({
		document_type: getStringParam(this, 'documentType', index) || 'original',
		locale: getStringParam(this, 'locale', index) || 'pl',
		...allowCorrectionQs(this, index),
	}) as IDataObject;

	try {
		const response = (await infaktRequest(this, {
			method: 'GET',
			url: `${baseUrl}/${ENDPOINT}/${pathSegment(uuid)}/pdf.json`,
			qs,
			encoding: 'arraybuffer',
		})) as Buffer | ArrayBuffer | string;
		const buffer = Buffer.isBuffer(response) ? response : Buffer.from(response as ArrayBuffer);
		const filename = `internal-evidence-${uuid}.pdf`;
		const binaryData = await this.helpers.prepareBinaryData(buffer, filename, 'application/pdf');
		return binaryResult({
			json: { internalEvidenceUuid: uuid, filename, mimeType: 'application/pdf' },
			binary: { data: binaryData },
		});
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

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

export async function executeInternalEvidenceOperation(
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
		case 'getPdf':
			return executeGetPdf.call(this, index, baseUrl);
		case 'getNextNumber':
			return executeGetNextNumber.call(this, index, baseUrl);
		default:
			throw new NodeOperationError(this.getNode(), `Unknown internal evidence operation: ${operation}`, {
				itemIndex: index,
			});
	}
}

export { runInternalEvidenceValidations };
