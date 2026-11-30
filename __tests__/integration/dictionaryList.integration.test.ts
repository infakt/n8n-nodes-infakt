// Tests never ship in the package, so the n8n Cloud runtime restrictions do not apply.
/* eslint-disable @n8n/community-nodes/no-restricted-globals */
import { resolveBaseUrl } from '../../nodes/InFakt/mappers';

const API_KEY = process.env.INFAKT_KEY;
const BASE_URL = resolveBaseUrl('sandbox');
const headers = () => ({ 'X-inFakt-ApiKey': API_KEY!, 'Content-Type': 'application/json' });

async function apiGet<T = Record<string, unknown>>(path: string): Promise<T> {
	const res = await fetch(`${BASE_URL}${path}`, { headers: headers() });
	if (!res.ok) throw new Error(`GET ${path} → ${res.status}: ${await res.text()}`);
	return res.json() as Promise<T>;
}

// The list envelope is asserted here (not assumed). All other inFakt list
// endpoints wrap rows in { entities: [...] }; this test confirms the dictionaries
// follow the same convention so infaktRequestAllPages can read response.entities.
interface DictionaryList { entities?: unknown[]; [k: string]: unknown }

const describeIf = API_KEY ? describe : describe.skip;
jest.setTimeout(30_000);

describeIf('Dictionaries – sandbox API', () => {
	it('GET /gtus.json returns an entities array', async () => {
		const res = await apiGet<DictionaryList>('/gtus.json');
		expect(Array.isArray(res.entities)).toBe(true);
	});

	it('GET /gtus/selected.json returns an entities array', async () => {
		const res = await apiGet<DictionaryList>('/gtus/selected.json');
		expect(Array.isArray(res.entities)).toBe(true);
	});

	it('GET /countries.json returns an entities array', async () => {
		const res = await apiGet<DictionaryList>('/countries.json');
		expect(Array.isArray(res.entities)).toBe(true);
	});

	it('GET /flat_rates.json returns an entities array', async () => {
		const res = await apiGet<DictionaryList>('/flat_rates.json');
		expect(Array.isArray(res.entities)).toBe(true);
	});
});
