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
		const res = await apiGet<Record<string, unknown>>(`/async/fiscal_reports/status/${reference}.json`);
		const code = res.processing_code as number | undefined;
		if (code !== undefined && code >= 200 && code < 400) return res;
		if (code !== undefined && code >= 400) throw new Error(`Async task failed (code ${code}): ${JSON.stringify(res)}`);
		await new Promise((r) => setTimeout(r, intervalMs));
	}
	throw new Error(`Async task did not complete within ${maxAttempts * intervalMs}ms`);
}

const RUN_ID = Date.now();

const FISCAL_DATA = {
	fiscal_report: {
		invoice_date: '2026-05-20',
		sale_date: '2026-05-20',
		currency: 'PLN',
		notes: `Integration test ${RUN_ID}`,
		services: [
			{ name: `Sprzedaż 23% ${RUN_ID}`, quantity: 1, unit: 'szt.', gross_price: 12300, tax_symbol: '23' },
		],
	},
};

interface AsyncCreate { invoice_task_reference_number: string; [k: string]: unknown }
interface AsyncStatus { processing_code: number; invoice_uuid?: string; [k: string]: unknown }
interface FiscalReportResponse { id: number; uuid: string; kind: string; number: string; status: string; notes?: string | null; [k: string]: unknown }
interface FiscalReportList { entities: FiscalReportResponse[]; metainfo: Record<string, unknown>; [k: string]: unknown }
interface NextNumberResponse { next_number: string; invoice_date: string; invoice_kind: string }
interface MarkAccountedResponse { success: boolean; entities: unknown[] }

const describeIf = API_KEY ? describe : describe.skip;
jest.setTimeout(180_000);

describeIf('Fiscal Report CRUD – sandbox API', () => {
	let fiscalUuid: string;

	afterAll(async () => {
		if (fiscalUuid) await safeDelete(`/fiscal_reports/${fiscalUuid}.json`);
	});

	it('gets next number from /fiscal_reports/next_number.json (RO series)', async () => {
		const res = await apiGet<NextNumberResponse>('/fiscal_reports/next_number.json');
		expect(res.next_number).toMatch(/^RO\//);
		expect(res.invoice_kind).toBe('fiscal_report');
	});

	it('creates a fiscal report via POST /async/fiscal_reports.json', async () => {
		const res = await apiPost<AsyncCreate>('/async/fiscal_reports.json', FISCAL_DATA);
		expect(res.invoice_task_reference_number).toBeDefined();
		const status = (await pollAsyncStatus(res.invoice_task_reference_number)) as AsyncStatus;
		expect(status.invoice_uuid).toBeDefined();
		fiscalUuid = status.invoice_uuid!;
	});

	it('gets the fiscal report with RO number series', async () => {
		const res = await apiGet<FiscalReportResponse>(`/fiscal_reports/${fiscalUuid}.json`);
		expect(res.uuid).toBe(fiscalUuid);
		expect(res.number).toMatch(/^RO\//);
	});

	it('updates fiscal report notes', async () => {
		await apiPut(`/fiscal_reports/${fiscalUuid}.json`, {
			fiscal_report: { notes: `Updated note ${RUN_ID}` },
		});
		const res = await apiGet<FiscalReportResponse>(`/fiscal_reports/${fiscalUuid}.json`);
		expect(res.notes).toBe(`Updated note ${RUN_ID}`);
	});

	it('finds fiscal reports via /fiscal_reports.json (dedicated endpoint)', async () => {
		const res = await apiGet<FiscalReportList>('/fiscal_reports.json?limit=50');
		expect(res.entities.length).toBeGreaterThanOrEqual(1);
		expect(res.entities.some((c) => c.uuid === fiscalUuid)).toBe(true);
	});

	it('marks fiscal report as accounted', async () => {
		const res = await apiPut<MarkAccountedResponse>(
			`/fiscal_reports/${fiscalUuid}/mark_as_accounted.json`,
			{},
		);
		expect(res.success).toBe(true);
	});

	it('deletes the fiscal report', async () => {
		const status = await apiDelete(`/fiscal_reports/${fiscalUuid}.json`);
		expect(status).toBeLessThan(300);
	});

	it('returns 404 after deletion', async () => {
		const status = await apiGetStatus(`/fiscal_reports/${fiscalUuid}.json`);
		expect(status).toBe(404);
		fiscalUuid = '';
	});
});
