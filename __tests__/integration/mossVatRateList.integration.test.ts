// Tests never ship in the package, so the n8n Cloud runtime restrictions do not apply.
/* eslint-disable @n8n/community-nodes/no-restricted-globals */
import { resolveBaseUrl } from '../../nodes/InFakt/mappers';

const API_KEY = process.env.INFAKT_KEY;
const BASE_URL = resolveBaseUrl('sandbox');

const headers = () => ({ 'X-inFakt-ApiKey': API_KEY!, 'Content-Type': 'application/json' });

async function apiGet<T = Record<string, unknown>>(path: string, qs?: Record<string, string | number>): Promise<T> {
	const url = new URL(`${BASE_URL}${path}`);
	if (qs) {
		for (const [k, v] of Object.entries(qs)) {
			url.searchParams.set(k, String(v));
		}
	}
	const res = await fetch(url.toString(), { headers: headers() });
	if (!res.ok) throw new Error(`GET ${path} → ${res.status}: ${await res.text()}`);
	return res.json() as Promise<T>;
}

// API docs say value is string, but sandbox returns number — trust what the API actually sends.
interface MossVatRate { id: number; country: string; value: number; reduced: boolean; [k: string]: unknown }
interface MossVatRateList {
	entities: MossVatRate[];
	metainfo: { count: number; total_count: number; next: string; previous: string };
}

const describeIf = API_KEY ? describe : describe.skip;
jest.setTimeout(30_000);

describeIf('MOSS VAT Rates – sandbox API', () => {
	let firstPage: MossVatRateList;

	beforeAll(async () => {
		firstPage = await apiGet<MossVatRateList>('/moss_vat_rates.json', { limit: 10, offset: 0 });
	});

	it('returns entities array and metainfo', () => {
		expect(Array.isArray(firstPage.entities)).toBe(true);
		expect(firstPage.entities.length).toBeGreaterThan(0);
		expect(firstPage.metainfo.total_count).toBeGreaterThan(0);
	});

	it('each rate has id (number), country (2-char string), value (number), reduced (boolean)', () => {
		for (const rate of firstPage.entities) {
			expect(typeof rate.id).toBe('number');
			expect(typeof rate.country).toBe('string');
			expect(rate.country).toHaveLength(2);
			expect(typeof rate.value).toBe('number');
			expect(typeof rate.reduced).toBe('boolean');
		}
	});

	it('pagination: total_count reflects all EU country rates (>=27)', () => {
		expect(firstPage.metainfo.total_count).toBeGreaterThanOrEqual(27);
	});

	it('offset pagination returns different records', async () => {
		const page2 = await apiGet<MossVatRateList>('/moss_vat_rates.json', { limit: 10, offset: 10 });
		const page1Ids = firstPage.entities.map((r) => r.id);
		const page2Ids = page2.entities.map((r) => r.id);
		const overlap = page1Ids.filter((id) => page2Ids.includes(id));
		expect(overlap).toHaveLength(0);
	});

	it('includes both standard and reduced rates (reduced: true and false present)', async () => {
		const all = await apiGet<MossVatRateList>('/moss_vat_rates.json', { limit: 100, offset: 0 });
		const hasStandard = all.entities.some((r) => r.reduced === false);
		const hasReduced = all.entities.some((r) => r.reduced === true);
		expect(hasStandard).toBe(true);
		expect(hasReduced).toBe(true);
	});
});
