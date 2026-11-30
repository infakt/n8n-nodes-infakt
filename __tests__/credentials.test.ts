import { InFaktApi } from '../credentials/InFaktApi.credentials';
import { resolveBaseUrl } from '../nodes/InFakt/mappers';
import { assertInfaktUrl } from '../nodes/InFakt/http';

const cred = new InFaktApi();

// Evaluates a `={{ ... }}` credential expression the way n8n does, against $credentials only.
function evaluate(expression: string, credentials: Record<string, unknown>): unknown {
	const body = expression.replace(/^=\{\{/, '').replace(/\}\}$/, '');
	// Test-only: the expressions come from our own credential class, never from user input.
	// eslint-disable-next-line @n8n/community-nodes/no-dangerous-functions
	return new Function('$credentials', `return (${body});`)(credentials);
}

describe('InFaktApi credential', () => {
	it('is registered as inFaktApi', () => {
		expect(cred.name).toBe('inFaktApi');
		expect(cred.displayName).toBe('inFakt API');
	});

	it('asks for a required, masked API key', () => {
		const apiKey = cred.properties.find((p) => p.name === 'apiKey');
		expect(apiKey).toMatchObject({ type: 'string', required: true, typeOptions: { password: true } });
	});

	it('offers production and sandbox, production by default', () => {
		const env = cred.properties.find((p) => p.name === 'environment');
		expect(env?.default).toBe('production');
		expect(env?.options?.map((o) => (o as { value: string }).value)).toEqual(['production', 'sandbox']);
	});

	describe('authenticate', () => {
		it('sends the key only in the X-inFakt-ApiKey header', () => {
			expect(cred.authenticate).toEqual({
				type: 'generic',
				properties: { headers: { 'X-inFakt-ApiKey': '={{$credentials.apiKey}}' } },
			});
		});

		it('resolves the header to the stored key', () => {
			const value = cred.authenticate.properties.headers!['X-inFakt-ApiKey'] as string;
			expect(evaluate(value, { apiKey: 'k-123' })).toBe('k-123');
		});
	});

	describe('test request', () => {
		it('checks the key with GET /account/details.json', () => {
			expect(cred.test.request).toMatchObject({ method: 'GET', url: '/account/details.json' });
		});

		it.each(['production', 'sandbox'])('points %s at the same base URL the node uses', (environment) => {
			const baseURL = evaluate(cred.test.request.baseURL as string, { environment });
			expect(baseURL).toBe(resolveBaseUrl(environment));
			expect(() => assertInfaktUrl(`${baseURL}${cred.test.request.url}`)).not.toThrow();
		});
	});
});
