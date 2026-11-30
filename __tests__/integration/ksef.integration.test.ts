// Tests never ship in the package, so the n8n Cloud runtime restrictions do not apply.
/* eslint-disable @n8n/community-nodes/no-restricted-globals */
// __tests__/integration/ksef.integration.test.ts
import { resolveBaseUrl } from '../../nodes/InFakt/mappers';

const API_KEY = process.env.INFAKT_KEY;
const BASE_URL = resolveBaseUrl('sandbox');
const headers = () => ({ 'X-inFakt-ApiKey': API_KEY!, accept: 'application/json' });

// KSeF requires an active KSeF integration on the account (MF token). Without one, the KSeF 2.0
// endpoints return 422 ("account not KSeF-integrated", per inFakt API docs); a configured account
// returns 200. 401/403 (scope) and 404 are also accepted as "routable". This suite asserts only
// that the KSeF 2.0 read endpoints are reachable. Send Batch / Cancel Export mutate KSeF state and
// are verified manually (see README).
//
// 410 is deliberately NOT accepted: the legacy KSeF 1.0 path /ksef/integration.json returns 410 Gone,
// so excluding it makes this test catch any regression back to a 1.0 path.
const ROUTABLE = [200, 401, 403, 404, 422];

async function getRaw(path: string): Promise<{ status: number; json: unknown }> {
	const res = await fetch(`${BASE_URL}${path}`, { headers: headers() });
	let json: unknown = null;
	try { json = await res.json(); } catch { /* non-JSON */ }
	return { status: res.status, json };
}

const describeIf = API_KEY ? describe : describe.skip;
jest.setTimeout(60_000);

describeIf('KSeF — sandbox reachability', () => {
	it('Check Integration is routable', async () => {
		const { status } = await getRaw('/ksef2/integration.json');
		expect(ROUTABLE).toContain(status);
	});

	it('Import Incomes is routable (entities envelope when 200)', async () => {
		const { status, json } = await getRaw('/ksef2/import/incomes.json?limit=5&offset=0');
		expect(ROUTABLE).toContain(status);
		if (status === 200) {
			expect(Array.isArray((json as { entities?: unknown[] }).entities)).toBe(true);
		}
	});

	it('Import Costs is routable', async () => {
		const { status } = await getRaw('/ksef2/import/costs.json?limit=5&offset=0');
		expect(ROUTABLE).toContain(status);
	});
});
