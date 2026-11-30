import type { INode, JsonObject } from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';
import { assertAsyncSucceeded, handleApiError, makeErrorHandler } from '../nodes/InFakt/errors';

const MOCK_NODE: INode = {
	id: 'test-node',
	name: 'Test Node',
	type: '@infakt/n8n-nodes-infakt.inFakt',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

const OPTS = { entityLabel: 'Resource', scopes: 'api:invoices:write' };

describe('handleApiError — sensitive-data masking', () => {
	it('does not expose the API key from config.headers in the thrown NodeApiError', () => {
		const fakeError = {
			httpCode: '404',
			config: {
				headers: {
					'X-inFakt-ApiKey': 'SECRETKEY',
					'Content-Type': 'application/json',
				},
			},
		};

		let thrown: unknown;
		try {
			handleApiError(fakeError, MOCK_NODE, OPTS);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(NodeApiError);
		const serialized = JSON.stringify(thrown);
		expect(serialized).not.toContain('SECRETKEY');
	});

	it('masks NIP echoed in 422 validation error message', () => {
		const nip = '0002220007';
		const fakeError = {
			httpCode: '422',
			config: {
				headers: { 'X-inFakt-ApiKey': 'SECRETKEY' },
			},
			response: {
				body: {
					errors: {
						nip: [`${nip} is invalid`],
					},
				},
			},
		};

		let thrown: unknown;
		try {
			handleApiError(fakeError, MOCK_NODE, OPTS);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(NodeApiError);
		const err = thrown as NodeApiError;
		// The human-readable message must not contain the raw NIP
		expect(err.message).not.toContain(nip);
		// The full serialized error must not contain the API key
		expect(JSON.stringify(thrown)).not.toContain('SECRETKEY');
	});

	it('masks email echoed in 422 validation error message', () => {
		const email = 'jan@firma.pl';
		const fakeError = {
			httpCode: '422',
			config: {
				headers: { 'X-inFakt-ApiKey': 'SECRETKEY' },
			},
			response: {
				body: {
					errors: {
						email: [`${email} already taken`],
					},
				},
			},
		};

		let thrown: unknown;
		try {
			handleApiError(fakeError, MOCK_NODE, OPTS);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(NodeApiError);
		const err = thrown as NodeApiError;
		expect(err.message).not.toContain(email);
		expect(JSON.stringify(thrown)).not.toContain('SECRETKEY');
	});

	it('does not expose API key from request.headers', () => {
		const fakeError = {
			httpCode: '500',
			request: {
				headers: { 'X-inFakt-ApiKey': 'SECRETKEY' },
			},
		};

		let thrown: unknown;
		try {
			handleApiError(fakeError, MOCK_NODE, OPTS);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(NodeApiError);
		expect(JSON.stringify(thrown)).not.toContain('SECRETKEY');
	});

	it('does not expose API key from response.request.headers', () => {
		const fakeError = {
			httpCode: '403',
			response: {
				request: {
					headers: { 'X-inFakt-ApiKey': 'SECRETKEY' },
				},
			},
		};

		let thrown: unknown;
		try {
			handleApiError(fakeError, MOCK_NODE, OPTS);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(NodeApiError);
		expect(JSON.stringify(thrown)).not.toContain('SECRETKEY');
	});

	it('does not mutate the original error object', () => {
		const originalHeaders = { 'X-inFakt-ApiKey': 'SECRETKEY' };
		const fakeError = {
			httpCode: '401',
			config: { headers: originalHeaders },
		};

		try {
			handleApiError(fakeError, MOCK_NODE, OPTS);
		} catch {
			// expected
		}

		// Original must not have been mutated
		expect(originalHeaders['X-inFakt-ApiKey']).toBe('SECRETKEY');
	});
});

describe('handleApiError - 422 detail extraction', () => {
	function messageFor(body: unknown): string {
		try {
			handleApiError({ httpCode: '422', response: { body } }, MOCK_NODE, OPTS);
		} catch (e) {
			return (e as Error).message;
		}
		throw new Error('handleApiError did not throw');
	}

	it('reads the shapes inFakt uses instead of falling back to a generic message', () => {
		expect(messageFor({ errors: { client_id: ['Proszę wybrać klienta.'] } })).toContain('client_id: Proszę wybrać klienta.');
		expect(messageFor({ error: 'Faktura jest już zaksięgowana' })).toContain('Faktura jest już zaksięgowana');
		expect(messageFor({ invoice_errors: { classification_symbol: ['brak'] } })).toContain('classification_symbol: brak');
		expect(messageFor({ message: 'Konto bankowe jest wymagane' })).toContain('Konto bankowe jest wymagane');
	});

	// The KSeF 2.0 endpoints wrap the reason in { result, data, _meta } - production answers in
	// exactly these two shapes. The envelope itself printed as raw JSON is what this replaces.
	it('reads the reason the KSeF 2.0 envelope keeps under _meta', () => {
		const missing = messageFor({
			result: 'error',
			data: null,
			_meta: { message: 'Brak aktywnej integracji z KSeF na koncie użytkownika.', code: 422, reason: 'integration_missing', errors: null },
		});
		expect(missing).toBe('Validation error: Brak aktywnej integracji z KSeF na koncie użytkownika.');

		const invalid = messageFor({
			result: 'error',
			data: null,
			_meta: { message: 'Wprowadzone dane są nieprawidłowe.', code: 400, reason: 'validation_failed', errors: { to: ['nie może być puste'] } },
		});
		expect(invalid).toBe('Validation error: to: nie może być puste');
	});

	// KSeF Import By Number answers 422 with a bare array as the whole body, holding one
	// Ruby-inspected hash as text - this is the response verbatim (sandbox, 2026-11-05).
	const KSEF_IMPORT_BODY = [
		'{message: "Brak aktywnej integracji z KSeF na koncie użytkownika.", code: 422, reason: "unprocessable_entity", ' +
			'errors: {"result" => "error", "data" => nil, "_meta" => {"message" => "Brak aktywnej integracji z KSeF na koncie użytkownika.", ' +
			'"code" => 422, "reason" => "integration_missing", "errors" => nil}}}',
	];

	it('takes the message out of the Ruby-inspected hash KSeF Import By Number returns', () => {
		expect(messageFor(KSEF_IMPORT_BODY)).toBe('Validation error: Brak aktywnej integracji z KSeF na koncie użytkownika.');
		expect(messageFor({ errors: KSEF_IMPORT_BODY })).toBe(
			'Validation error: Brak aktywnej integracji z KSeF na koncie użytkownika.',
		);
		expect(messageFor({ errors: ['{"message" => "Zły numer \\"KSeF\\"", "code" => 422}'] })).toBe(
			'Validation error: Zły numer "KSeF"',
		);
	});

	// A request made for a file (PDF, KSeF XML) gets its error body as bytes: it used to be
	// printed as {"0":123,"1":34,...} and cut off after a few dozen bytes.
	it('reads an error body that arrived as bytes', () => {
		const json = '{"error":"Nieprawidłowe parametry.","errors":{"print_type":["jest nieprawidłowe"]}}';
		const expected = 'Validation error: print_type: jest nieprawidłowe';
		expect(messageFor(Buffer.from(json))).toBe(expected);
		const bytes = new TextEncoder().encode(json);
		expect(messageFor(bytes)).toBe(expected);
		expect(messageFor(bytes.buffer)).toBe(expected);
		expect(messageFor(Buffer.from(json).toJSON())).toBe(expected);
		expect(messageFor(Buffer.from('Nieprawidłowe parametry.'))).toBe('Validation error: Nieprawidłowe parametry.');
	});

	it('joins a bare array of plain messages', () => {
		expect(messageFor(['Brak numeru', 'Zła data'])).toBe('Validation error: Brak numeru; Zła data');
	});

	it('leaves an ordinary message that only starts with a brace alone', () => {
		expect(messageFor({ errors: ['{nip} jest niepoprawny'] })).toBe('Validation error: {nip} jest niepoprawny');
	});

	it('shows the raw body rather than swallowing an unknown shape', () => {
		const msg = messageFor({ reason: 'accounting_period_closed' });
		expect(msg).toContain('accounting_period_closed');
		expect(msg).not.toContain('could not be processed');
	});

	it('still says something sensible when there is no body at all', () => {
		expect(messageFor(undefined)).toContain('no details');
		expect(messageFor({})).toContain('no details');
	});

	it('reads the body out of a NodeApiError, which parks it on context.data', () => {
		let thrown = '';
		try {
			handleApiError(
				{ httpCode: '422', context: { data: { error: 'Szybkie płatności nie są włączone' } } },
				MOCK_NODE,
				OPTS,
			);
		} catch (e) {
			thrown = (e as Error).message;
		}
		expect(thrown).toContain('Szybkie płatności nie są włączone');
	});

	it('reads an axios-shaped response.data and a dug-out description', () => {
		let fromData = '';
		try {
			handleApiError({ httpCode: '422', response: { data: { errors: { base: ['nie'] } } } }, MOCK_NODE, OPTS);
		} catch (e) {
			fromData = (e as Error).message;
		}
		expect(fromData).toContain('base: nie');

		let fromDescription = '';
		try {
			handleApiError({ httpCode: '422', description: 'Konto nie ma usługi księgowej' }, MOCK_NODE, OPTS);
		} catch (e) {
			fromDescription = (e as Error).message;
		}
		expect(fromDescription).toContain('Konto nie ma usługi księgowej');
	});

	it('names the keys it did find when nothing holds a reason', () => {
		let thrown = '';
		try {
			handleApiError({ httpCode: '422', context: {}, oddField: 1 }, MOCK_NODE, OPTS);
		} catch (e) {
			thrown = (e as Error).message;
		}
		expect(thrown).toContain('oddField');
	});

	it('caps a long body so the message stays readable', () => {
		const msg = messageFor({ junk: 'x'.repeat(1000) });
		expect(msg.length).toBeLessThan(400);
		expect(msg).toContain('...');
	});
});

describe('handleApiError - one message per status code', () => {
	function messageForStatus(httpCode: string, extra: Record<string, unknown> = {}): string {
		try {
			handleApiError({ httpCode, ...extra }, MOCK_NODE, OPTS);
		} catch (e) {
			return (e as Error).message;
		}
		throw new Error('handleApiError did not throw');
	}

	// Every code inFakt documents gets a line a user can act on. 429 in particular used to fall
	// through to n8n's generic wording even though it only ever reaches here after the retries
	// in infaktRequest have been spent.
	it.each([
		['400', /^Bad request:/],
		['401', /Invalid API key/],
		['402', /account plan does not cover/],
		['403', /missing required scope \(api:invoices:write\)/],
		['404', /^Resource not found\.$/],
		['406', /406 Not Acceptable/],
		['422', /^Validation error:/],
		['423', /^Resource is locked/],
		['429', /Rate limit exceeded/],
		['500', /try again later/],
		['503', /try again later/],
	])('maps %s onto a message of its own', (httpCode, expected) => {
		expect(messageForStatus(httpCode)).toMatch(expected);
	});

	it('tells a rate-limited user that retrying was already tried', () => {
		expect(messageForStatus('429')).toMatch(/retried/);
	});

	it('passes the API reason through on 400, the same way it does on 422', () => {
		const msg = messageForStatus('400', { response: { body: { errors: { limit: ['musi być liczbą'] } } } });
		expect(msg).toContain('limit: musi być liczbą');
	});

	// inFakt also answers 403 for things no scope fixes - an account whose accounting data is not
	// filled in is refused JPK, PIT and ZUS alike. Blaming the key's scopes sends the user the
	// wrong way, so its own reason wins whenever it gives one.
	it('passes the API reason through on 403 instead of guessing at scopes', () => {
		const msg = messageForStatus('403', {
			context: { data: { error: 'Uzupełnij dane księgowe aby zobaczyć zawartość tej sekcji.' } },
		});
		expect(msg).toBe('Access denied by inFakt: Uzupełnij dane księgowe aby zobaczyć zawartość tej sekcji.');
	});

	it('keeps the original wording when the status is one we do not map', () => {
		expect(messageForStatus('418', { message: 'I am a teapot' })).toBe('I am a teapot');
	});
});

describe('handleApiError - the API payload stays out of the thrown error', () => {
	const BODY = {
		client: { first_name: 'Jan', last_name: 'Kowalski', email: 'jan@firma.pl' },
		errors: { base: ['Faktura jest zablokowana'] },
	};

	function thrownFor(error: Record<string, unknown>): NodeApiError {
		try {
			handleApiError(error, MOCK_NODE, OPTS);
		} catch (e) {
			return e as NodeApiError;
		}
		throw new Error('handleApiError did not throw');
	}

	it('does not republish the response body n8n parks on context.data', () => {
		const err = thrownFor({ httpCode: '422', context: { data: BODY } });
		expect(err.message).toContain('base: Faktura jest zablokowana');
		expect(JSON.stringify(err)).not.toContain('Kowalski');
		expect(err.description ?? '').not.toContain('Kowalski');
	});

	it('does not republish an axios-shaped response.data either', () => {
		const err = thrownFor({ httpCode: '422', response: { data: BODY } });
		expect(JSON.stringify(err)).not.toContain('jan@firma.pl');
	});

	it('does not carry the request over either, query string and headers included', () => {
		const err = thrownFor({
			httpCode: '404',
			config: {
				url: 'https://api.infakt.pl/api/v3/clients.json?q%5Bnip_eq%5D=0002220007',
				headers: { 'X-inFakt-ApiKey': 'SECRETKEY' },
			},
		});
		const serialized = JSON.stringify(err);
		expect(serialized).not.toContain('0002220007');
		expect(serialized).not.toContain('SECRETKEY');
	});

	it('drops the customer data out of an unrecognised body but keeps the field names', () => {
		const err = thrownFor({ httpCode: '422', response: { body: { client: { last_name: 'Kowalski' } } } });
		expect(err.message).toContain('last_name');
		expect(err.message).not.toContain('Kowalski');
	});
});

describe('assertAsyncSucceeded', () => {
	function check(status: JsonObject): void {
		assertAsyncSucceeded(status, MOCK_NODE, OPTS);
	}

	it('lets a finished task through', () => {
		expect(() => check({ processing_code: 200, invoice_uuid: 'inv-1' })).not.toThrow();
	});

	it('lets the initial POST response through, which carries no processing code at all', () => {
		expect(() => check({ invoice_task_reference_number: 'ref-1' })).not.toThrow();
	});

	// The poll budget is a timeout, not a verdict. Failing here would turn a slow task into a
	// broken workflow, and the reference is still good for Get Async Status.
	it('lets an unfinished task through when the poll budget ran out', () => {
		expect(() => check({ processing_code: 140, completed: false })).not.toThrow();
	});

	it('fails a task that ended with a refusal, quoting the API', () => {
		expect(() =>
			check({
				processing_code: 422,
				processing_description: 'Nie udało się stworzyć faktury',
				invoice_errors: { bank_name: ['Proszę podać nazwę banku.'] },
			}),
		).toThrow('bank_name: Proszę podać nazwę banku.');
	});

	it('fails on errors carried alongside an in-progress code', () => {
		expect(() => check({ processing_code: 140, invoice_errors: { base: ['nie'] } })).toThrow('base: nie');
	});

	it('fails on a bare failure code, falling back to whatever the payload says', () => {
		expect(() => check({ processing_code: 500, processing_description: 'Coś poszło nie tak' })).toThrow(
			'Coś poszło nie tak',
		);
	});

	it('does not put the customer data from a failed payload into the message', () => {
		expect(() => check({ processing_code: 422, client: { last_name: 'Kowalski' } })).toThrow(/last_name/);
		expect(() => check({ processing_code: 422, client: { last_name: 'Kowalski' } })).not.toThrow(/Kowalski/);
	});
});

describe('handleApiError - masking survives truncation', () => {
	function messageOf(error: unknown): string {
		try {
			handleApiError(error, MOCK_NODE, OPTS);
		} catch (e) {
			return (e as Error).message;
		}
		return '';
	}

	it('masks an e-mail that straddles the length cap', () => {
		const text = `${'x'.repeat(290)} jan.kowalski@example.com`;
		const message = messageOf({ httpCode: '422', response: { body: { message: text } } });
		expect(message).not.toMatch(/jan\.kow/);
		expect(message).not.toContain('example');
	});

	it('masks an account number that straddles the length cap', () => {
		const text = `${'x'.repeat(285)} 61109010140000071219812874`;
		const message = messageOf({ httpCode: '422', response: { body: { message: text } } });
		expect(message).not.toMatch(/6110901014/);
	});

	it('shows a nested error object by shape, without [object Object] and without personal data', () => {
		const message = messageOf({
			httpCode: '422',
			response: { body: { errors: { client: { first_name: 'Jan', reason: 'invalid' } } } },
		});
		expect(message).not.toContain('[object Object]');
		expect(message).not.toContain('Jan');
		expect(message).toContain('invalid');
	});
});

describe('makeErrorHandler', () => {
	const handle = makeErrorHandler({ entityLabel: 'Bank Account', scopes: 'api:sensitive:bank_accounts:read' });

	it('names the resource on 404 and 423', () => {
		expect(() => handle({ httpCode: '404' }, MOCK_NODE)).toThrow('Bank Account not found.');
		expect(() => handle({ httpCode: '423' }, MOCK_NODE)).toThrow(/^Bank Account is locked/);
	});

	it('points a 403 to the scopes it was given', () => {
		expect(() => handle({ httpCode: '403' }, MOCK_NODE)).toThrow(/api:sensitive:bank_accounts:read/);
	});
});

// inFakt documents 401, not 403, for a key that lacks the scope an operation needs.
describe('401 names the scopes as well', () => {
	it('points at the scopes alongside an invalid key', () => {
		const handle = makeErrorHandler({ entityLabel: 'Cost', scopes: 'api:costs:read, api:costs:write' });
		expect(() => handle({ httpCode: '401' }, MOCK_NODE)).toThrow(
			/Invalid API key, or the key lacks the scope this operation needs \(api:costs:read, api:costs:write\)/,
		);
	});

	it('names the one scope inFakt says is missing', () => {
		const handle = makeErrorHandler({ entityLabel: 'Cost', scopes: 'api:costs:read, api:costs:write' });
		const body = { error: 'Twój klucz API nie ma odpowiednich uprawnień: api:sensitive:bank_accounts:read' };
		expect(() => handle({ httpCode: '401', response: { body } }, MOCK_NODE)).toThrow(
			'The API key lacks the scope api:sensitive:bank_accounts:read. Tick it for the key in inFakt under Settings > API.',
		);
	});

	it('keeps the general hint when inFakt names no scope', () => {
		const handle = makeErrorHandler({ entityLabel: 'Cost', scopes: 'api:costs:read' });
		const body = { error: 'Nieprawidłowy klucz API' };
		expect(() => handle({ httpCode: '401', response: { body } }, MOCK_NODE)).toThrow(/Invalid API key, or the key lacks/);
	});
});
