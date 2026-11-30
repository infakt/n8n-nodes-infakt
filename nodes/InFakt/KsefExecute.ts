import type { IExecuteFunctions, INodeExecutionData, JsonObject } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { infaktRequest, infaktRequestAllPages, KsefRateLimitError, pathSegment } from './http';
import { makeErrorHandler, type ApiErrorHandler } from './errors';
import { binaryResult } from './binaryResult';
import { getDateParam, getStringParam } from './params';
import { readPaging } from './list';

// KSeF 2.0. The 1.0 routes under /ksef answer 410 Gone - "API KSeF 1.0 zostało wyłączone".
const KSEF2 = 'ksef2';

// The import listings take between 10 and 250 records a page. The largest page spends the fewest
// of the six requests an hour; the smallest is what a lower Limit is fetched with, then cut down.
const IMPORT_PAGE_SIZE = 250;
const IMPORT_MIN_PAGE = 10;

export const handleApiError: ApiErrorHandler = makeErrorHandler({
	entityLabel: 'KSeF Document',
	scopes: 'api:invoices:read, api:invoices:write',
});

async function executeCheckIntegration(this: IExecuteFunctions, _index: number, baseUrl: string): Promise<JsonObject> {
	try {
		return (await infaktRequest(this, {
			method: 'GET',
			url: `${baseUrl}/${KSEF2}/integration.json`,
			json: true,
		})) as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeImport(
	this: IExecuteFunctions,
	kind: 'incomes' | 'costs',
	index: number,
	baseUrl: string,
): Promise<JsonObject[]> {
	const { returnAll, limit } = readPaging(this, index);
	const dateFrom = getDateParam(this, 'dateFrom', index);
	const dateTo = getDateParam(this, 'dateTo', index);
	// Checked here, before the request is counted against the six an hour: inFakt would only answer
	// a missing bound with a validation error. The form marks both required, so this catches an
	// expression that came out empty.
	if (!dateFrom || !dateTo) {
		throw new NodeOperationError(
			this.getNode(),
			'Invoice Date From and Invoice Date To are both required - inFakt lists KSeF invoices for a date range only.',
			{ itemIndex: index },
		);
	}
	const qs = {
		'q[invoice_date_gteq]': dateFrom,
		'q[invoice_date_lteq]': dateTo,
		order: getStringParam(this, 'order', index) || 'Desc',
	};
	try {
		const entities = await infaktRequestAllPages(
			this,
			{ method: 'GET', url: `${baseUrl}/${KSEF2}/import/${kind}.json`, qs, json: true },
			{ returnAll, limit: Math.max(limit, IMPORT_MIN_PAGE), pageSize: IMPORT_PAGE_SIZE, ksef: true },
		);
		return returnAll ? entities : entities.slice(0, limit);
	} catch (error) {
		if (error instanceof KsefRateLimitError) {
			throw new NodeOperationError(this.getNode(), error.message, { itemIndex: index });
		}
		handleApiError(error, this.getNode());
	}
}

async function executeImportByNumber(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject | INodeExecutionData> {
	const ksefNumber = getStringParam(this, 'ksefNumber', index);
	if (!ksefNumber) {
		throw new NodeOperationError(this.getNode(), 'KSeF Number is required.', { itemIndex: index });
	}
	const fileFormat = getStringParam(this, 'fileFormat', index) || 'xml';
	const url = `${baseUrl}/${KSEF2}/import/${pathSegment(ksefNumber)}.json`;
	try {
		if (fileFormat === 'pdf') {
			const response = (await infaktRequest(this, {
				method: 'GET',
				url,
				qs: { file_format: 'pdf' },
				encoding: 'arraybuffer',
			})) as Buffer | ArrayBuffer;
			const buffer = Buffer.isBuffer(response) ? response : Buffer.from(response);
			const filename = `${ksefNumber}.pdf`;
			const binaryData = await this.helpers.prepareBinaryData(buffer, filename, 'application/pdf');
			return binaryResult({
				json: { ksefNumber, fileFormat, filename },
				binary: { data: binaryData },
			});
		}
		// XML and HTML are text bodies - json: false keeps them as the raw string whatever the
		// content type says.
		const raw = await infaktRequest(this, { method: 'GET', url, qs: { file_format: fileFormat }, json: false });
		const content = typeof raw === 'string' ? raw : JSON.stringify(raw);
		return { ksefNumber, fileFormat, content };
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeGetDocumentStatus(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const uuid = getStringParam(this, 'documentUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Document UUID is required.', { itemIndex: index });
	}
	try {
		return (await infaktRequest(this, {
			method: 'GET',
			url: `${baseUrl}/${KSEF2}/documents/${pathSegment(uuid)}/status.json`,
			json: true,
		})) as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

// inFakt answers 207 with one entry per document, each with its own status - a document it
// refuses ("rejected") does not fail the request. The entries are returned as they are, so a
// workflow can branch on each document's status.
async function executeSendBatch(this: IExecuteFunctions, index: number, baseUrl: string): Promise<JsonObject> {
	const uuids = getStringParam(this, 'uuids', index)
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);
	if (uuids.length === 0) {
		throw new NodeOperationError(this.getNode(), 'Provide at least one document UUID (comma-separated).', {
			itemIndex: index,
		});
	}
	try {
		return (await infaktRequest(this, {
			method: 'POST',
			url: `${baseUrl}/${KSEF2}/documents/send.json`,
			body: { uuids },
			json: true,
		})) as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

export async function executeKsefOperation(
	this: IExecuteFunctions,
	operation: string,
	index: number,
	baseUrl: string,
): Promise<JsonObject | JsonObject[] | INodeExecutionData> {
	switch (operation) {
		case 'checkIntegration':
			return executeCheckIntegration.call(this, index, baseUrl);
		case 'importIncomes':
			return executeImport.call(this, 'incomes', index, baseUrl);
		case 'importCosts':
			return executeImport.call(this, 'costs', index, baseUrl);
		case 'importByNumber':
			return executeImportByNumber.call(this, index, baseUrl);
		case 'getDocumentStatus':
			return executeGetDocumentStatus.call(this, index, baseUrl);
		case 'sendBatch':
			return executeSendBatch.call(this, index, baseUrl);
		default:
			throw new NodeOperationError(this.getNode(), `Unknown ksef operation: ${operation}`, {
				itemIndex: index,
			});
	}
}
