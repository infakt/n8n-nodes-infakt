/**
 * Order matters: longer patterns go first. An account number is 26 digits, which the phone
 * pattern would happily swallow - and label as a phone number. The data is masked either way,
 * but the message points the reader at the wrong field.
 */
// The phone pattern took dates (2026-11-05, with a time too) for a number, and a message about
// the sale date then spoke of a phone. They are set aside before masking and put back after.
const DATE = /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?\b/g;

// Names, street addresses and cities in free text have no shape a pattern could find. They are
// left to redactPiiValues, which drops them by field name wherever inFakt sends a structure.
export function maskSensitive(input: string): string {
	const dates: string[] = [];
	const held = input.replace(DATE, (d) => `\u0000${dates.push(d) - 1}\u0000`);
	return held
		// e-mail (first), Polish letters before the @ included
		.replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu, '***@***')
		.replace(/\b(?:[A-Za-z]{2})?(?:\d[\s-]?){25}\d\b/g, '*** account ***') // IBAN / NRB, 26 digits
		// Foreign IBAN: country letters, 2 check digits and up to 30 characters, letters included (GB29NWBK...)
		.replace(/\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]){11,30}\b/g, '*** account ***')
		// EU VAT number with a country prefix and letters (DE123456789, ATU12345678, FRXX123456789)
		.replace(/\b[A-Z]{2}(?=[A-Z0-9]*\d{6})[A-Z0-9]{8,12}\b/g, '*** tax id ***')
		.replace(/\b\d{11}\b/g, '***********')                                // PESEL
		.replace(/\b\d{10}\b/g, '**********')                                 // NIP / 10 digits
		.replace(/\+?\d[\d\s-]{7,}\d/g, '*** phone ***')                      // phone
		// eslint-disable-next-line no-control-regex
		.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => dates[Number(i)]);
}

/**
 * Fields whose value is the client's data rather than the reason for the error. When the API
 * answers in a shape we do not know, the whole response body is printed - and a body such as
 * {"client":{"first_name":"Jan","last_name":"Kowalski"}} would put a first name and surname in
 * the message. A surname cannot be recognised by pattern the way an e-mail address or an account
 * number can, so the key decides: the field name stays, the value goes. Which field the error is
 * about is still told; the personal data does not leave.
 */
// A bare "name" is the client's or the buyer's name as often as a product's, so it goes too.
// The second line holds what the node itself sends: seller and buyer tax codes and names, the
// signatures on a document, free text the user typed (notes, description, a line's name).
const PII_KEYS =
	/(^name$|first_?name|last_?name|full_?name|company_name|e-?mail|phone|mobile|nip|pesel|regon|street|city|post_?code|postal|address|bank_account|account_number|iban|tax_code|seller_name|signature|swift|^notes?$|file_?name|^description$|service_name|web_?site)/i;

const MAX_DEPTH = 6;

export function redactPiiValues(value: unknown, depth = 0): unknown {
	if (Array.isArray(value)) return value.map((item) => redactPiiValues(item, depth + 1));
	if (!value || typeof value !== 'object') return value;
	if (depth >= MAX_DEPTH) return '***';

	const out: Record<string, unknown> = {};
	for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
		out[key] = PII_KEYS.test(key) ? '***' : redactPiiValues(val, depth + 1);
	}
	return out;
}

const ECHO_MAX = 20;

/**
 * A value the user gave, quoted back in a node's own message: masked like an API message and cut
 * short. The message only has to show which value was wrong - the whole of it may be a client's
 * address or a pasted document, and the message travels to the execution log, the Continue On
 * Fail output and, for an AI agent, into the model's context.
 */
export function echoValue(value: unknown): string {
	const text = typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value));
	const masked = maskSensitive(text);
	return JSON.stringify(masked.length > ECHO_MAX ? `${masked.slice(0, ECHO_MAX)}...` : masked);
}
