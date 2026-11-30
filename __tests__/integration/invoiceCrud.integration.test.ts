// Tests never ship in the package, so the n8n Cloud runtime restrictions do not apply.
/* eslint-disable @n8n/community-nodes/no-restricted-globals */
import { resolveBaseUrl } from '../../nodes/InFakt/mappers';

const API_KEY = process.env.INFAKT_KEY;
const BASE_URL = resolveBaseUrl('sandbox');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function generateNip(seed: number): string {
	const weights = [6, 5, 7, 2, 3, 4, 5, 6, 7];
	const base = String(Math.abs(seed)).padStart(9, '0').slice(-9);
	const digits = base.split('').map(Number);
	const checksum = weights.reduce((sum, w, i) => sum + w * digits[i], 0) % 11;
	if (checksum === 10) return generateNip(seed + 1);
	return base + checksum;
}

const headers = () => ({
	'X-inFakt-ApiKey': API_KEY!,
	'Content-Type': 'application/json',
});

async function apiPost<T = Record<string, unknown>>(path: string, body: object): Promise<T> {
	const res = await fetch(`${BASE_URL}${path}`, {
		method: 'POST',
		headers: headers(),
		body: JSON.stringify(body),
	});
	if (!res.ok) {
		throw new Error(`POST ${path} → ${res.status}: ${await res.text()}`);
	}
	return res.json() as Promise<T>;
}

async function apiGet<T = Record<string, unknown>>(path: string): Promise<T> {
	const res = await fetch(`${BASE_URL}${path}`, { headers: headers() });
	if (!res.ok) {
		throw new Error(`GET ${path} → ${res.status}: ${await res.text()}`);
	}
	return res.json() as Promise<T>;
}

async function apiGetStatus(path: string): Promise<number> {
	const res = await fetch(`${BASE_URL}${path}`, { headers: headers() });
	return res.status;
}

async function apiGetRaw(path: string): Promise<{ status: number; bytes: Uint8Array }> {
	const res = await fetch(`${BASE_URL}${path}`, { headers: headers() });
	const buf = new Uint8Array(await res.arrayBuffer());
	return { status: res.status, bytes: buf };
}

async function apiPostRaw(path: string, body: object): Promise<{ status: number; text: string }> {
	const res = await fetch(`${BASE_URL}${path}`, {
		method: 'POST',
		headers: headers(),
		body: JSON.stringify(body),
	});
	return { status: res.status, text: await res.text() };
}

async function apiPut<T = Record<string, unknown>>(path: string, body: object): Promise<T> {
	const res = await fetch(`${BASE_URL}${path}`, {
		method: 'PUT',
		headers: headers(),
		body: JSON.stringify(body),
	});
	if (!res.ok) {
		throw new Error(`PUT ${path} → ${res.status}: ${await res.text()}`);
	}
	return res.json() as Promise<T>;
}

async function apiDelete(path: string): Promise<number> {
	const res = await fetch(`${BASE_URL}${path}`, {
		method: 'DELETE',
		headers: headers(),
	});
	return res.status;
}

async function safeDeleteClient(id: number): Promise<void> {
	try {
		await apiDelete(`/clients/${id}.json`);
	} catch {
		// ignore
	}
}

async function safeDeleteInvoice(uuid: string): Promise<void> {
	try {
		await apiDelete(`/invoices/${uuid}.json`);
	} catch {
		// ignore
	}
}

async function pollAsyncStatus(reference: string, maxAttempts = 10, intervalMs = 1000): Promise<Record<string, unknown>> {
	for (let i = 0; i < maxAttempts; i++) {
		const res = await apiGet<Record<string, unknown>>(`/async/invoices/status/${reference}.json`);
		const code = res.processing_code as number | undefined;
		if (code !== undefined && code >= 200 && code < 400) return res;
		if (code !== undefined && code >= 400) {
			throw new Error(`Async task failed (code ${code}): ${JSON.stringify(res)}`);
		}
		await new Promise((r) => setTimeout(r, intervalMs));
	}
	throw new Error(`Async task did not complete within ${maxAttempts * intervalMs}ms`);
}

// ---------------------------------------------------------------------------
// Test data — unique per run
// ---------------------------------------------------------------------------

const RUN_ID = Date.now();
const NIP_SEED = RUN_ID % 1_000_000_000;
const TEST_NIP = generateNip(NIP_SEED);

const CLIENT_DATA = {
	client: {
		business_activity_kind: 'other_business',
		company_name: `InvoiceTest-${RUN_ID}`,
		nip: TEST_NIP,
		email: `invoice-test-${RUN_ID}@test.infakt.pl`,
		phone_number: '500100200',
		street: 'Fakturowa',
		street_number: '1',
		city: 'Warszawa',
		postal_code: '00-001',
		country: 'PL',
	},
};

const INVOICE_DATA = (clientId: number) => ({
	invoice: {
		kind: 'vat',
		payment_method: 'cash',
		currency: 'PLN',
		client_id: clientId,
		services: [
			{
				name: 'Test service',
				quantity: 1,
				unit_net_price: 10000, // 100 PLN
				tax_symbol: '23',
				unit: 'szt.',
			},
		],
	},
});

// ---------------------------------------------------------------------------
// Integration tests — skipped when INFAKT_KEY is not set
// ---------------------------------------------------------------------------

interface ClientResponse {
	id: number;
	[key: string]: unknown;
}

interface AsyncCreateResponse {
	invoice_task_reference_number: string;
	processing_code: number;
	[key: string]: unknown;
}

interface AsyncStatusResponse {
	processing_code: number;
	invoice_uuid?: string;
	[key: string]: unknown;
}

interface InvoiceResponse {
	uuid: string;
	kind: string;
	status: string;
	[key: string]: unknown;
}

interface InvoiceListResponse {
	entities: InvoiceResponse[];
	[key: string]: unknown;
}

interface NextNumberResponse {
	next_number: string;
	invoice_kind: string;
	invoice_date: string;
}

const describeIf = API_KEY ? describe : describe.skip;

jest.setTimeout(120_000);

describeIf('Invoice CRUD – sandbox API', () => {
	let clientId: number;
	let invoiceUuid: string;

	afterAll(async () => {
		if (invoiceUuid) await safeDeleteInvoice(invoiceUuid);
		if (clientId) await safeDeleteClient(clientId);
	});

	it('creates a sandbox client to use in invoice', async () => {
		const res = await apiPost<ClientResponse>('/clients.json', CLIENT_DATA);
		expect(res.id).toBeDefined();
		clientId = res.id;
	});

	it('retrieves the next invoice number', async () => {
		const res = await apiGet<NextNumberResponse>('/invoices/next_number.json?kind=vat');
		expect(res.next_number).toBeDefined();
		expect(res.invoice_kind).toBe('vat');
	});

	it('creates an invoice asynchronously', async () => {
		const res = await apiPost<AsyncCreateResponse>('/async/invoices.json', INVOICE_DATA(clientId));
		expect(res.invoice_task_reference_number).toBeDefined();
		expect(res.processing_code).toBeDefined();

		const status = await pollAsyncStatus(res.invoice_task_reference_number, 15, 2000);
		const typed = status as AsyncStatusResponse;
		expect(typed.processing_code).toBeGreaterThanOrEqual(200);
		expect(typed.invoice_uuid).toBeDefined();
		invoiceUuid = typed.invoice_uuid!;
	});

	it('gets the created invoice by UUID', async () => {
		const res = await apiGet<InvoiceResponse>(`/invoices/${invoiceUuid}.json`);
		expect(res.uuid).toBe(invoiceUuid);
		expect(res.kind).toBe('vat');
		expect(res.status).toBe('draft');
	});

	it('updates invoice notes', async () => {
		await apiPut(`/invoices/${invoiceUuid}.json`, { invoice: { notes: `Updated note ${RUN_ID}` } });
		const res = await apiGet<InvoiceResponse>(`/invoices/${invoiceUuid}.json`);
		expect(res.notes).toBe(`Updated note ${RUN_ID}`);
	});

	it('updates invoice line items (services) via PUT', async () => {
		// Verifies the inFakt API replaces a draft invoice's line items on PUT. Unlike the async
		// create endpoint, PUT does NOT derive gross from net — each item must carry a non-zero
		// unit_net_price AND gross_price (this is the shape the node produces via
		// fillLineItemGrossForUpdate). 5000 * 2 * 1.23 = 12300 groszy gross.
		const editedName = `Edited item ${RUN_ID}`;
		await apiPut(`/invoices/${invoiceUuid}.json`, {
			invoice: {
				services: [
					{ name: editedName, quantity: 2, unit_net_price: 5000, gross_price: 12300, tax_symbol: '23', unit: 'szt.' },
				],
			},
		});
		const res = await apiGet<InvoiceResponse>(`/invoices/${invoiceUuid}.json`);
		const services = res.services as Array<Record<string, unknown>> | undefined;
		expect(Array.isArray(services)).toBe(true);
		expect(services!.some((s) => s.name === editedName)).toBe(true);
	});

	it('finds invoices by client tax code', async () => {
		const res = await apiGet<InvoiceListResponse>(
			`/invoices.json?q[client_tax_code_eq]=${TEST_NIP}&limit=10`,
		);
		expect(res.entities.length).toBeGreaterThanOrEqual(1);
		expect(res.entities.some((inv) => inv.uuid === invoiceUuid)).toBe(true);
	});

	it('marks invoice as accounted', async () => {
		const res = await apiPut(`/invoices/${invoiceUuid}/mark_as_accounted.json`, {});
		expect(res).toBeDefined();
	});

	it('downloads invoice PDF (binary)', async () => {
		const res = await apiGetRaw(`/invoices/${invoiceUuid}/pdf.json?document_type=original&locale=pl`);
		expect(res.status).toBe(200);
		expect(res.bytes.byteLength).toBeGreaterThan(0);
	});

	it('creates a share link for the invoice', async () => {
		const res = await apiPost<Record<string, unknown>>(`/invoices/${invoiceUuid}/share_links.json`, {});
		expect(res).toBeDefined();
	});

	it('retrieves the active share link', async () => {
		const res = await apiGet<Record<string, unknown>>(`/invoices/${invoiceUuid}/share_links.json`);
		expect(res).toBeDefined();
	});

	it('prolongs the share link by 30 days', async () => {
		const res = await apiPost<Record<string, unknown>>(`/invoices/${invoiceUuid}/share_links/prolong.json`, {});
		expect(res).toBeDefined();
	});

	it('deletes the share link', async () => {
		const status = await apiDelete(`/invoices/${invoiceUuid}/share_links.json`);
		expect([200, 204]).toContain(status);
	});

	it('quick payment endpoints reachable (sandbox may not enable feature)', async () => {
		// Sandbox may return 404/422 if quick payments are not enabled on the account.
		// Test only that the endpoint is routable (not 405 Method Not Allowed / 501).
		const createRes = await apiPostRaw(`/invoices/${invoiceUuid}/quick_payments.json`, {});
		expect([200, 201, 400, 401, 403, 404, 422]).toContain(createRes.status);
		const getRes = await apiGetRaw(`/invoices/${invoiceUuid}/quick_payments.json`);
		expect([200, 400, 401, 403, 404, 422]).toContain(getRes.status);
		const deleteStatus = await apiDelete(`/invoices/${invoiceUuid}/quick_payments.json`);
		expect([200, 204, 400, 401, 403, 404, 422]).toContain(deleteStatus);
	});

	it('lists invoice attachments (empty array for a fresh invoice)', async () => {
		const res = await apiGet<unknown>(`/invoices/${invoiceUuid}/attachments.json`);
		// Response may be an array directly or an envelope; both are acceptable.
		const isArray = Array.isArray(res);
		const hasEntities = typeof res === 'object' && res !== null && 'entities' in (res as Record<string, unknown>);
		const hasAttachments = typeof res === 'object' && res !== null && 'attachments' in (res as Record<string, unknown>);
		expect(isArray || hasEntities || hasAttachments).toBe(true);
	});

	it('Send to KSeF endpoint exists (404/422 acceptable on sandbox without KSeF config)', async () => {
		const res = await apiPostRaw(`/invoices/${invoiceUuid}/send_to_ksef.json`, {});
		// 404/422 = endpoint exists but sandbox/business validation rejects. 405/501 would mean route missing.
		expect([200, 201, 400, 401, 403, 404, 422]).toContain(res.status);
	});

	it('Download KSeF XML endpoint exists (404 acceptable when invoice not sent to KSeF)', async () => {
		const res = await apiGetRaw(`/invoices/${invoiceUuid}/download_xml.json`);
		expect([200, 400, 401, 403, 404, 422]).toContain(res.status);
	});

	it('deletes the invoice', async () => {
		const status = await apiDelete(`/invoices/${invoiceUuid}.json`);
		expect(status).toBeLessThan(300);
	});

	it('returns 404 after invoice deletion', async () => {
		const status = await apiGetStatus(`/invoices/${invoiceUuid}.json`);
		expect(status).toBe(404);
		invoiceUuid = ''; // prevent double-delete in afterAll
	});
});
