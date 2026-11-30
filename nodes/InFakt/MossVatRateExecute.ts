import type { IExecuteFunctions, JsonObject } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { makeErrorHandler, type ApiErrorHandler } from './errors';
import { listCollection, readPaging } from './list';

// OSS/MOSS VAT rates — read-only reference data at /moss_vat_rates.json.
// Fields: value (string), country (string), reduced (boolean).
// Required scope: api:invoices:read
const ENDPOINT = 'moss_vat_rates';

export const handleApiError: ApiErrorHandler = makeErrorHandler({
	entityLabel: 'MOSS VAT Rate',
	scopes: 'api:invoices:read',
});

async function executeList(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject[]> {
	const { returnAll, limit } = readPaging(this, index);
	return listCollection(this, `${baseUrl}/${ENDPOINT}.json`, {}, { returnAll, limit }, handleApiError);
}

export async function executeMossVatRateOperation(
	this: IExecuteFunctions,
	operation: string,
	index: number,
	baseUrl: string,
): Promise<JsonObject | JsonObject[]> {
	switch (operation) {
		case 'list':
			return executeList.call(this, index, baseUrl);
		default:
			throw new NodeOperationError(this.getNode(), `Unknown MOSS VAT rate operation: ${operation}`, {
				itemIndex: index,
			});
	}
}
