import type { IExecuteFunctions, JsonObject } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { infaktRequest, pathSegment, pollAsyncStatus, readBackCreated } from './http';
import { assertAsyncSucceeded, type ApiErrorHandler, type ApiErrorOptions } from './errors';
import { getStringParam } from './params';

// inFakt queues a document (create, mark paid) as a task and answers with its reference; the task
// is then polled at /async/<collection>/status/<ref>.json. Every async resource runs the same steps.

function asyncStatusUrl(baseUrl: string, endpoint: string, ref: string): string {
	return `${baseUrl}/async/${endpoint}/status/${pathSegment(ref)}.json`;
}

/** The task reference, under whichever key the answer carries it. */
export function taskReference(response: JsonObject): string | undefined {
	for (const key of ['invoice_task_reference_number', 'reference_number', 'ref']) {
		const value = response[key];
		if (typeof value === 'string' && value) return value;
	}
	return undefined;
}

/**
 * Posts the task and, when asked to wait, polls it until it ends or the wait runs out. An empty
 * answer comes back as {}. Errors are left to the caller, whose handler names the resource.
 */
export async function submitAsyncTask(
	ctx: IExecuteFunctions,
	submitUrl: string,
	body: object,
	poll: { baseUrl: string; endpoint: string; wait: boolean; stillRunningMessage?: string },
): Promise<JsonObject> {
	const response = (await infaktRequest(ctx, { method: 'POST', url: submitUrl, body, json: true })) as
		| JsonObject
		| null
		| undefined;
	const result = response && typeof response === 'object' ? response : {};
	const ref = taskReference(result);
	if (!poll.wait || !ref) return result;
	return pollAsyncStatus(ctx, asyncStatusUrl(poll.baseUrl, poll.endpoint, ref), {
		ref,
		stillRunningMessage: poll.stillRunningMessage,
	});
}

/**
 * Fails the node on a refused task, then hands back the finished document. Call it outside the
 * catch that maps HTTP errors: it throws a NodeApiError of our own, which the mapper would strip.
 * A refusal arrives as 200 with errors in the body, so it is checked whether or not we waited.
 */
export async function settleAsyncTask(
	ctx: IExecuteFunctions,
	result: JsonObject,
	waited: boolean,
	errOpts: ApiErrorOptions,
	collectionUrl: string,
): Promise<JsonObject> {
	assertAsyncSucceeded(result, ctx.getNode(), errOpts);
	if (!waited) return result;
	return readBackCreated(ctx, result, collectionUrl);
}

/** Get Async Status: reports the task as it stands and never fails on its content. */
export async function getAsyncTaskStatus(
	ctx: IExecuteFunctions,
	index: number,
	baseUrl: string,
	endpoint: string,
	onError: ApiErrorHandler,
): Promise<JsonObject> {
	const ref = getStringParam(ctx, 'asyncReference', index);
	if (!ref) {
		throw new NodeOperationError(ctx.getNode(), 'Async Reference is required.', { itemIndex: index });
	}
	try {
		return (await infaktRequest(ctx, { method: 'GET', url: asyncStatusUrl(baseUrl, endpoint, ref), json: true })) as JsonObject;
	} catch (error) {
		return onError(error, ctx.getNode());
	}
}
