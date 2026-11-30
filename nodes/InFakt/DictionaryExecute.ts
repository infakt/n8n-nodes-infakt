import type { IExecuteFunctions, JsonObject } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { getDictionaryConfig } from './dictionaries';
import type { DictionaryConfig } from './dictionaries';
import { makeErrorHandler } from './errors';
import { listCollection, readPaging } from './list';

async function executeList(
	this: IExecuteFunctions,
	cfg: DictionaryConfig,
	selected: boolean,
	index: number,
	baseUrl: string,
): Promise<JsonObject[]> {
	const { returnAll, limit } = readPaging(this, index);
	const path = selected ? `${cfg.endpoint}/selected` : cfg.endpoint;
	return listCollection(this, `${baseUrl}/${path}.json`, {}, { returnAll, limit }, makeErrorHandler(cfg));
}

export async function executeDictionaryOperation(
	this: IExecuteFunctions,
	dictionary: string,
	operation: string,
	index: number,
	baseUrl: string,
): Promise<JsonObject | JsonObject[]> {
	const cfg = getDictionaryConfig(dictionary, this.getNode(), index);
	switch (operation) {
		case 'list':
			return executeList.call(this, cfg, false, index, baseUrl);
		case 'listSelected':
			if (!cfg.hasSelected) {
				throw new NodeOperationError(
					this.getNode(),
					`Operation "Get Selected" is not available for ${cfg.label}.`,
					{ itemIndex: index },
				);
			}
			return executeList.call(this, cfg, true, index, baseUrl);
		default:
			throw new NodeOperationError(this.getNode(), `Unknown dictionary operation: ${operation}`, {
				itemIndex: index,
			});
	}
}
