import type { INode, JsonObject } from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';
import { hasAsyncErrors } from './http';
import { maskSensitive, redactPiiValues } from './masking';

export interface ApiErrorOptions {
	// What the resource is called in messages: "<label> not found.", "<label> is locked ...".
	entityLabel: string;
	scopes: string;
}

// Some KSeF endpoints (Import By Number) put a Ruby-inspected hash where a message belongs:
// '{message: "Brak aktywnej integracji...", code: 422, reason: ..., errors: {"result" => ...}}'.
// Printing that whole dump buries the one sentence that matters, so take the message out of it.
const INSPECTED_MESSAGE = /^\{\s*:?"?message"?(?::|\s*=>)\s*"((?:[^"\\]|\\.)*)"/;

function unwrapInspected(text: string): string {
	const match = INSPECTED_MESSAGE.exec(text.trim());
	return match ? match[1].replace(/\\"/g, '"').trim() : text.trim();
}

// A message is text; anything else inside an error is data inFakt echoed back, so it is shown by
// shape, with the values of personal-data fields dropped (redactPiiValues), never as
// "[object Object]".
function describeItem(item: unknown): string {
	if (typeof item === 'string') return unwrapInspected(item);
	if (item && typeof item === 'object') return JSON.stringify(redactPiiValues(item));
	return String(item);
}

function describe(detail: unknown): string {
	if (typeof detail === 'string') return unwrapInspected(detail);
	if (Array.isArray(detail)) return detail.map(describeItem).join('; ');
	if (detail && typeof detail === 'object') {
		return Object.entries(detail as Record<string, unknown>)
			.map(([field, msgs]) => `${field}: ${Array.isArray(msgs) ? msgs.map(describeItem).join(', ') : describeItem(msgs)}`)
			.join('; ');
	}
	return '';
}

const DETAIL_KEYS = ['errors', 'error', 'invoice_errors', 'message'] as const;

const MAX_DETAIL_LENGTH = 300;

// Masks first, then shortens. Cutting first left fragments such as jan.kowalski@exa... or 20 of
// an account's 26 digits, which no pattern recognises any more, in plain sight.
function maskAndCap(text: string): string {
	const masked = maskSensitive(text);
	return masked.length > MAX_DETAIL_LENGTH ? `${masked.slice(0, MAX_DETAIL_LENGTH)}...` : masked;
}

/**
 * Where the API's own words can be hiding. n8n's request helper does not hand us the raw
 * response: it throws a NodeApiError that parks the parsed body on context.data and its own
 * reading of it on description, while axios-shaped errors use response.data - response.body
 * only exists on the older request-style path. Looking in one place is what left Mark
 * Accounted and Create Quick Payment reporting nothing at all.
 */
// A request made for a file (PDF, KSeF XML) receives its error body as bytes too. Read them as the
// text inFakt sent - and as JSON when they are - or the bytes get printed one index at a time.
function decodeBinary(body: unknown): unknown {
	let bytes: Buffer | undefined;
	if (Buffer.isBuffer(body)) bytes = body;
	else if (body instanceof ArrayBuffer) bytes = Buffer.from(body);
	else if (ArrayBuffer.isView(body)) bytes = Buffer.from(body.buffer, body.byteOffset, body.byteLength);
	else if (body && typeof body === 'object' && (body as JsonObject).type === 'Buffer' && Array.isArray((body as JsonObject).data)) {
		bytes = Buffer.from((body as JsonObject).data as number[]);
	}
	if (!bytes) return body;
	const text = bytes.toString('utf8');
	try {
		return JSON.parse(text) as unknown;
	} catch {
		return text;
	}
}

function candidateBodies(error: JsonObject): unknown[] {
	const response = error.response as JsonObject | undefined;
	const context = error.context as JsonObject | undefined;
	const cause = error.cause as JsonObject | undefined;
	const causeResponse = cause?.response as JsonObject | undefined;
	const bodies: unknown[] = [
		response?.body,
		response?.data,
		context?.data,
		causeResponse?.body,
		causeResponse?.data,
		cause?.error,
		error.description,
	];
	// The KSeF 2.0 endpoints answer in an envelope of their own, { result, data, _meta }, with the
	// reason one level down in _meta.message and _meta.errors. Read the envelope's _meta first, or
	// the user gets that whole envelope printed back as raw JSON.
	return bodies.map(decodeBinary).flatMap((body) => {
		const meta = body && typeof body === 'object' ? (body as JsonObject)._meta : undefined;
		return meta && typeof meta === 'object' ? [meta, body] : [body];
	});
}

// inFakt is not consistent about which key carries the reason either - errors, error,
// invoice_errors or a bare message, depending on the endpoint. Try every shape, then the raw
// body, and if even that yields nothing, say which keys the error did carry: a message that
// admits it found nothing is still worth more than one that pretends the request was simply
// unprocessable.
function extractValidationDetail(error: JsonObject): string {
	for (const candidate of candidateBodies(error)) {
		if (typeof candidate === 'string') {
			const text = candidate.trim();
			if (text) return unwrapInspected(text);
			continue;
		}
		// KSeF Import By Number answers with a bare array of messages as the whole body.
		if (Array.isArray(candidate) && candidate.length > 0 && candidate.every((c) => typeof c === 'string')) {
			const described = describe(candidate);
			if (described) return described;
			continue;
		}
		if (!candidate || typeof candidate !== 'object') continue;

		const body = candidate as JsonObject;
		for (const key of DETAIL_KEYS) {
			const described = describe(body[key]);
			if (described) return described;
		}

		// The keys above carry messages; anything else carries the document we sent, so print the
		// shape but not the values - see redactPiiValues.
		const raw = JSON.stringify(redactPiiValues(body));
		if (raw && raw !== '{}' && raw !== '[]') return raw;
	}

	const keys = Object.keys(error).filter((k) => k !== 'stack').join(', ');
	return keys
		? `the API returned no details (error carried: ${keys})`
		: 'The request could not be processed.';
}

// Only a message the API itself put under one of its message keys - no raw body, no
// description n8n may have composed on its own. Used where our fallback is worth more than a
// guess: on 403 the scope hint is the better answer when inFakt said nothing.
function findApiMessage(error: JsonObject): string | undefined {
	for (const candidate of candidateBodies(error)) {
		if (!candidate || typeof candidate !== 'object') continue;
		for (const key of DETAIL_KEYS) {
			const described = describe((candidate as JsonObject)[key]);
			if (described) return described;
		}
	}
	return undefined;
}

/**
 * What we hand to NodeApiError, and deliberately almost nothing. That object is not simply
 * carried along: n8n mines it for a description - walking message, errors, reason, detail and
 * the rest, descending into response, body and data on the way - and copies response.data onto
 * the error context. Those two are what the user sees in the failed node, so handing over the
 * original error republishes the whole API response (counterparty names, addresses, account
 * numbers) right beside the message we just masked. Everything else on the object is discarded
 * by n8n anyway, so there is nothing to keep but the status: the reason for the failure is
 * already in the message we build below.
 */
function sanitizeError(error: JsonObject): JsonObject {
	return { httpCode: (error.httpCode as string) ?? null };
}

// A scope as inFakt names it, e.g. api:invoices:write or api:sensitive:bank_accounts:read.
const MISSING_SCOPE = /\bapi(?::[a-z_]+){2,3}\b/;

export type ApiErrorHandler = (error: unknown, node: INode) => never;

/** A resource's error handler, bound to its label and the scopes a 403 points to. */
export function makeErrorHandler(opts: ApiErrorOptions): ApiErrorHandler {
	return (error, node) => handleApiError(error, node, opts);
}

export function handleApiError(error: unknown, node: INode, opts: ApiErrorOptions): never {
	const err = error as { httpCode?: string; message?: string } & JsonObject;
	const status = err.httpCode;
	const sanitized = sanitizeError(err as JsonObject);
	const detail = () => maskAndCap(extractValidationDetail(err as JsonObject));

	if (status === '400') {
		throw new NodeApiError(node, sanitized, {
			message: `Bad request: ${detail()}`,
		});
	}
	// inFakt answers 401, not 403, for a key without the scope an operation needs, and names that
	// one scope ("Twój klucz API nie ma odpowiednich uprawnień: api:costs:read"; sandbox,
	// 2026-11-16). Only the scope is taken from the body - it is a fixed token, nothing personal.
	if (status === '401') {
		const missing = findApiMessage(err as JsonObject)?.match(MISSING_SCOPE)?.[0];
		if (missing) {
			throw new NodeApiError(node, sanitized, {
				message: `The API key lacks the scope ${missing}. Tick it for the key in inFakt under Settings > API.`,
			});
		}
		throw new NodeApiError(node, sanitized, {
			message: `Invalid API key, or the key lacks the scope this operation needs (${opts.scopes}). Check the key and its scopes in inFakt under Settings > API.`,
		});
	}
	if (status === '402') {
		throw new NodeApiError(node, sanitized, {
			message: 'The inFakt account plan does not cover this request (402 Payment Required).',
		});
	}
	// 403 is not only about scopes: inFakt also refuses a section the account has not been set up
	// for, and says so. Its reason wins; the scope hint is for when it gives none.
	if (status === '403') {
		const reason = findApiMessage(err as JsonObject);
		throw new NodeApiError(node, sanitized, {
			message: reason
				? `Access denied by inFakt: ${maskAndCap(reason)}`
				: `API key missing required scope (${opts.scopes}).`,
		});
	}
	if (status === '404') {
		throw new NodeApiError(node, sanitized, {
			message: `${opts.entityLabel} not found.`,
		});
	}
	if (status === '406') {
		throw new NodeApiError(node, sanitized, {
			message: 'inFakt rejected the requested response format (406 Not Acceptable).',
		});
	}
	if (status === '422') {
		throw new NodeApiError(node, sanitized, {
			message: `Validation error: ${detail()}`,
		});
	}
	if (status === '423') {
		throw new NodeApiError(node, sanitized, {
			message: `${opts.entityLabel} is locked and cannot be changed (423 Locked).`,
		});
	}
	// Reaching this means infaktRequest already retried and inFakt kept refusing - saying "try
	// again" without that context invites an immediate re-run, which is what caused the limit.
	if (status === '429') {
		throw new NodeApiError(node, sanitized, {
			message: 'Rate limit exceeded (429). The node retried and inFakt kept refusing - wait before running the workflow again.',
		});
	}
	if (status && status.startsWith('5')) {
		throw new NodeApiError(node, sanitized, {
			message: 'inFakt API error. Please try again later.',
		});
	}

	// An unmapped status, or no status at all (a network failure). The original message is the
	// only thing left that says anything, and sanitizeError has already dropped it, so carry it
	// over masked rather than letting n8n fall back to a generic line.
	const fallback = typeof err.message === 'string' && err.message.trim() ? maskAndCap(err.message) : undefined;
	throw new NodeApiError(node, sanitized, { message: fallback });
}

/**
 * An async task reports its outcome inside the payload, not in the HTTP status: the POST is
 * accepted, the status endpoint answers 200, and the refusal sits in `processing_code` and
 * `invoice_errors`. Handing that back as a successful item let a workflow carry on with an
 * invoice that was never created - and then send it by e-mail, or mark it paid. Treat it as
 * what it structurally is, a refusal of the content, and route it through the 422 branch.
 *
 * Deliberately not mapped onto HTTP codes: `processing_code` runs on inFakt's own undocumented
 * scale, and guessing at that scale is exactly what made Wait For Completion hang on 140.
 */
export function assertAsyncSucceeded(status: JsonObject, node: INode, opts: ApiErrorOptions): void {
	// A spent poll budget is not a failure. The task is still running and the caller still holds
	// the reference, so Get Async Status can pick it up later.
	if (status.completed === false) return;

	const code = Number(status.processing_code);
	if (!hasAsyncErrors(status) && !(Number.isFinite(code) && code >= 400)) return;

	handleApiError({ httpCode: '422', context: { data: status } }, node, opts);
}
