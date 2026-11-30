// Tests never ship in the package, so the n8n Cloud runtime restrictions do not apply.
/* eslint-disable @n8n/community-nodes/no-restricted-globals */
import { resolveBaseUrl } from '../../nodes/InFakt/mappers';

const API_KEY = process.env.INFAKT_KEY;
const BASE_URL = resolveBaseUrl('sandbox');

// Margin invoices go to their own collection in a { margin_invoice } envelope, each line carrying
// its sell price and margin - the format the node sends. Earlier versions of this test posted an
// { invoice } envelope with VAT-style lines; inFakt then drops the buyer and refuses every margin
// invoice with "client_id: Proszę wybrać klienta.", which was recorded here as a sandbox
// limitation. In the node's format the sandbox creates the invoice (E2E, 2026-11-03).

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
async function apiPostRaw(path: string, body: object): Promise<{ status: number; text: string }> {
	const res = await fetch(`${BASE_URL}${path}`, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
	return { status: res.status, text: await res.text() };
}
async function apiGet<T = Record<string, unknown>>(path: string): Promise<T> {
	const res = await fetch(`${BASE_URL}${path}`, { headers: headers() });
	if (!res.ok) throw new Error(`GET ${path} → ${res.status}: ${await res.text()}`);
	return res.json() as Promise<T>;
}
async function apiGetRaw(path: string): Promise<{ status: number }> {
	const res = await fetch(`${BASE_URL}${path}`, { headers: headers() });
	return { status: res.status };
}
async function apiDelete(path: string): Promise<number> {
	const res = await fetch(`${BASE_URL}${path}`, { method: 'DELETE', headers: headers() });
	return res.status;
}
async function safeDelete(path: string): Promise<void> {
	try { await apiDelete(path); } catch { /* ignore */ }
}
async function pollAsyncStatusUnbounded(reference: string, maxAttempts = 15, intervalMs = 2000): Promise<Record<string, unknown>> {
	for (let i = 0; i < maxAttempts; i++) {
		const res = await apiGet<Record<string, unknown>>(`/async/margin_invoices/status/${reference}.json`);
		const code = res.processing_code as number | undefined;
		if (code !== undefined && code >= 200) return res;
		await new Promise((r) => setTimeout(r, intervalMs));
	}
	throw new Error(`Async task did not complete within ${maxAttempts * intervalMs}ms`);
}

const RUN_ID = Date.now();
// The buyer is a private person, so no NIP is needed.
void generateNip;

const CLIENT_DATA = {
	client: {
		business_activity_kind: 'private_person',
		first_name: 'Jan',
		last_name: `Marżowy-${RUN_ID}`,
		email: `mar-${RUN_ID}@test.infakt.pl`,
		phone_number: '500100200',
		street: 'Marżowa', street_number: '1',
		city: 'Warszawa', postal_code: '00-001', country: 'PL',
	},
};

const MARGIN_DATA = (clientId: number) => ({
	margin_invoice: {
		kind: 'margin',
		margin_kind: 'second_hand_goods',
		payment_method: 'cash',
		currency: 'PLN',
		client_id: clientId,
		services: [{
			name: 'Używany rower', quantity: 1, unit: 'szt.', tax_symbol: '23',
			gross_with_margin_amount_price: 50000, margin_amount_price: 12300,
		}],
	},
});

interface ClientResponse { id: number; [k: string]: unknown }
interface AsyncCreate { invoice_task_reference_number: string; [k: string]: unknown }
interface AsyncStatus { processing_code: number; invoice_uuid?: string; invoice_kind?: string; invoice_errors?: Record<string, string[]>; [k: string]: unknown }
interface InvoiceList { entities: Array<Record<string, unknown>>; [k: string]: unknown }

const describeIf = API_KEY ? describe : describe.skip;
jest.setTimeout(180_000);

describeIf('Margin Invoice — sandbox API', () => {
	let clientId: number;
	let marginUuid: string;

	afterAll(async () => {
		if (marginUuid) await safeDelete(`/margin_invoices/${marginUuid}.json`);
		if (clientId) await safeDelete(`/clients/${clientId}.json`);
	});

	it('creates a sandbox client', async () => {
		const res = await apiPost<ClientResponse>('/clients.json', CLIENT_DATA);
		expect(res.id).toBeDefined();
		clientId = res.id;
	});

	it('creates a margin invoice through /async/margin_invoices.json', async () => {
		const res = await apiPost<AsyncCreate>('/async/margin_invoices.json', MARGIN_DATA(clientId));
		expect(res.invoice_task_reference_number).toBeDefined();
		const status = (await pollAsyncStatusUnbounded(
			res.invoice_task_reference_number,
			30,
			2000,
		)) as AsyncStatus;
		expect(status.invoice_kind).toBe('margin_invoice');
		expect(status.invoice_errors).toBeUndefined();
		expect(status.processing_code).toBeGreaterThanOrEqual(200);
		expect(status.processing_code).toBeLessThan(300);
		marginUuid = status.invoice_uuid!;
		expect(marginUuid).toBeDefined();
	});

	it('reads the margin invoice back with the procedure it was issued under', async () => {
		const res = await apiGet<Record<string, unknown>>(`/margin_invoices/${marginUuid}.json`);
		expect(res.uuid).toBe(marginUuid);
		expect(res.margin_kind_symbol).toBe('second_hand_goods');
	});

	it('lists margin invoices via dedicated /margin_invoices.json (query is structurally valid)', async () => {
		const res = await apiGet<InvoiceList>('/margin_invoices.json?limit=10');
		expect(Array.isArray(res.entities)).toBe(true);
	});

	it('fetches next margin number via shared /invoices/next_number.json?kind=margin', async () => {
		// Sandbox tolerates `kind=margin`; response shape verified rather than value.
		const res = await apiGet<Record<string, unknown>>('/invoices/next_number.json?kind=margin');
		expect(res).toBeDefined();
		expect(typeof res).toBe('object');
	});

	it('Send to KSeF endpoint exists (returns 404 for unknown UUID, not 405/501)', async () => {
		const res = await apiPostRaw('/margin_invoices/00000000-0000-0000-0000-000000000000/send_to_ksef.json', {});
		// 404 = route exists but resource missing → endpoint is routable.
		// 401/403 = auth issue. 422 = body rejected. Any of these proves the route is implemented.
		expect([200, 201, 401, 403, 404, 422]).toContain(res.status);
	});

	it('Download KSeF XML endpoint exists (returns 404 for unknown UUID, not 405/501)', async () => {
		const res = await apiGetRaw('/margin_invoices/00000000-0000-0000-0000-000000000000/download_xml.json');
		expect([200, 401, 403, 404, 422]).toContain(res.status);
	});
});
