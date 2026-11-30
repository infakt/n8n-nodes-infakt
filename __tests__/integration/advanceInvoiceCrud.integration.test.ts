// Tests never ship in the package, so the n8n Cloud runtime restrictions do not apply.
/* eslint-disable @n8n/community-nodes/no-restricted-globals */
import { resolveBaseUrl } from '../../nodes/InFakt/mappers';

const API_KEY = process.env.INFAKT_KEY;
const BASE_URL = resolveBaseUrl('sandbox');

function generateNip(seed: number): string {
	const weights = [6, 5, 7, 2, 3, 4, 5, 6, 7];
	const base = String(Math.abs(seed)).padStart(9, '0').slice(-9);
	const digits = base.split('').map(Number);
	const checksum = weights.reduce((sum, w, i) => sum + w * digits[i], 0) % 11;
	if (checksum === 10) return generateNip(seed + 1);
	return base + checksum;
}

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
		const res = await apiGet<Record<string, unknown>>(`/async/invoices/status/${reference}.json`);
		const code = res.processing_code as number | undefined;
		if (code !== undefined && code >= 200 && code < 400) return res;
		if (code !== undefined && code >= 400) throw new Error(`Async task failed (code ${code}): ${JSON.stringify(res)}`);
		await new Promise((r) => setTimeout(r, intervalMs));
	}
	throw new Error(`Async task did not complete within ${maxAttempts * intervalMs}ms`);
}

const RUN_ID = Date.now();
const TEST_NIP = generateNip(RUN_ID % 1_000_000_000);

const CLIENT_DATA = {
	client: {
		business_activity_kind: 'other_business',
		company_name: `AdvanceTest-${RUN_ID}`,
		nip: TEST_NIP,
		email: `adv-${RUN_ID}@test.infakt.pl`,
		phone_number: '500100200',
		street: 'Zaliczkowa', street_number: '1',
		city: 'Warszawa', postal_code: '00-001', country: 'PL',
	},
};

const ADVANCE_DATA = (clientId: number) => ({
	invoice: {
		kind: 'advance',
		payment_method: 'cash',
		currency: 'PLN',
		client_id: clientId,
		services: [{ name: 'Zaliczka 30%', quantity: 1, unit_net_price: 3000, tax_symbol: '23', unit: 'szt.' }],
	},
});

interface ClientResponse { id: number; [k: string]: unknown }
interface AsyncCreate { invoice_task_reference_number: string; [k: string]: unknown }
interface AsyncStatus { processing_code: number; invoice_uuid?: string; [k: string]: unknown }
interface InvoiceResponse { id: number; uuid: string; kind: string; status: string; number: string; [k: string]: unknown }
interface InvoiceList { entities: InvoiceResponse[]; [k: string]: unknown }

const describeIf = API_KEY ? describe : describe.skip;
jest.setTimeout(180_000);

describeIf('Advance Invoice CRUD – sandbox API', () => {
	let clientId: number;
	let advanceUuid: string;

	afterAll(async () => {
		if (advanceUuid) await safeDelete(`/invoices/${advanceUuid}.json`);
		if (clientId) await safeDelete(`/clients/${clientId}.json`);
	});

	it('creates a sandbox client', async () => {
		const res = await apiPost<ClientResponse>('/clients.json', CLIENT_DATA);
		expect(res.id).toBeDefined();
		clientId = res.id;
	});

	it('creates an advance invoice via POST /async/invoices.json with kind=advance', async () => {
		const res = await apiPost<AsyncCreate>('/async/invoices.json', ADVANCE_DATA(clientId));
		expect(res.invoice_task_reference_number).toBeDefined();
		const status = (await pollAsyncStatus(res.invoice_task_reference_number)) as AsyncStatus;
		expect(status.invoice_uuid).toBeDefined();
		advanceUuid = status.invoice_uuid!;
	});

	it('gets the advance invoice with kind=advance and ZAL number series', async () => {
		const res = await apiGet<InvoiceResponse>(`/invoices/${advanceUuid}.json`);
		expect(res.uuid).toBe(advanceUuid);
		expect(res.kind).toBe('advance');
		expect(res.number).toMatch(/ZAL/);
	});

	it('updates advance invoice notes', async () => {
		await apiPut(`/invoices/${advanceUuid}.json`, { invoice: { notes: `Advance note ${RUN_ID}` } });
		const res = await apiGet<InvoiceResponse>(`/invoices/${advanceUuid}.json`);
		expect(res.notes).toBe(`Advance note ${RUN_ID}`);
	});

	it('finds advance invoices by kind=advance filter', async () => {
		const res = await apiGet<InvoiceList>(
			`/invoices.json?q%5Bkind_eq%5D=advance&q%5Bclient_tax_code_eq%5D=${TEST_NIP}&limit=10`,
		);
		expect(res.entities.length).toBeGreaterThanOrEqual(1);
		expect(res.entities.some((c) => c.uuid === advanceUuid)).toBe(true);
		expect(res.entities.every((c) => c.kind === 'advance')).toBe(true);
	});

	it('marks advance as accounted', async () => {
		const res = await apiPut(`/invoices/${advanceUuid}/mark_as_accounted.json`, {});
		expect(res).toBeDefined();
	});

	it('deletes the advance invoice', async () => {
		const status = await apiDelete(`/invoices/${advanceUuid}.json`);
		expect(status).toBeLessThan(300);
	});

	it('returns 404 after deletion', async () => {
		const status = await apiGetStatus(`/invoices/${advanceUuid}.json`);
		expect(status).toBe(404);
		advanceUuid = '';
	});
});
