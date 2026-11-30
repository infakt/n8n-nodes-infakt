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

// rate is returned as a string by the API ("23.0"), not a number
interface VatRate { id: number; name: string; symbol: string; rate: string; valid_from: string; valid_until: string | null; [k: string]: unknown }
interface VatRateList { entities: VatRate[]; [k: string]: unknown }

const describeIf = API_KEY ? describe : describe.skip;
jest.setTimeout(30_000);

describeIf('VAT Rates – sandbox API', () => {
	let rates: VatRate[];

	beforeAll(async () => {
		const res = await apiGet<VatRateList>('/vat_rates.json', { limit: 100, offset: 0 });
		rates = res.entities;
	});

	it('returns a non-empty list via GET /vat_rates.json', () => {
		expect(Array.isArray(rates)).toBe(true);
		expect(rates.length).toBeGreaterThan(0);
	});

	it('each rate has id (number), name, symbol and rate (string)', () => {
		for (const rate of rates) {
			expect(typeof rate.id).toBe('number');
			expect(typeof rate.name).toBe('string');
			expect(typeof rate.symbol).toBe('string');
			expect(typeof rate.rate).toBe('string');
		}
	});

	it('each rate has valid_from date and nullable valid_until', () => {
		for (const rate of rates) {
			expect(typeof rate.valid_from).toBe('string');
			expect(rate.valid_until === null || typeof rate.valid_until === 'string').toBe(true);
		}
	});

	it('includes expected symbols: 23, 8, 5, 0, zw, np, oo', () => {
		const symbols = rates.map((r) => r.symbol);
		for (const expected of ['23', '8', '5', '0', 'zw', 'np', 'oo']) {
			expect(symbols).toContain(expected);
		}
	});
});
