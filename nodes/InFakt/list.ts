import type { IDataObject, IExecuteFunctions, IHttpRequestOptions, JsonObject } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { infaktRequestAllPages } from './http';
import type { ApiErrorHandler } from './errors';
import { getBoolParam, getNumberParam, getStringParam } from './params';
import { echoValue } from './masking';

interface Paging {
	returnAll: boolean;
	limit: number;
}

/** Return All and Limit as the item sets them; 50 is every form's Limit default. */
export function readPaging(ctx: IExecuteFunctions, index: number): Paging {
	return {
		returnAll: getBoolParam(ctx, 'returnAll', index, false),
		limit: getNumberParam(ctx, 'limit', index, 50),
	};
}

/**
 * Reads a collection page by page as Return All and Limit ask, and reports a failed request
 * through the resource's own handler. Paging guards (a repeated page, the record cap, total_count)
 * and the starting Offset live in infaktRequestAllPages, so every Find and List gets them.
 */
export async function listCollection(
	ctx: IExecuteFunctions,
	url: string,
	qs: IDataObject,
	paging: Paging,
	onError: ApiErrorHandler,
	extra: Pick<IHttpRequestOptions, 'arrayFormat'> = {},
): Promise<JsonObject[]> {
	try {
		return await infaktRequestAllPages(ctx, { method: 'GET', url, qs, json: true, ...extra }, paging);
	} catch (error) {
		return onError(error, ctx.getNode());
	}
}

// Search By values that take no Query: All lists everything, Paid Status reads its own field.
const NO_QUERY_CRITERIA = ['all', 'paid_status'];

/**
 * Search By and Query as the item sets them. A criterion with an empty Query is refused: inFakt
 * drops a blank filter and answers with the whole collection, so a lookup fed by an expression
 * that came out empty got every record back instead of none.
 */
export function readFindCriterion(ctx: IExecuteFunctions, index: number): { searchBy: string; query: string } {
	const searchBy = getStringParam(ctx, 'searchBy', index) || 'all';
	const query = getStringParam(ctx, 'query', index);
	if (!query && !NO_QUERY_CRITERIA.includes(searchBy)) {
		throw new NodeOperationError(ctx.getNode(), `Query is empty - searching by ${echoValue(searchBy)} needs a value.`, {
			itemIndex: index,
			description:
				'An empty filter would return every record. If the Query comes from an expression, check that it resolves to a value; to list everything, choose Search By: All.',
		});
	}
	return { searchBy, query };
}
