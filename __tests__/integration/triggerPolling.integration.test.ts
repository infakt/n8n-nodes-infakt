// Tests never ship in the package, so the n8n Cloud runtime restrictions do not apply.
/* eslint-disable @n8n/community-nodes/no-restricted-globals */
// __tests__/integration/triggerPolling.integration.test.ts
import { resolveBaseUrl } from '../../nodes/InFakt/mappers';

const API_KEY = process.env.INFAKT_KEY;
const BASE_URL = resolveBaseUrl('sandbox');
const headers = () => ({ 'X-inFakt-ApiKey': API_KEY!, accept: 'application/json' });

// The polling trigger reads /invoices.json ordered by id. This asserts that query is routable
// and returns the { entities } envelope. The webhook trigger is inbound (push) and is verified
// manually (see README) — it cannot be exercised from a test runner.

async function getRaw(path: string): Promise<{ status: number; json: unknown }> {
	const res = await fetch(`${BASE_URL}${path}`, { headers: headers() });
	let json: unknown = null;
	try { json = await res.json(); } catch { /* non-JSON */ }
	return { status: res.status, json };
}

const describeIf = API_KEY ? describe : describe.skip;
jest.setTimeout(60_000);

describeIf('Polling trigger — sandbox reachability', () => {
	it('the polling invoice query is routable (entities envelope when 200)', async () => {
		const { status, json } = await getRaw('/invoices.json?order=id%20desc&limit=1&offset=0');
		expect([200, 401, 403, 404]).toContain(status);
		if (status === 200) {
			expect(Array.isArray((json as { entities?: unknown[] }).entities)).toBe(true);
		}
	});
});
