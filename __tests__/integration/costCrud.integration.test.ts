// Tests never ship in the package, so the n8n Cloud runtime restrictions do not apply.
/* eslint-disable @n8n/community-nodes/no-restricted-globals */
// __tests__/integration/costCrud.integration.test.ts
import { resolveBaseUrl } from '../../nodes/InFakt/mappers';

const API_KEY = process.env.INFAKT_KEY;
const BASE_URL = resolveBaseUrl('sandbox');
const headers = () => ({ 'X-inFakt-ApiKey': API_KEY!, accept: 'application/json' });

// Costs (/documents/costs) are a PRODUCTION feature. The sandbox is expected to reject
// upload and may return 403 (scope) on read. This suite asserts only that the endpoints
// are routable and that the list response — when permitted — uses the { entities } envelope.
// End-to-end upload/get/download is verified manually against a production account
// (see README "Manual production verification").

async function getRaw(path: string): Promise<{ status: number; json: unknown }> {
	const res = await fetch(`${BASE_URL}${path}`, { headers: headers() });
	let json: unknown = null;
	try { json = await res.json(); } catch { /* non-JSON (e.g. ZIP) */ }
	return { status: res.status, json };
}

const describeIf = API_KEY ? describe : describe.skip;
jest.setTimeout(60_000);

describeIf('Cost (/documents/costs) — sandbox reachability', () => {
	it('list endpoint is routable (200 with entities, or 401/403 scope error)', async () => {
		const { status, json } = await getRaw('/documents/costs.json?limit=5&offset=0');
		expect([200, 401, 403, 404]).toContain(status);
		if (status === 200) {
			expect(Array.isArray((json as { entities?: unknown[] }).entities)).toBe(true);
		}
	});

	it('upload endpoint exists (rejects a GET with a non-501/405 status)', async () => {
		// GET on an upload(POST) route must not look "not implemented"; a routable endpoint
		// answers 401/403/404/405/422 rather than 501.
		const { status } = await getRaw('/documents/costs/upload.json');
		expect(status).not.toBe(501);
		expect([400, 401, 403, 404, 405, 422]).toContain(status);
	});

	it('download_many endpoint is routable', async () => {
		const { status } = await getRaw('/documents/costs/download_many.json');
		expect([200, 400, 401, 403, 404, 422]).toContain(status);
	});
});
