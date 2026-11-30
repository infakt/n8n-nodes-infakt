// Tests never ship in the package, so the n8n Cloud runtime restrictions do not apply.
/* eslint-disable @n8n/community-nodes/no-restricted-globals */
import { resolveBaseUrl } from '../../nodes/InFakt/mappers';

const API_KEY = process.env.INFAKT_KEY;
const BASE_URL = resolveBaseUrl('sandbox');

// Final invoices go through their own collection, as the node sends them: the advance through
// /async/advance_invoices.json, the final through /async/final_invoices.json with a
// { final_invoice } envelope. The older route - /async/invoices.json with kind=final - refuses
// every final with "previous_advance_id: Proszę podać poprawny ID ostatniej zaliczki"; that is
// what earlier versions of this test recorded as a sandbox limitation. Through the dedicated
// collection the sandbox creates the final invoice (E2E, 2026-11-03).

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
async function apiDelete(path: string): Promise<number> {
	const res = await fetch(`${BASE_URL}${path}`, { method: 'DELETE', headers: headers() });
	return res.status;
}
async function apiGetRaw(path: string): Promise<{ status: number; bytes: Uint8Array }> {
	const res = await fetch(`${BASE_URL}${path}`, { headers: headers() });
	const buf = new Uint8Array(await res.arrayBuffer());
	return { status: res.status, bytes: buf };
}
async function apiPostRaw(path: string, body: object): Promise<{ status: number; text: string }> {
	const res = await fetch(`${BASE_URL}${path}`, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
	return { status: res.status, text: await res.text() };
}
async function safeDelete(path: string): Promise<void> {
	try { await apiDelete(path); } catch { /* ignore */ }
}
// Mirrors pollAsyncStatus: anything below 200 (and 202) is progress, errors on the payload end it.
async function pollAsyncStatus(endpoint: string, reference: string, maxAttempts = 30, intervalMs = 2000): Promise<Record<string, unknown>> {
	for (let i = 0; i < maxAttempts; i++) {
		const res = await apiGet<Record<string, unknown>>(`/async/${endpoint}/status/${reference}.json`);
		const code = Number(res.processing_code);
		const errors = res.invoice_errors as Record<string, unknown> | undefined;
		if ((code >= 200 && code !== 202) || (errors && Object.keys(errors).length > 0)) return res;
		await new Promise((r) => setTimeout(r, intervalMs));
	}
	throw new Error(`Async task did not complete within ${maxAttempts * intervalMs}ms`);
}

const RUN_ID = Date.now();
const TEST_NIP = generateNip(RUN_ID % 1_000_000_000);

const CLIENT_DATA = {
	client: {
		business_activity_kind: 'other_business',
		company_name: `FinalTest-${RUN_ID}`,
		nip: TEST_NIP,
		city: 'Warszawa', country: 'PL',
	},
};

const ADVANCE_DATA = (clientId: number) => ({
	advance_invoice: {
		payment_method: 'cash', currency: 'PLN', client_id: clientId, advance_price: 3000,
		services: [{ name: 'Zaliczka', quantity: 1, unit_net_price: 10000, tax_symbol: '23' }],
	},
});

const FINAL_DATA = (clientId: number, advanceId: number) => ({
	final_invoice: {
		payment_method: 'cash', currency: 'PLN', client_id: clientId,
		previous_advance_id: advanceId,
		services: [{ name: 'Rozliczenie', quantity: 1, unit_net_price: 10000, tax_symbol: '23' }],
	},
});

interface ClientResponse { id: number; [k: string]: unknown }
interface AsyncCreate { invoice_task_reference_number: string; [k: string]: unknown }
interface AsyncStatus { processing_code: number; invoice_uuid?: string; invoice_kind?: string; invoice_errors?: Record<string, string[]>; [k: string]: unknown }
interface InvoiceResponse { id: number; uuid: string; kind: string; [k: string]: unknown }

const describeIf = API_KEY ? describe : describe.skip;
jest.setTimeout(180_000);

describeIf('Final Invoice — sandbox API', () => {
	let clientId: number;
	let advanceUuid: string;
	let advanceId: number;
	let finalUuid: string;

	afterAll(async () => {
		// The final first: inFakt will not delete an advance that a final invoice settles.
		if (finalUuid) await safeDelete(`/final_invoices/${finalUuid}.json`);
		if (advanceUuid) await safeDelete(`/advance_invoices/${advanceUuid}.json`);
		if (clientId) await safeDelete(`/clients/${clientId}.json`);
	});

	it('creates a sandbox client and an advance to settle', async () => {
		const c = await apiPost<ClientResponse>('/clients.json', CLIENT_DATA);
		clientId = c.id;
		const a = await apiPost<AsyncCreate>('/async/advance_invoices.json', ADVANCE_DATA(clientId));
		const status = (await pollAsyncStatus('advance_invoices', a.invoice_task_reference_number)) as AsyncStatus;
		expect(status.invoice_errors).toBeUndefined();
		advanceUuid = status.invoice_uuid!;
		const advance = await apiGet<InvoiceResponse>(`/advance_invoices/${advanceUuid}.json`);
		advanceId = advance.id;
		expect(advanceUuid).toBeDefined();
		expect(advanceId).toBeGreaterThan(0);
	});

	it('creates the final invoice through /async/final_invoices.json', async () => {
		const res = await apiPost<AsyncCreate>('/async/final_invoices.json', FINAL_DATA(clientId, advanceId));
		expect(res.invoice_task_reference_number).toBeDefined();
		const status = (await pollAsyncStatus('final_invoices', res.invoice_task_reference_number)) as AsyncStatus;
		expect(status.invoice_errors).toBeUndefined();
		expect(status.processing_code).toBeGreaterThanOrEqual(200);
		expect(status.processing_code).toBeLessThan(300);
		expect(status.invoice_kind).toBe('final_invoice');
		finalUuid = status.invoice_uuid!;
		expect(finalUuid).toBeDefined();
	});

	it('reads the final invoice back from its own collection', async () => {
		const res = await apiGet<InvoiceResponse>(`/final_invoices/${finalUuid}.json`);
		expect(res.uuid).toBe(finalUuid);
		expect(typeof res.number).toBe('string');
	});

	it('lists final invoices settling the advance by q[previous_advance_id_eq]', async () => {
		const res = await apiGet<{ entities: InvoiceResponse[] }>(
			`/final_invoices.json?q%5Bprevious_advance_id_eq%5D=${advanceId}&limit=10`,
		);
		expect(Array.isArray(res.entities)).toBe(true);
		expect(res.entities.map((e) => e.uuid)).toContain(finalUuid);
	});

	it('fetches next final invoice number via dedicated /final_invoices/next_number.json', async () => {
		const res = await apiGet<{ next_number: string; invoice_kind: string }>(
			'/final_invoices/next_number.json',
		);
		expect(typeof res.next_number).toBe('string');
		expect(res.invoice_kind).toBe('final_invoice');
	});

	// The node sends final invoices to KSeF via the shared /invoices collection
	// (INVOICE_TYPE_CONFIG.final.actionEndpoint === 'invoices'). Probe with a dummy UUID:
	// 404 = route exists, resource missing. 405/501 would mean the route is absent.
	it('Send to KSeF endpoint exists at /invoices/{uuid}/send_to_ksef.json (final)', async () => {
		const res = await apiPostRaw(
			'/invoices/00000000-0000-0000-0000-000000000000/send_to_ksef.json',
			{},
		);
		expect([200, 201, 400, 401, 403, 404, 422]).toContain(res.status);
	});

	it('Download KSeF XML endpoint exists at /invoices/{uuid}/download_xml.json (final)', async () => {
		const res = await apiGetRaw(
			'/invoices/00000000-0000-0000-0000-000000000000/download_xml.json',
		);
		expect([200, 400, 401, 403, 404, 422]).toContain(res.status);
	});
});
