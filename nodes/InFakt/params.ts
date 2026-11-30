import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';

// A parameter fed by an expression arrives as whatever the expression evaluated to: a numeric id
// in a string field, undefined or null when the expression found nothing, an array of UUIDs out
// of a previous node. The default only covers a parameter that is absent, and calling .trim() on
// anything else failed the node with "(...).trim is not a function" or "Cannot read properties of
// undefined" - messages naming neither the field nor the node. Coerce here so the required-field
// checks downstream get to speak instead.
export function asTrimmedString(raw: unknown): string {
	if (typeof raw === 'string') return raw.trim();
	if (raw === undefined || raw === null) return '';
	return String(raw).trim();
}

export function getStringParam(ctx: IExecuteFunctions, name: string, index: number): string {
	return asTrimmedString(ctx.getNodeParameter(name, index, ''));
}

// The dates inFakt takes are calendar days (YYYY-MM-DD). The form offers a date picker, which
// gives "2026-11-19T00:00:00"; an expression may give a plain "2026-11-19", a Luxon DateTime ($now,
// $today) or a JS Date. All of them become the day they name, in their own time zone. Anything
// else is passed on as it is, so the validators and inFakt can say what is wrong with it.
export function toIsoDate(raw: unknown): string {
	if (raw instanceof Date) {
		if (Number.isNaN(raw.getTime())) return '';
		const pad = (n: number) => String(n).padStart(2, '0');
		return `${raw.getFullYear()}-${pad(raw.getMonth() + 1)}-${pad(raw.getDate())}`;
	}
	if (raw && typeof raw === 'object' && typeof (raw as { toISODate?: unknown }).toISODate === 'function') {
		return ((raw as { toISODate: () => string | null }).toISODate() ?? '').trim();
	}
	const text = asTrimmedString(raw);
	const day = /^(\d{4}-\d{2}-\d{2})(?:[T ]|$)/.exec(text);
	return day ? day[1] : text;
}

export function getDateParam(ctx: IExecuteFunctions, name: string, index: number): string {
	return toIsoDate(ctx.getNodeParameter(name, index, ''));
}

// Document fields that hold a date. They are read through toIsoDate wherever fields are collected
// by name, so a date picker value never reaches inFakt with its time.
export const DATE_FIELDS: ReadonlySet<string> = new Set([
	'invoice_date', 'sale_date', 'payment_date', 'confirmation_date', 'advance_date', 'issue_date', 'service_date',
]);

export function getNumberParam(ctx: IExecuteFunctions, name: string, index: number, fallback = 0): number {
	const raw = ctx.getNodeParameter(name, index, fallback);
	return typeof raw === 'number' ? raw : Number(raw) || 0;
}

// Only true and the text "true" count as on. An expression fed from a sheet or CSV hands over text,
// and a cast would read the non-empty string "false" as on - for Allow Correction or Allow Update
// Issued that switches a guard off.
export function getBoolParam(ctx: IExecuteFunctions, name: string, index: number, fallback = false): boolean {
	const raw: unknown = ctx.getNodeParameter(name, index, fallback);
	return raw === true || (typeof raw === 'string' && raw.trim().toLowerCase() === 'true');
}

// allow_correction lets a request through that would change a declaration already filed.
// The Allow Correction field is shown only where inFakt documents the flag, so elsewhere it reads
// as off and nothing is sent.
export function allowCorrectionQs(ctx: IExecuteFunctions, index: number): IDataObject {
	return getBoolParam(ctx, 'allowCorrection', index) ? { allow_correction: true } : {};
}
