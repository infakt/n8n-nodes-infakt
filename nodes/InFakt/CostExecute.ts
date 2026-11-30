import type { IDataObject, IExecuteFunctions, INodeExecutionData, JsonObject } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { infaktRequest, pathSegment, USER_AGENT } from './http';
import { makeErrorHandler, type ApiErrorHandler } from './errors';
import { buildMultipartFormData } from './multipart';
import { binaryResult } from './binaryResult';
import { getStringParam } from './params';
import { listCollection, readPaging } from './list';
import { buildCostListQuery } from './costFilters';

// Costs live under /documents/costs. Scope: api:costs:read / api:costs:write.
const ENDPOINT = 'documents/costs';

// A file moves more bytes than an API call; it gets longer than the default 30 s.
const FILE_TIMEOUT_MS = 120_000;

// inFakt takes the scanned document under this multipart field and nothing else. Any other
// name - and an empty body - is answered 201 with { entities: [] }, so a wrong field looks
// like success unless the response is checked (see executeUpload). Sandbox-verified.
const UPLOAD_FILE_FIELD = 'uploads[]';

export const handleApiError: ApiErrorHandler = makeErrorHandler({
	entityLabel: 'Cost',
	scopes: 'api:costs:read, api:costs:write',
});

async function executeGet(this: IExecuteFunctions, index: number, baseUrl: string): Promise<JsonObject> {
	const uuid = getStringParam(this, 'costUuid', index);
	if (!uuid) {
		throw new NodeOperationError(this.getNode(), 'Cost UUID is required.', { itemIndex: index });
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

async function executeList(this: IExecuteFunctions, index: number, baseUrl: string): Promise<JsonObject[]> {
	const { returnAll, limit } = readPaging(this, index);
	const order = getStringParam(this, 'order', index);
	const filters = (this.getNodeParameter('filters', index, {}) ?? {}) as Record<string, unknown>;
	let qs: IDataObject;
	try {
		qs = buildCostListQuery(filters);
	} catch (error) {
		throw new NodeOperationError(this.getNode(), (error as Error).message, { itemIndex: index });
	}
	if (order) qs.order = order;
	// The _in filters are lists, which inFakt reads as q[currency_in][]=EUR&q[currency_in][]=USD.
	return listCollection(this, `${baseUrl}/${ENDPOINT}.json`, qs, { returnAll, limit }, handleApiError, {
		arrayFormat: 'brackets',
	});
}

async function executeUpload(this: IExecuteFunctions, index: number, baseUrl: string): Promise<JsonObject> {
	const binaryPropertyName = getStringParam(this, 'binaryPropertyName', index) || 'data';
	const binary = this.helpers.assertBinaryData(index, binaryPropertyName);
	const buffer = await this.helpers.getBinaryDataBuffer(index, binaryPropertyName);
	const filename = getStringParam(this, 'fileName', index) || binary.fileName || 'cost';
	const mimeType = binary.mimeType || 'application/octet-stream';

	const { body, contentType } = buildMultipartFormData(UPLOAD_FILE_FIELD, filename, mimeType, buffer);

	let response: JsonObject;
	try {
		const raw = await infaktRequest(this, {
			method: 'POST',
			url: `${baseUrl}/${ENDPOINT}/upload.json`,
			body,
			headers: { 'Content-Type': contentType },
			timeout: FILE_TIMEOUT_MS,
		});
		response = (typeof raw === 'string' ? JSON.parse(raw) : raw) as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode());
	}

	// Checked outside the try: every HTTP call above succeeded, and handleApiError would only
	// blur a message that is ours. The upload answers one entity per file it took.
	const accepted = ((response.entities ?? []) as JsonObject[])[0];
	if (!accepted) {
		// The file name is not quoted - it often carries a person's or a company's name.
		throw new NodeOperationError(this.getNode(), 'inFakt accepted no file from the upload.', {
			itemIndex: index,
			description: 'The upload answered with an empty list, so no cost document was created.',
		});
	}
	if (accepted.success !== true) {
		throw new NodeOperationError(this.getNode(), 'inFakt refused the uploaded file.', {
			itemIndex: index,
		});
	}
	// The new document is a document_scan; its uuid is what Get and Download File take.
	return { ...accepted, uuid: accepted.document_scan_uuid, was_created: true };
}

/**
 * file_url comes from the API response and goes out without the key. It is still a request this
 * n8n makes, so a tampered response must not point it at the instance's own network (for example
 * the cloud metadata address 169.254.169.254) and land the answer in the binary output: https
 * only, a public host name, no IP address, no credentials in the link.
 */
function parseUrl(raw: unknown): URL | undefined {
	try {
		return new URL(String(raw));
	} catch {
		return undefined;
	}
}

function assertFileUrl(raw: unknown): string {
	const url = parseUrl(raw);
	if (!url) throw new Error('inFakt returned a file link that is not a valid URL.');
	const host = url.hostname.toLowerCase();
	const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[');
	const isLocal = !host.includes('.') || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal');
	if (url.protocol !== 'https:' || isIp || isLocal || url.username || url.password) {
		throw new Error('inFakt returned a file link outside public https storage; the file was not fetched.');
	}
	return url.toString();
}

// A storage link may answer with a redirect. Followed by the helper, it would take the request
// to wherever the redirect points, past the check above - so every hop is checked the same way.
const MAX_FILE_REDIRECTS = 3;

type FileResponse = { body: Buffer | ArrayBuffer; headers: Record<string, string | undefined>; statusCode?: number };

async function fetchFile(ctx: IExecuteFunctions, raw: unknown): Promise<FileResponse> {
	let url = assertFileUrl(raw);
	for (let hop = 0; ; hop++) {
		const response = (await ctx.helpers.httpRequest({
			method: 'GET',
			url,
			encoding: 'arraybuffer',
			// Only the client name - the file host must never see the inFakt API key.
			headers: { 'User-Agent': USER_AGENT },
			returnFullResponse: true,
			timeout: FILE_TIMEOUT_MS,
			disableFollowRedirect: true,
			ignoreHttpStatusErrors: true,
		})) as FileResponse;
		const status = response.statusCode ?? 200;
		if (status >= 300 && status < 400) {
			const location = response.headers.location;
			if (!location || hop >= MAX_FILE_REDIRECTS) {
				throw new Error('The file host kept redirecting; the file was not fetched.');
			}
			url = assertFileUrl(new URL(location, url).toString());
			continue;
		}
		if (status >= 400) throw new Error(`The file host answered ${status}; the file was not fetched.`);
		return response;
	}
}

async function executeDownloadFile(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<INodeExecutionData> {
	const cost = await executeGet.call(this, index, baseUrl);
	const attachments = (cost.attachments ?? []) as JsonObject[];
	if (attachments.length === 0) {
		throw new NodeOperationError(this.getNode(), `Cost ${String(cost.uuid)} has no file attached.`, {
			itemIndex: index,
		});
	}

	const binary: NonNullable<INodeExecutionData['binary']> = {};
	const files: string[] = [];
	for (const [i, attachment] of attachments.entries()) {
		const fileName = String(attachment.file_name ?? `cost-${i + 1}`);
		// file_url is a pre-signed link to inFakt's file storage. It goes out through the plain
		// helper on purpose: the authenticated one would hand the inFakt API key to that host.
		let response: FileResponse;
		try {
			response = await fetchFile(this, attachment.file_url);
		} catch (error) {
			throw new NodeOperationError(this.getNode(), (error as Error).message, { itemIndex: index });
		}
		const buffer = Buffer.isBuffer(response.body) ? response.body : Buffer.from(response.body);
		const mimeType = response.headers['content-type'] ?? 'application/octet-stream';
		binary[i === 0 ? 'data' : `data_${i}`] = await this.helpers.prepareBinaryData(buffer, fileName, mimeType);
		files.push(fileName);
	}
	return binaryResult({ json: { uuid: cost.uuid, files }, binary });
}

export async function executeCostOperation(
	this: IExecuteFunctions,
	operation: string,
	index: number,
	baseUrl: string,
): Promise<JsonObject | JsonObject[] | INodeExecutionData> {
	switch (operation) {
		case 'get':
			return executeGet.call(this, index, baseUrl);
		case 'list':
			return executeList.call(this, index, baseUrl);
		case 'upload':
			return executeUpload.call(this, index, baseUrl);
		case 'downloadFile':
			return executeDownloadFile.call(this, index, baseUrl);
		default:
			throw new NodeOperationError(this.getNode(), `Unknown cost operation: ${operation}`, {
				itemIndex: index,
			});
	}
}
