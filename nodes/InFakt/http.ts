import { createHash } from 'crypto';
import type { IExecuteFunctions, IPollFunctions, IHttpRequestOptions, JsonObject } from 'n8n-workflow';
import { sleep as n8nSleep } from 'n8n-workflow';
import { INFAKT_HOSTS } from './mappers';
import { version } from '../../package.json';

// Tells inFakt which client sent the request; n8n's generic default would hide it among every
// other workflow. A header the caller sets explicitly still wins.
export const USER_AGENT = `n8n-nodes-infakt/${version} (n8n community node)`;

type InfaktRequestContext = IExecuteFunctions | IPollFunctions;

const RETRYABLE = new Set([429, 500, 502, 503, 504]);

export function isRetryableStatus(status: number): boolean {
	return RETRYABLE.has(status);
}

export function computeBackoffDelay(attempt: number, baseMs: number, capMs: number): number {
	const exp = Math.min(capMs, baseMs * 2 ** attempt);
	return Math.floor(Math.random() * exp); // full jitter
}

/**
 * Retry-After comes as seconds or as an HTTP date. A date in the past, zero or a negative value
 * reads as "now"; the caller puts a floor under it so a retry is never immediate.
 */
export function parseRetryAfter(headers: Record<string, unknown> = {}, now = Date.now()): number | undefined {
	const raw = headers['retry-after'] ?? headers['Retry-After'];
	if (raw === undefined || raw === null) return undefined;
	const text = String(raw).trim();
	if (text === '') return undefined;
	if (/^-?\d+(\.\d+)?$/.test(text)) return Math.max(0, Number(text) * 1000);
	const at = Date.parse(text);
	return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

// A Retry-After is honoured between these bounds. Past the upper one the node stops instead of
// sleeping: an execution that sits silent for minutes looks hung, and four attempts at an hour
// each would keep a worker busy for half a day.
const RETRY_AFTER_MIN_MS = 500;
const RETRY_AFTER_MAX_MS = 30_000;

// Every request gets a deadline, or a connection that never answers keeps the execution and
// the worker busy until the operating system gives up.
export const REQUEST_TIMEOUT_MS = 30_000;

// 5xx means inFakt is struggling - per its docs 503 is also the per-IP limit - so retrying it
// four times from every running workflow multiplies the traffic exactly when it hurts most.
const MAX_SERVER_ERROR_RETRIES = 2;

// Retries one node run may spend across all its items. Without it, a workflow over 100 items
// during an outage turns every item into several requests.
export const RETRY_BUDGET_PER_RUN = 10;
const retryBudget = new WeakMap<object, number>();

function takeRetry(ctx: object): boolean {
	const used = retryBudget.get(ctx) ?? 0;
	if (used >= RETRY_BUDGET_PER_RUN) return false;
	retryBudget.set(ctx, used + 1);
	return true;
}

// Methods whose repetition has the same effect as one call. A POST is not one of them: a create
// whose response was lost to a 504 or a reset connection has most likely been queued already,
// and sending it again issues a second invoice.
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE']);

// Failures that happen before the request leaves this machine: nothing reached inFakt, so even
// a POST is safe to send again.
const NOT_SENT_CODES = new Set(['ECONNREFUSED', 'EAI_AGAIN', 'ENETUNREACH']);

type TransportError = {
	code?: unknown;
	name?: unknown;
	message?: unknown;
	httpCode?: unknown;
	response?: { headers?: Record<string, unknown> };
};

/**
 * n8n's request helper wraps every failure in a NodeApiError, and the wrapper keeps little of the
 * transport. Its httpCode is the HTTP status when a response came back, but for a request that
 * got none it is the socket's error code ("ECONNRESET") or null. The response headers
 * (Retry-After) stay on the original error, its cause. Read naively, a reset connection looked
 * like an HTTP error and was never retried, and a 429's Retry-After was ignored.
 */
function transportOf(error: unknown): TransportError | undefined {
	if (!error || typeof error !== 'object') return undefined;
	const cause = (error as { cause?: unknown }).cause;
	return cause && typeof cause === 'object' ? (cause as TransportError) : undefined;
}

function hasHttpCode(error: TransportError): boolean {
	return /^\d{3}$/.test(String(error.httpCode ?? ''));
}

function errorCode(error: unknown): unknown {
	const e = error as TransportError | undefined;
	if (typeof e?.code === 'string') return e.code;
	const cause = transportOf(error)?.code;
	if (typeof cause === 'string') return cause;
	return e && !hasHttpCode(e) && typeof e.httpCode === 'string' ? e.httpCode : undefined;
}

function responseHeaders(error: unknown): Record<string, unknown> | undefined {
	return (error as TransportError | undefined)?.response?.headers ?? transportOf(error)?.response?.headers;
}

export function isRetryableFor(method: string | undefined, error: unknown): boolean {
	const idempotent = IDEMPOTENT_METHODS.has((method ?? 'GET').toUpperCase());
	const status = Number((error as { httpCode?: string } | undefined)?.httpCode);
	if (isRetryableStatus(status)) {
		// 429 is a refusal before any work is done, so it is the one status a POST may retry.
		return idempotent || status === 429;
	}
	if (!isRetryableNetworkError(error)) return false;
	if (idempotent) return true;
	const code = errorCode(error);
	return typeof code === 'string' && NOT_SENT_CODES.has(code);
}

const RETRYABLE_NET_CODES = new Set([
	'ECONNRESET',
	'ETIMEDOUT',
	'ECONNABORTED',
	'EPIPE',
	'EAI_AGAIN',
	'ENETUNREACH',
	'ECONNREFUSED',
]);

export function isRetryableNetworkError(error: unknown): boolean {
	if (!error || typeof error !== 'object') return false;
	// An error carrying an HTTP status is a response error — isRetryableStatus owns that decision.
	if (hasHttpCode(error as TransportError)) return false;
	const code = errorCode(error);
	if (typeof code === 'string' && RETRYABLE_NET_CODES.has(code)) return true;
	return [error as TransportError, transportOf(error)].some((e) => {
		if (!e) return false;
		if (e.name === 'TimeoutError') return true;
		return typeof e.message === 'string' && /socket hang up|network timeout/i.test(e.message);
	});
}

export const CANCELLED_MESSAGE = 'The execution was cancelled while waiting for inFakt.';

function cancelSignal(ctx: InfaktRequestContext): AbortSignal | undefined {
	return 'getExecutionCancelSignal' in ctx ? ctx.getExecutionCancelSignal() : undefined;
}

/**
 * Waits, but not past a cancelled execution: a stopped workflow used to sit out every pause of
 * the async wait and the retries, up to a minute per item, before it actually stopped.
 */
async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
	if (signal?.aborted) throw new Error(CANCELLED_MESSAGE);
	if (!signal) return await n8nSleep(ms);
	// n8n allows community nodes only its own sleep helper, which cannot be interrupted, so the
	// wait races the cancel signal; the helper's timer just runs out on its own. (sleepWithAbort,
	// which n8n's checks suggest, is missing from the n8n-workflow of n8n versions before 2.46.)
	let onAbort = () => {};
	const cancelled = new Promise<never>((_, reject) => {
		onAbort = () => reject(new Error(CANCELLED_MESSAGE));
		signal.addEventListener('abort', onAbort, { once: true });
	});
	try {
		await Promise.race([n8nSleep(ms), cancelled]);
	} finally {
		signal.removeEventListener('abort', onAbort);
	}
}

/**
 * inFakt allows six requests an hour on the KSeF import listings, Import Incomes and Import Costs
 * counted together. Fetching a document by its KSeF number does not count, and neither does
 * sending. The window slides: a slot frees up an hour after the request that took it.
 */
export const KSEF_IMPORT_LIMIT = 6;

export class KsefRateLimiter {
	private timestamps: number[] = [];

	constructor(
		private readonly limit = KSEF_IMPORT_LIMIT,
		private readonly windowMs = 3_600_000,
		private readonly now: () => number = () => Date.now(),
	) {}

	msUntilSlot(): number {
		const cutoff = this.now() - this.windowMs;
		this.timestamps = this.timestamps.filter((t) => t > cutoff);
		if (this.timestamps.length < this.limit) return 0;
		return this.timestamps[0] + this.windowMs - this.now();
	}

	record(): void {
		this.timestamps.push(this.now());
	}
}

// One budget per inFakt account, as inFakt counts it. A single process-wide budget let one
// account's imports use up another's. The account is told apart by a hash of its credential, kept
// only in memory. inFakt counts across every client of the account, so this cannot promise a
// slot - only stop a workflow from spending one it does not have.
const ksefLimiters = new Map<string, KsefRateLimiter>();

export function ksefLimiterFor(account: string): KsefRateLimiter {
	let limiter = ksefLimiters.get(account);
	if (!limiter) {
		limiter = new KsefRateLimiter();
		ksefLimiters.set(account, limiter);
	}
	return limiter;
}

export function resetKsefLimiters(): void {
	ksefLimiters.clear();
}

async function ksefAccountKey(ctx: InfaktRequestContext): Promise<string> {
	try {
		const credentials = (await ctx.getCredentials('inFaktApi')) as { apiKey?: unknown; environment?: unknown };
		return createHash('sha256')
			.update(`${String(credentials.environment)}:${String(credentials.apiKey)}`)
			.digest('hex');
	} catch {
		return 'default';
	}
}

/**
 * Thrown instead of waiting for a slot. A wait can last up to an hour, and an execution that sits
 * silent for that long looks hung; failing at once, with the time left, lets the user decide.
 */
export class KsefRateLimitError extends Error {
	constructor(readonly waitMs: number) {
		super(
			`KSeF import limit reached: inFakt allows ${KSEF_IMPORT_LIMIT} requests an hour for Import Incomes and Import Costs together. The next one is possible in about ${Math.ceil(waitMs / 60_000)} min.`,
		);
		this.name = 'KsefRateLimitError';
	}
}

// The only hosts the API key may be sent to. Every URL the node builds starts from
// resolveBaseUrl, so this holds today by construction; the check makes it hold after the next
// change too, instead of trusting every call site to remember.
const INFAKT_ORIGINS = new Set<string>(Object.values(INFAKT_HOSTS));

export class UntrustedHostError extends Error {
	constructor(readonly url: string) {
		const hosts = [...INFAKT_ORIGINS].map((o) => new URL(o).host).join(' and ');
		super(`Refusing to send the inFakt API key outside ${hosts}`);
		this.name = 'UntrustedHostError';
	}
}

export function assertInfaktUrl(url: unknown): void {
	let origin: string | undefined;
	try {
		origin = new URL(String(url)).origin;
	} catch {
		origin = undefined;
	}
	if (!origin || !INFAKT_ORIGINS.has(origin)) throw new UntrustedHostError(String(url));
}

/**
 * Ids, UUIDs, KSeF numbers and task references go into the URL path. inFakt's own never hold
 * anything but letters, digits, - and _, so anything else is refused before it is sent: a value
 * such as ../clients/123 would turn Delete Invoice into DELETE /clients/123, and abc/paid would
 * reach a different action on the same document. The node is usable as an AI tool, so these
 * values can come from text the agent read.
 */
const PATH_SEGMENT = /^[A-Za-z0-9_-]+$/;

export class PathSegmentError extends Error {
	constructor() {
		super('An ID or UUID may contain only letters, digits, - and _. The value given would change the request path.');
		this.name = 'PathSegmentError';
	}
}

export function pathSegment(value: unknown): string {
	const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
	if (!PATH_SEGMENT.test(text)) throw new PathSegmentError();
	return text;
}

// The last line of defence for a call site that forgot pathSegment: new URL() would quietly
// resolve ../ away, so the raw text is checked before it is parsed.
const UNSAFE_PATH = /(^|\/)\.\.?(\/|$)|%|\\|\?|#|\/\//;

export function assertSafePath(url: unknown): void {
	const text = String(url).replace(/^https:\/\/[^/]+/, '');
	if (UNSAFE_PATH.test(text)) throw new PathSegmentError();
}

export async function infaktRequest(
	ctx: InfaktRequestContext,
	options: IHttpRequestOptions,
	opts: { ksef?: boolean; maxRetries?: number } = {},
): Promise<unknown> {
	assertInfaktUrl(options.url);
	assertSafePath(options.url);
	const request: IHttpRequestOptions = {
		...options,
		headers: { 'User-Agent': USER_AGENT, ...options.headers },
		timeout: options.timeout ?? REQUEST_TIMEOUT_MS,
		// The URL check above covers only the first hop. A followed redirect would carry the
		// X-inFakt-ApiKey header (and, on 307/308, the body) to whatever host it names - the HTTP
		// client strips Authorization and Cookie on a cross-host redirect, not custom headers.
		// Set after the spread, so no caller can turn it back on.
		disableFollowRedirect: true,
	};
	const maxRetries = opts.maxRetries ?? 4;
	let attempt = 0;
	let serverErrors = 0;
	const ksefLimiter = opts.ksef ? ksefLimiterFor(await ksefAccountKey(ctx)) : undefined;
	for (;;) {
		// Every attempt counts against the KSeF budget, a retry included - inFakt sees a request.
		if (ksefLimiter) {
			const wait = ksefLimiter.msUntilSlot();
			if (wait > 0) throw new KsefRateLimitError(wait);
			ksefLimiter.record();
		}
		let error: unknown;
		try {
			return await ctx.helpers.httpRequestWithAuthentication.call(ctx, 'inFaktApi', request);
		} catch (caught) {
			error = caught;
		}
		// A request that is not retried fails with its error unchanged: each resource's
		// handleApiError reads its httpCode and response and wraps it in a NodeApiError.
		if (attempt >= maxRetries || !isRetryableFor(request.method, error)) throw error;
		const status = Number((error as { httpCode?: string }).httpCode);
		if (status >= 500) {
			serverErrors += 1;
			if (serverErrors > MAX_SERVER_ERROR_RETRIES) throw error;
		}
		const retryAfter = parseRetryAfter(responseHeaders(error));
		// inFakt asks for a longer wait than an execution should sit still: fail now, and the
		// 429 message tells the user to wait before running again.
		if (retryAfter !== undefined && retryAfter > RETRY_AFTER_MAX_MS) throw error;
		if (!takeRetry(ctx)) throw error;
		const delay =
			retryAfter !== undefined
				? Math.max(RETRY_AFTER_MIN_MS, retryAfter)
				: computeBackoffDelay(attempt, 500, 8000);
		await sleep(delay, cancelSignal(ctx));
		attempt += 1;
	}
}

export const MAX_RETURN_ALL_RECORDS = 50_000;

const PAGE_REPEATED_MESSAGE =
	'inFakt served the same page twice, so Return All stopped instead of looping. Use a Limit, or narrow the search.';

const TOO_MANY_RECORDS_MESSAGE = `Return All stopped after ${MAX_RETURN_ALL_RECORDS} records. Narrow the search, or turn off Return All and set a Limit.`;

export class PagingError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'PagingError';
	}
}

/** First and last id of a page, and its size - enough to tell a repeated page from the next one. */
function pageKey(batch: JsonObject[]): string | undefined {
	if (batch.length === 0) return undefined;
	const ref = (e: JsonObject) => e.id ?? e.uuid;
	const first = ref(batch[0]);
	const last = ref(batch[batch.length - 1]);
	if (first === undefined && last === undefined) return undefined;
	return `${String(first)}|${String(last)}|${batch.length}`;
}

export async function infaktRequestAllPages(
	ctx: InfaktRequestContext,
	options: IHttpRequestOptions,
	opts: { returnAll: boolean; limit: number; pageSize?: number; ksef?: boolean },
): Promise<JsonObject[]> {
	const pageSize = opts.pageSize ?? 100;
	const acc: JsonObject[] = [];
	// Start where the caller asked: Find passes the user's Offset, and starting at 0 regardless
	// served the first page to every workflow paging through results.
	const startAt = Number((options.qs as Record<string, unknown> | undefined)?.offset);
	let offset = Number.isFinite(startAt) && startAt > 0 ? Math.floor(startAt) : 0;
	let previousKey: string | undefined;
	for (;;) {
		// Only a limit that fits on one page shrinks the request. Past the first page the size stays
		// put and the surplus is trimmed below: costs answer 400 unless offset is a multiple of
		// limit, and KSeF import lists refuse a limit under 10 - a short last page broke both.
		const size = opts.returnAll || acc.length > 0 ? pageSize : Math.min(pageSize, opts.limit);
		if (size <= 0) break;
		const qs = { ...(options.qs ?? {}), limit: size, offset };
		const res = (await infaktRequest(ctx, { ...options, qs }, { ksef: opts.ksef })) as JsonObject;
		const batch = ((res.entities ?? []) as JsonObject[]);
		// An endpoint that ignores offset serves the same page forever: the short-page stop below
		// never fires and the loop runs until n8n runs out of memory.
		const key = pageKey(batch);
		if (key !== undefined && key === previousKey) throw new PagingError(PAGE_REPEATED_MESSAGE);
		previousKey = key;
		acc.push(...batch);
		if (acc.length > MAX_RETURN_ALL_RECORDS) throw new PagingError(TOO_MANY_RECORDS_MESSAGE);
		if (batch.length < size) break;
		offset += batch.length;
		const total = Number((res.metainfo as JsonObject | undefined)?.total_count);
		if (Number.isFinite(total) && total > 0 && offset >= total) break;
		if (!opts.returnAll && acc.length >= opts.limit) break;
	}
	return opts.returnAll ? acc : acc.slice(0, opts.limit);
}

/**
 * inFakt reports async progress on its own scale, not HTTP's: 100 "Zlecenie przyjete",
 * 140 "Zlecenie jest w trakcie przetwarzania", 200 done, 4xx a validation failure.
 * Enumerating the in-progress codes turned out to be fragile - the list is not published
 * and 140 was missing - so anything below 200 (plus HTTP-style 202 Accepted) counts as
 * still running. An absent or non-numeric code is treated as terminal: better to hand the
 * caller an odd payload than to poll forever.
 */
export function isAsyncInProgress(code: number): boolean {
	if (!Number.isFinite(code)) return false;
	return code < 200 || code === 202;
}

/**
 * A task that has already failed can still report an in-progress code - the sandbox answers 140
 * together with invoice_errors.classification_symbol. Errors on the payload mean the work is over
 * whatever the code says, so stop instead of waiting out the whole attempt budget.
 */
export function hasAsyncErrors(status: JsonObject): boolean {
	const errors = status.invoice_errors ?? status.errors;
	if (!errors || typeof errors !== 'object') return false;
	return Object.keys(errors as Record<string, unknown>).length > 0;
}

const ASYNC_WAIT_MS = 60_000;

const ASYNC_STILL_RUNNING_MESSAGE =
	'inFakt is still processing this document. Do not run the create again - that would issue a ' +
	'second one. Check it with Get Async Status using invoice_task_reference_number.';

export const PAID_STILL_RUNNING_MESSAGE =
	'inFakt is still marking this document paid. Check it with Get Paid Status using ' +
	'invoice_task_reference_number.';

/**
 * Waits for an async task within a fixed time budget. The budget used to be ten attempts with a
 * fully random pause before each, so the wait came out anywhere from a few seconds to about a
 * minute - and a document that took 30 s was reported unfinished, then created anyway. The pause
 * now has a floor (half the step plus jitter), the wait ends at the deadline rather than after a
 * set number of tries, and nothing sleeps after the last check.
 */
export async function pollAsyncStatus(
	ctx: IExecuteFunctions,
	statusUrl: string,
	opts: { maxAttempts?: number; timeoutMs?: number; ref?: string; stillRunningMessage?: string } = {},
): Promise<JsonObject> {
	const maxAttempts = opts.maxAttempts ?? Infinity;
	const deadline = Date.now() + (opts.timeoutMs ?? ASYNC_WAIT_MS);
	const stillRunning = opts.stillRunningMessage ?? ASYNC_STILL_RUNNING_MESSAGE;
	let last: JsonObject = {};
	let unreadable: string | undefined;
	for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
		const remaining = deadline - Date.now();
		let failure: unknown;
		try {
			// No retries of its own and no longer than the wait has left: the loop is the retry, so
			// the deadline bounds the whole wait, failed checks included.
			last = (await infaktRequest(
				ctx,
				{ method: 'GET', url: statusUrl, json: true, timeout: Math.max(5000, Math.min(REQUEST_TIMEOUT_MS, remaining)) },
				{ maxRetries: 0 },
			)) as JsonObject;
			unreadable = undefined;
		} catch (caught) {
			failure = caught;
		}
		if (failure !== undefined) {
			// The task was accepted, so the document may yet be created. Failing here would drop
			// its reference, and a re-run (Retry On Fail included) would issue a second document.
			// Unchanged, the error goes to the resource's handleApiError like any other.
			if (!opts.ref || (failure as Error)?.message === CANCELLED_MESSAGE) throw failure;
			unreadable = statusFailure(failure);
		}
		if (unreadable === undefined) {
			const code = Number(last.processing_code);
			if (!isAsyncInProgress(code) || hasAsyncErrors(last)) return last;
		}
		if (deadline - Date.now() <= 0 || attempt + 1 >= maxAttempts) break;
		const step = Math.min(8000, 1000 * 2 ** attempt);
		await sleep(Math.min(deadline - Date.now(), step / 2 + Math.floor(Math.random() * (step / 2))), cancelSignal(ctx));
	}
	// Out of time without a terminal status: the task is still running and may yet succeed. The
	// message sends the user to the task reference, which the status payload need not echo.
	return {
		...(opts.ref ? { invoice_task_reference_number: opts.ref } : {}),
		...last,
		completed: false,
		...(unreadable === undefined
			? { message: stillRunning }
			: {
					status_unknown: true,
					// The advice after the first sentence (do not re-run, where to check) holds either way.
					message: `inFakt accepted this task, but its status could not be read (${unreadable}). ${stillRunning.replace(/^[^.]*\.\s*/, '')}`,
				}),
	};
}

// Only the status or the transport's code: the error's message may quote inFakt's answer.
function statusFailure(error: unknown): string {
	const code = (error as { httpCode?: unknown } | undefined)?.httpCode;
	if (typeof code === 'string' && /^(\d{3}|E[A-Z_]+)$/.test(code)) return /^\d/.test(code) ? `HTTP ${code}` : code;
	return 'no answer';
}

const READ_BACK_FAILED_MESSAGE =
	'The document was created, but reading it back failed. Do not run the create again - fetch it ' +
	'with Get using invoice_uuid.';

/**
 * A finished task reports only its outcome - reference, code and the new document's uuid - so a
 * workflow (or an AI agent) waiting for the invoice still had no number, amounts or buyer. Read
 * the document back and hand it over with the task's own fields on top, which keeps invoice_uuid
 * and processing_code where earlier workflows expect them. Any other key both carry - status,
 * message - is the document's: a task's status must not hide the invoice's. The document exists
 * by now, so a failed read must not fail the node: a retry would issue a second one.
 */
const TASK_FIELDS = ['invoice_uuid', 'invoice_task_reference_number', 'processing_code', 'processing_description'];

export async function readBackCreated(
	ctx: IExecuteFunctions,
	status: JsonObject,
	collectionUrl: string,
): Promise<JsonObject> {
	if (status.completed === false) return status;
	const uuid = status.invoice_uuid ?? status.uuid;
	if (typeof uuid !== 'string' || uuid === '') return status;
	try {
		const doc = (await infaktRequest(ctx, {
			method: 'GET',
			url: `${collectionUrl}/${pathSegment(uuid)}.json`,
			json: true,
		})) as JsonObject;
		const task = Object.fromEntries(TASK_FIELDS.filter((k) => k in status).map((k) => [k, status[k]]));
		return { ...status, ...doc, ...task };
	} catch {
		return { ...status, message: READ_BACK_FAILED_MESSAGE };
	}
}
