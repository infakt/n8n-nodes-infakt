import type { IExecuteFunctions, JsonObject } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { makeErrorHandler, type ApiErrorHandler } from './errors';
import { listCollection, readPaging } from './list';

// VAT rates are system-defined reference data exposed at /vat_rates.json.
// Read-only — no create / update / delete.
const ENDPOINT = 'vat_rates';

export const handleApiError: ApiErrorHandler = makeErrorHandler({
	entityLabel: 'VAT Rate',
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

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

export async function executeVatRateOperation(
	this: IExecuteFunctions,
	operation: string,
	index: number,
	baseUrl: string,
): Promise<JsonObject | JsonObject[]> {
	switch (operation) {
		case 'list':
			return executeList.call(this, index, baseUrl);
		default:
			throw new NodeOperationError(this.getNode(), `Unknown VAT rate operation: ${operation}`, {
				itemIndex: index,
			});
	}
}
