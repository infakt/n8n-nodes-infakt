// Tests never ship in the package, so the n8n Cloud runtime restrictions do not apply.
/* eslint-disable @n8n/community-nodes/no-restricted-globals */
// __tests__/integration/accountingList.integration.test.ts
import { resolveBaseUrl } from '../../nodes/InFakt/mappers';

const API_KEY = process.env.INFAKT_KEY;
const BASE_URL = resolveBaseUrl('sandbox');
const headers = () => ({ 'X-inFakt-ApiKey': API_KEY!, accept: 'application/json' });

// Accounting (JPK V7 / PIT / ZUS) is a PRODUCTION feature requiring an accounting-enabled
// account. The sandbox is expected to be empty or return 401/403. This suite asserts only
// that the List endpoints are routable and, when permitted, use the { entities } envelope.
// Mark Paid mutates a real payment state and is verified manually (see README).

async function getRaw(path: string): Promise<{ status: number; json: unknown }> {
	const res = await fetch(`${BASE_URL}${path}`, { headers: headers() });
	let json: unknown = null;
	try { json = await res.json(); } catch { /* non-JSON */ }
	return { status: res.status, json };
}

const describeIf = API_KEY ? describe : describe.skip;
jest.setTimeout(60_000);

describeIf('Accounting (JPK V7 / PIT / ZUS) — sandbox reachability', () => {
	const endpoints = [
		['JPK V7', '/saf_v7_files.json'],
		['PIT', '/income_taxes.json'],
		['ZUS', '/insurance_fees.json'],
	] as const;

	for (const [label, path] of endpoints) {
		it(`${label} list endpoint is routable (200 with entities, or 401/403/404)`, async () => {
			const { status, json } = await getRaw(`${path}?limit=5&offset=0`);
			expect([200, 401, 403, 404]).toContain(status);
			if (status === 200) {
				expect(Array.isArray((json as { entities?: unknown[] }).entities)).toBe(true);
			}
		});
	}
});
