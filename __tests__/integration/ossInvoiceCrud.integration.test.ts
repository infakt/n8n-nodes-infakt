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
async function apiDelete(path: string): Promise<number> {
	const res = await fetch(`${BASE_URL}${path}`, { method: 'DELETE', headers: headers() });
	return res.status;
}
async function safeDelete(path: string): Promise<void> {
	try { await apiDelete(path); } catch { /* ignore */ }
}
async function pollAsyncStatus(reference: string, maxAttempts = 15, intervalMs = 2000): Promise<Record<string, unknown>> {
	for (let i = 0; i < maxAttempts; i++) {
		const res = await apiGet<Record<string, unknown>>(`/async/oss_invoices/status/${reference}.json`);
		const code = res.processing_code as number | undefined;
		if (code !== undefined && code >= 200 && code < 400) return res;
		if (code !== undefined && code >= 400) throw new Error(`Async task failed (code ${code}): ${JSON.stringify(res)}`);
		await new Promise((r) => setTimeout(r, intervalMs));
	}
	throw new Error(`Async task did not complete within ${maxAttempts * intervalMs}ms`);
}

const RUN_ID = Date.now();
const TODAY = new Date().toISOString().slice(0, 10);

const OSS_DATA = () => ({
	oss_invoice: {
		currency: 'EUR',
		country: 'DE',
		issue_date: TODAY,
		sale_date: TODAY,
		payment_date: TODAY,
		client_first_name: 'Hans',
		client_last_name: `Test-${RUN_ID}`,
		client_email: `oss-${RUN_ID}@test.infakt.pl`,
		client_street: 'Hauptstr',
		client_street_number: '1',
		client_city: 'Berlin',
		client_post_code: '10115',
		sale_type: 'service',
		service_type: 'broadcasting',
		service_place_primary: 'billing_address',
		tax_rate: '19',
		check_duplicate_number: false,
		services: [{ name: `OSS service ${RUN_ID}`, quantity: 1, unit_net_price: 10000, tax_rate: '19' }],
	},
});

interface AsyncCreate { invoice_task_reference_number: string; [k: string]: unknown }
interface AsyncStatus { processing_code: number; invoice_uuid?: string; [k: string]: unknown }
interface OssInvoiceResponse { id: number; uuid: string; number: string; country: string; service_type: string; sale_type: string; [k: string]: unknown }
interface OssInvoiceList { metainfo: { count: number; total_count: number }; entities: OssInvoiceResponse[] }
interface NextNumberResponse { next_number: string; invoice_date?: string }

const describeIf = API_KEY ? describe : describe.skip;
jest.setTimeout(180_000);

describeIf('OSS Invoice CRUD – sandbox API', () => {
	let ossUuid: string;

	afterAll(async () => {
		if (ossUuid) await safeDelete(`/oss_invoices/${ossUuid}.json`);
	});

	it('gets the next OSS invoice number', async () => {
		const res = await apiGet<NextNumberResponse>('/oss_invoices/next_number.json');
		expect(res.next_number).toMatch(/OSS/);
	});

	it('creates an OSS invoice via POST /async/oss_invoices.json', async () => {
		const res = await apiPost<AsyncCreate>('/async/oss_invoices.json', OSS_DATA());
		expect(res.invoice_task_reference_number).toBeDefined();
		const status = (await pollAsyncStatus(res.invoice_task_reference_number)) as AsyncStatus;
		expect(status.invoice_uuid).toBeDefined();
		ossUuid = status.invoice_uuid!;
	});

	it('gets the OSS invoice by UUID with OSS series number', async () => {
		const res = await apiGet<OssInvoiceResponse>(`/oss_invoices/${ossUuid}.json`);
		expect(res.uuid).toBe(ossUuid);
		expect(res.country).toBe('DE');
		expect(res.service_type).toBe('broadcasting');
		expect(res.sale_type).toBe('service');
		expect(res.number).toMatch(/OSS/);
	});

	it('finds OSS invoices via list endpoint and includes the created invoice', async () => {
		const res = await apiGet<OssInvoiceList>(`/oss_invoices.json?limit=100&order=id+desc`);
		expect(res.entities.length).toBeGreaterThan(0);
		expect(res.entities.some((e) => e.uuid === ossUuid)).toBe(true);
	});

	it('downloads OSS invoice PDF (binary)', async () => {
		const status = await apiGetStatus(`/oss_invoices/${ossUuid}/pdf.json`);
		expect(status).toBeLessThan(300);
	});

	it('deletes the OSS invoice', async () => {
		const status = await apiDelete(`/oss_invoices/${ossUuid}.json`);
		expect(status).toBeLessThan(300);
	});

	it('returns 404 after deletion', async () => {
		const status = await apiGetStatus(`/oss_invoices/${ossUuid}.json`);
		expect(status).toBe(404);
		ossUuid = '';
	});
});
