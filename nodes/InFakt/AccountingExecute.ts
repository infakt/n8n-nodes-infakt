import type { IExecuteFunctions, JsonObject } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { infaktRequest, pathSegment } from './http';
import { getAccountingConfig, type AccountingTypeConfig } from './accounting';
import { handleApiError, makeErrorHandler } from './errors';
import { getStringParam } from './params';
import { listCollection, readPaging } from './list';

async function executeList(
	this: IExecuteFunctions,
	cfg: AccountingTypeConfig,
	index: number,
	baseUrl: string,
): Promise<JsonObject[]> {
	const { returnAll, limit } = readPaging(this, index);
	const order = getStringParam(this, 'order', index);
	const qs: Record<string, string> = {};
	if (order) qs.order = order;
	return listCollection(this, `${baseUrl}/${cfg.endpoint}.json`, qs, { returnAll, limit }, makeErrorHandler(cfg));
}

async function executeGet(
	this: IExecuteFunctions,
	cfg: AccountingTypeConfig,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const id = getStringParam(this, 'recordId', index);
	if (!id) {
		throw new NodeOperationError(this.getNode(), 'Record ID is required.', { itemIndex: index });
	}
	try {
		return (await infaktRequest(this, {
			method: 'GET',
			url: `${baseUrl}/${cfg.endpoint}/${pathSegment(id)}.json`,
			json: true,
		})) as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode(), cfg);
	}
}

async function executeMarkPaid(
	this: IExecuteFunctions,
	cfg: AccountingTypeConfig,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const id = getStringParam(this, 'recordId', index);
	if (!id) {
		throw new NodeOperationError(this.getNode(), 'Record ID is required.', { itemIndex: index });
	}
	try {
		const raw = await infaktRequest(this, {
			method: 'POST',
			url: `${baseUrl}/${cfg.endpoint}/${pathSegment(id)}/paid.json`,
			json: true,
		});
		return (raw && typeof raw === 'object' ? raw : { recordId: id, markedPaid: true }) as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode(), cfg);
	}
}

export async function executeAccountingOperation(
	this: IExecuteFunctions,
	accountingType: string,
	operation: string,
	index: number,
	baseUrl: string,
): Promise<JsonObject | JsonObject[]> {
	const cfg = getAccountingConfig(accountingType, this.getNode(), index);
	switch (operation) {
		case 'list':
			return executeList.call(this, cfg, index, baseUrl);
		case 'get':
			return executeGet.call(this, cfg, index, baseUrl);
		case 'markPaid':
			return executeMarkPaid.call(this, cfg, index, baseUrl);
		default:
			throw new NodeOperationError(this.getNode(), `Unknown accounting operation: ${operation}`, {
				itemIndex: index,
			});
	}
}
