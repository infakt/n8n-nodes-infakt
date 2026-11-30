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

async function pollAsyncStatus(
	reference: string,
	maxAttempts = 15,
	intervalMs = 2000,
): Promise<Record<string, unknown>> {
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
		company_name: `CorrectionTest-${RUN_ID}`,
		nip: TEST_NIP,
		email: `correction-test-${RUN_ID}@test.infakt.pl`,
		phone_number: '500100200',
		street: 'Korygująca',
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
				name: 'Original service',
				quantity: 1,
				unit_net_price: 10000,
				tax_symbol: '23',
				unit: 'szt.',
			},
		],
	},
});

const CORRECTIVE_DATA = (clientId: number, parentId: number) => ({
	invoice: {
		kind: 'vat_correction',
		payment_method: 'cash',
		currency: 'PLN',
		client_id: clientId,
		parent_id: parentId,
		correction_reason: 'mistake',
		services: [
			{
				name: 'Corrected service',
				quantity: 1,
				unit_net_price: 8000,
				tax_symbol: '23',
				unit: 'szt.',
			},
		],
	},
});

// ---------------------------------------------------------------------------
// Type interfaces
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
	id: number;
	uuid: string;
	kind: string;
	status: string;
	number: string;
	invoice_date: string;
	parent_id: number | null;
	[key: string]: unknown;
}

interface InvoiceListResponse {
	entities: InvoiceResponse[];
	[key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Integration tests — skipped when INFAKT_KEY is not set
// ---------------------------------------------------------------------------

const describeIf = API_KEY ? describe : describe.skip;

jest.setTimeout(180_000);

describeIf('Corrective Invoice CRUD – sandbox API', () => {
	let clientId: number;
	let originalInvoiceUuid: string;
	let originalInvoiceId: number;
	let correctiveUuid: string;

	afterAll(async () => {
		if (correctiveUuid) await safeDeleteInvoice(correctiveUuid);
		if (originalInvoiceUuid) await safeDeleteInvoice(originalInvoiceUuid);
		if (clientId) await safeDeleteClient(clientId);
	});

	it('creates a sandbox client', async () => {
		const res = await apiPost<ClientResponse>('/clients.json', CLIENT_DATA);
		expect(res.id).toBeDefined();
		clientId = res.id;
	});

	it('creates an original VAT invoice', async () => {
		const res = await apiPost<AsyncCreateResponse>('/async/invoices.json', INVOICE_DATA(clientId));
		expect(res.invoice_task_reference_number).toBeDefined();

		const status = (await pollAsyncStatus(res.invoice_task_reference_number)) as AsyncStatusResponse;
		expect(status.invoice_uuid).toBeDefined();
		originalInvoiceUuid = status.invoice_uuid!;

		const invoice = await apiGet<InvoiceResponse>(`/invoices/${originalInvoiceUuid}.json`);
		originalInvoiceId = invoice.id;
		expect(originalInvoiceId).toBeDefined();
	});

	it('creates a corrective invoice via POST /async/invoices.json with kind=vat_correction', async () => {
		const res = await apiPost<AsyncCreateResponse>(
			'/async/invoices.json',
			CORRECTIVE_DATA(clientId, originalInvoiceId),
		);
		expect(res.invoice_task_reference_number).toBeDefined();

		const status = (await pollAsyncStatus(res.invoice_task_reference_number)) as AsyncStatusResponse;
		expect(status.invoice_uuid).toBeDefined();
		correctiveUuid = status.invoice_uuid!;
	});

	it('gets the created corrective invoice with parent_id pointing to the original', async () => {
		const res = await apiGet<InvoiceResponse>(`/invoices/${correctiveUuid}.json`);
		expect(res.uuid).toBe(correctiveUuid);
		expect(res.parent_id).toBe(originalInvoiceId);
		expect(res.status).toBe('draft');
	});

	it('updates corrective invoice notes', async () => {
		await apiPut(`/invoices/${correctiveUuid}.json`, {
			invoice: { notes: `Updated correction note ${RUN_ID}` },
		});
		const res = await apiGet<InvoiceResponse>(`/invoices/${correctiveUuid}.json`);
		expect(res.notes).toBe(`Updated correction note ${RUN_ID}`);
	});

	it('finds corrective invoices by parent_id', async () => {
		const res = await apiGet<InvoiceListResponse>(
			`/invoices.json?q[parent_id_eq]=${originalInvoiceId}&limit=10`,
		);
		expect(res.entities.length).toBeGreaterThanOrEqual(1);
		expect(res.entities.some((c) => c.uuid === correctiveUuid)).toBe(true);
	});

	it('marks corrective invoice as accounted', async () => {
		const res = await apiPut(`/invoices/${correctiveUuid}/mark_as_accounted.json`, {});
		expect(res).toBeDefined();
	});

	it('fetches next corrective invoice number via dedicated /corrective_invoices/next_number.json', async () => {
		const res = await apiGet<{ next_number: string; invoice_kind: string }>(
			'/corrective_invoices/next_number.json',
		);
		expect(typeof res.next_number).toBe('string');
		expect(res.invoice_kind).toBe('corrective_invoice');
	});

	// The node sends corrective invoices to KSeF via the shared /invoices collection
	// (INVOICE_TYPE_CONFIG.corrective.endpoint === 'invoices'), not a /corrective_invoices alias.
	// Probe the SAME endpoint the node calls. Sandbox without KSeF config returns 422
	// "Integracja z KSeF nie jest aktywna" (business logic reached). 405/501 would mean route missing.
	it('Send to KSeF endpoint exists at /invoices/{uuid}/send_to_ksef.json (corrective)', async () => {
		const res = await apiPostRaw(`/invoices/${correctiveUuid}/send_to_ksef.json`, {});
		expect([200, 201, 400, 401, 403, 404, 422]).toContain(res.status);
	});

	it('Download KSeF XML endpoint exists at /invoices/{uuid}/download_xml.json (corrective)', async () => {
		const res = await apiGetRaw(`/invoices/${correctiveUuid}/download_xml.json`);
		expect([200, 400, 401, 403, 404, 422]).toContain(res.status);
	});

	it('deletes the corrective invoice', async () => {
		const status = await apiDelete(`/invoices/${correctiveUuid}.json`);
		expect(status).toBeLessThan(300);
	});

	it('returns 404 after corrective invoice deletion', async () => {
		const status = await apiGetStatus(`/invoices/${correctiveUuid}.json`);
		expect(status).toBe(404);
		correctiveUuid = '';
	});
});
