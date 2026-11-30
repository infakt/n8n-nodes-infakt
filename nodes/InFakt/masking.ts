/**
 * Kolejność ma znaczenie: dłuższe wzorce idą pierwsze. Numer rachunku to 26 cyfr, które wzorzec
 * telefonu chętnie połknie - i opisze jako numer telefonu. Dane są wtedy tak czy owak zasłonięte,
 * ale komunikat kieruje czytelnika na niewłaściwe pole.
 */
// Daty (2026-11-05, także z godziną) wzorzec telefonu brał za numer i komunikat o dacie
// sprzedaży mówił wtedy o telefonie. Odkładamy je na bok przed maskowaniem i wstawiamy z powrotem.
const DATE = /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?\b/g;

// Names, street addresses and cities in free text have no shape a pattern could find. They are
// left to redactPiiValues, which drops them by field name wherever inFakt sends a structure.
export function maskSensitive(input: string): string {
	const dates: string[] = [];
	const held = input.replace(DATE, (d) => `\u0000${dates.push(d) - 1}\u0000`);
	return held
		// email (najpierw), także z polskimi znakami przed @
		.replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu, '***@***')
		.replace(/\b(?:[A-Za-z]{2})?(?:\d[\s-]?){25}\d\b/g, '*** account ***') // IBAN / NRB, 26 cyfr
		// IBAN innego kraju: litery kraju, 2 cyfry kontrolne i do 30 znaków, także liter (GB29NWBK...)
		.replace(/\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]){11,30}\b/g, '*** account ***')
		// NIP UE z prefiksem kraju i literami (DE123456789, ATU12345678, FRXX123456789)
		.replace(/\b[A-Z]{2}(?=[A-Z0-9]*\d{6})[A-Z0-9]{8,12}\b/g, '*** tax id ***')
		.replace(/\b\d{11}\b/g, '***********')                                // PESEL
		.replace(/\b\d{10}\b/g, '**********')                                 // NIP / 10 cyfr
		.replace(/\+?\d[\d\s-]{7,}\d/g, '*** phone ***')                      // telefon
		// eslint-disable-next-line no-control-regex
		.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => dates[Number(i)]);
}

/**
 * Pola, których wartość jest danymi klienta, a nie powodem błędu. Gdy API odpowie kształtem,
 * którego nie znamy, wypisujemy całe ciało odpowiedzi - a ciało w rodzaju
 * {"client":{"first_name":"Jan","last_name":"Kowalski"}} umieściłoby w komunikacie imię
 * i nazwisko. Nazwiska nie da się rozpoznać wzorcem tak jak adresu e-mail czy numeru konta,
 * więc decyduje klucz: zostawiamy nazwę pola, usuwamy wartość. Informacja „o które pole chodzi"
 * zostaje, dane osobowe nie wychodzą.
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
