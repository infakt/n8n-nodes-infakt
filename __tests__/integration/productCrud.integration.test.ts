// Tests never ship in the package, so the n8n Cloud runtime restrictions do not apply.
/* eslint-disable @n8n/community-nodes/no-restricted-globals */
import { resolveBaseUrl } from '../../nodes/InFakt/mappers';

const API_KEY = process.env.INFAKT_KEY;
const BASE_URL = resolveBaseUrl('sandbox');

const headers = () => ({ 'X-inFakt-ApiKey': API_KEY!, 'Content-Type': 'application/json' });

async function apiPost<T = Record<string, unknown>>(path: string, body: object): Promise<T> {
	const res = await fetch(`${BASE_URL}${path}`, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
	if (!res.ok) throw new Error(`POST ${path} → ${res.status}: ${await res.text()}`);
	return res.json() as Promise<T>;
}
async function apiGet<T = Record<string, unknown>>(path: string): Promise<T> {
	const res = await fetch(`${BASE_URL}${path}`, { headers: headers() });
	if (!res.ok) throw new Error(`GET ${path} → ${res.status}: ${await res.text()}`);
	return res.json() as Promise<T>;
}
async function apiGetStatus(path: string): Promise<number> {
	const res = await fetch(`${BASE_URL}${path}`, { headers: headers() });
	return res.status;
}
async function apiPut<T = Record<string, unknown>>(path: string, body: object): Promise<T> {
	const res = await fetch(`${BASE_URL}${path}`, { method: 'PUT', headers: headers(), body: JSON.stringify(body) });
	if (!res.ok) throw new Error(`PUT ${path} → ${res.status}: ${await res.text()}`);
	return res.json() as Promise<T>;
}
async function apiDelete(path: string): Promise<number> {
	const res = await fetch(`${BASE_URL}${path}`, { method: 'DELETE', headers: headers() });
	return res.status;
}
async function safeDelete(path: string): Promise<void> {
	try { await apiDelete(path); } catch { /* ignore */ }
}

const RUN_ID = Date.now();

const PRODUCT_DATA = {
	product: {
		name: `Test Product ${RUN_ID}`,
		unit: 'godz.',
		tax_symbol: '23',
		unit_net_price: 50000,
		symbol: `TP-${RUN_ID}`,
	},
};

interface ProductResponse { id: number; uuid: string; name: string; unit: string; tax_symbol: string; unit_net_price: number; symbol?: string | null; [k: string]: unknown }
interface ProductList { entities: ProductResponse[]; metainfo: Record<string, unknown>; [k: string]: unknown }

const describeIf = API_KEY ? describe : describe.skip;
jest.setTimeout(60_000);

describeIf('Product CRUD – sandbox API', () => {
	let productUuid: string;

	afterAll(async () => {
		if (productUuid) await safeDelete(`/products/${productUuid}.json`);
	});

	it('creates a product via POST /products.json', async () => {
		const res = await apiPost<ProductResponse>('/products.json', PRODUCT_DATA);
		expect(res.uuid).toBeDefined();
		expect(res.name).toBe(PRODUCT_DATA.product.name);
		expect(res.tax_symbol).toBe('23');
		productUuid = res.uuid;
	});

	it('gets the product by UUID', async () => {
		const res = await apiGet<ProductResponse>(`/products/${productUuid}.json`);
		expect(res.uuid).toBe(productUuid);
		expect(res.unit_net_price).toBe(50000);
		expect(res.tax_symbol).toBe('23');
		expect(res.unit).toBe('godz.');
	});

	it('updates product unit_net_price via PUT /products/{uuid}.json', async () => {
		await apiPut(`/products/${productUuid}.json`, {
			product: { unit_net_price: 75000 },
		});
		const res = await apiGet<ProductResponse>(`/products/${productUuid}.json`);
		expect(res.unit_net_price).toBe(75000);
	});

	it('lists products via GET /products.json and finds the created one', async () => {
		const res = await apiGet<ProductList>('/products.json?limit=100');
		expect(res.entities.length).toBeGreaterThanOrEqual(1);
		expect(res.entities.some((p) => p.uuid === productUuid)).toBe(true);
	});

	it('deletes the product', async () => {
		const status = await apiDelete(`/products/${productUuid}.json`);
		expect(status).toBeLessThan(300);
	});

	it('returns 404 after deletion', async () => {
		const status = await apiGetStatus(`/products/${productUuid}.json`);
		expect(status).toBe(404);
		productUuid = '';
	});
});
