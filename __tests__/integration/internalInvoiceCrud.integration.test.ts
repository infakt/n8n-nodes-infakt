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
async function pollAsyncStatus(reference: string, maxAttempts = 15, intervalMs = 2000): Promise<Record<string, unknown>> {
	for (let i = 0; i < maxAttempts; i++) {
		const res = await apiGet<Record<string, unknown>>(`/async/internal_invoices/status/${reference}.json`);
		const code = res.processing_code as number | undefined;
		if (code !== undefined && code >= 200 && code < 400) return res;
		if (code !== undefined && code >= 400) throw new Error(`Async task failed (code ${code}): ${JSON.stringify(res)}`);
		await new Promise((r) => setTimeout(r, intervalMs));
	}
	throw new Error(`Async task did not complete within ${maxAttempts * intervalMs}ms`);
}

const RUN_ID = Date.now();

const INTERNAL_DATA = {
	internal_invoice: {
		transaction_kind_symbol: 'free_transfer_of_goods',
		invoice_date: '2026-05-20',
		sale_date: '2026-05-20',
		currency: 'PLN',
		notes: `Integration test ${RUN_ID}`,
		services: [
			{ name: `Test FW ${RUN_ID}`, quantity: 1, unit: 'szt.', gross_price: 12300, tax_symbol: '23' },
		],
	},
};

interface AsyncCreate { invoice_task_reference_number: string; [k: string]: unknown }
interface AsyncStatus { processing_code: number; invoice_uuid?: string; [k: string]: unknown }
interface InternalInvoiceResponse { id: number; uuid: string; kind: string; number: string; status: string; notes?: string | null; transaction_kind_symbol: string; [k: string]: unknown }
interface InternalInvoiceList { entities: InternalInvoiceResponse[]; metainfo: Record<string, unknown>; [k: string]: unknown }
interface NextNumberResponse { next_number: string; invoice_date: string; invoice_kind: string }
interface MarkAccountedResponse { success: boolean; entities: unknown[] }

const describeIf = API_KEY ? describe : describe.skip;
jest.setTimeout(180_000);

describeIf('Internal Invoice CRUD – sandbox API', () => {
	let internalUuid: string;

	afterAll(async () => {
		if (internalUuid) await safeDelete(`/internal_invoices/${internalUuid}.json`);
	});

	it('gets next number from /internal_invoices/next_number.json (FW series)', async () => {
		const res = await apiGet<NextNumberResponse>('/internal_invoices/next_number.json');
		expect(res.next_number).toMatch(/^FW\//);
		expect(res.invoice_kind).toBe('internal_invoice');
	});

	it('creates an internal invoice via POST /async/internal_invoices.json', async () => {
		const res = await apiPost<AsyncCreate>('/async/internal_invoices.json', INTERNAL_DATA);
		expect(res.invoice_task_reference_number).toBeDefined();
		const status = (await pollAsyncStatus(res.invoice_task_reference_number)) as AsyncStatus;
		expect(status.invoice_uuid).toBeDefined();
		internalUuid = status.invoice_uuid!;
	});

	it('gets the internal invoice with kind=internal and FW number series', async () => {
		const res = await apiGet<InternalInvoiceResponse>(`/internal_invoices/${internalUuid}.json`);
		expect(res.uuid).toBe(internalUuid);
		expect(res.kind).toBe('internal');
		expect(res.number).toMatch(/^FW\//);
		expect(res.transaction_kind_symbol).toBe('free_transfer_of_goods');
	});

	it('updates internal invoice notes', async () => {
		await apiPut(`/internal_invoices/${internalUuid}.json`, {
			internal_invoice: { notes: `Updated note ${RUN_ID}` },
		});
		const res = await apiGet<InternalInvoiceResponse>(`/internal_invoices/${internalUuid}.json`);
		expect(res.notes).toBe(`Updated note ${RUN_ID}`);
	});

	it('finds internal invoices via /internal_invoices.json (dedicated endpoint)', async () => {
		const res = await apiGet<InternalInvoiceList>('/internal_invoices.json?limit=50');
		expect(res.entities.length).toBeGreaterThanOrEqual(1);
		expect(res.entities.some((c) => c.uuid === internalUuid)).toBe(true);
		expect(res.entities.every((c) => c.kind === 'internal')).toBe(true);
	});

	it('marks internal invoice as accounted', async () => {
		const res = await apiPut<MarkAccountedResponse>(
			`/internal_invoices/${internalUuid}/mark_as_accounted.json`,
			{},
		);
		expect(res.success).toBe(true);
	});

	it('deletes the internal invoice', async () => {
		const status = await apiDelete(`/internal_invoices/${internalUuid}.json`);
		expect(status).toBeLessThan(300);
	});

	it('returns 404 after deletion', async () => {
		const status = await apiGetStatus(`/internal_invoices/${internalUuid}.json`);
		expect(status).toBe(404);
		internalUuid = '';
	});
});
