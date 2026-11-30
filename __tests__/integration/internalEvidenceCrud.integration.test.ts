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
async function apiPost<T = Record<string, unknown>>(path: string, body: object): Promise<T> {
	const res = await fetch(`${BASE_URL}${path}`, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
	if (!res.ok) throw new Error(`POST ${path} → ${res.status}: ${await res.text()}`);
	return res.json() as Promise<T>;
}
async function apiDelete(path: string): Promise<void> {
	const res = await fetch(`${BASE_URL}${path}`, { method: 'DELETE', headers: headers() });
	if (!res.ok) throw new Error(`DELETE ${path} → ${res.status}: ${await res.text()}`);
}
// inFakt's processing_code runs on its own scale: anything below 200 is still in progress (100,
// 140), unless the task already carries errors - a refused task has been seen reporting 140.
async function pollAsyncStatus(reference: string, maxAttempts = 8, intervalMs = 1500): Promise<Record<string, unknown>> {
	for (let i = 0; i < maxAttempts; i++) {
		const res = await apiGet<Record<string, unknown>>(`/async/internal_evidences/status/${reference}.json`);
		const code = res.processing_code as number | undefined;
		const errors = res.invoice_errors as Record<string, unknown> | undefined;
		if (code !== undefined && (code >= 200 || (errors !== undefined && Object.keys(errors).length > 0))) return res;
		await new Promise((r) => setTimeout(r, intervalMs));
	}
	throw new Error(`Async task did not finish within ${maxAttempts * intervalMs}ms`);
}

interface NextNumberResponse { next_number: string; invoice_date: string; invoice_kind: string }
interface EvidenceList { entities: Record<string, unknown>[]; metainfo: Record<string, unknown> }
interface AsyncCreate { invoice_task_reference_number: string; processing_code: number }
interface AsyncStatus { processing_code: number; processing_description?: string; invoice_errors?: Record<string, unknown>; invoice_uuid?: string }

const describeIf = API_KEY ? describe : describe.skip;
jest.setTimeout(60_000);

describeIf('Internal Evidence - sandbox API', () => {
	// inFakt publishes no list of classification symbols; `sold` is the one value it accepts
	// (sandbox, 2026-11-05), so the full cycle runs on it and a missing symbol is the refusal case.

	it('gets next number from /internal_evidences/next_number.json with DW series', async () => {
		const res = await apiGet<NextNumberResponse>('/internal_evidences/next_number.json');
		expect(res.next_number).toMatch(/DW/);
		expect(res.invoice_kind).toBe('internal_evidence');
	});

	it('lists internal evidences via /internal_evidences.json (dedicated endpoint)', async () => {
		const res = await apiGet<EvidenceList>('/internal_evidences.json?limit=1');
		expect(res.metainfo).toBeDefined();
		expect(Array.isArray(res.entities)).toBe(true);
	});

	it('POST /async/internal_evidences.json accepts { internal_evidence } envelope and reports validation via async poll', async () => {
		const created = await apiPost<AsyncCreate>('/async/internal_evidences.json', {
			internal_evidence: { service_name: 'sandbox-probe' },
		});
		expect(created.invoice_task_reference_number).toBeDefined();
		const status = (await pollAsyncStatus(created.invoice_task_reference_number)) as unknown as AsyncStatus;
		// No classification_symbol: the task must end refused and name that field - the one users
		// have to fix. The numeric code is not asserted; it runs on inFakt's undocumented scale.
		expect(status.processing_code).not.toBe(201);
		expect(status.invoice_errors ?? {}).toHaveProperty('classification_symbol');
	});

	it('creates, reads and deletes an evidence with classification_symbol sold', async () => {
		const created = await apiPost<AsyncCreate>('/async/internal_evidences.json', {
			internal_evidence: { classification_symbol: 'sold', service_name: 'sandbox-probe', quantity: 1, unit_price: 10000 },
		});
		const status = (await pollAsyncStatus(created.invoice_task_reference_number)) as unknown as AsyncStatus;
		expect(status.invoice_errors ?? {}).toEqual({});
		expect(status.invoice_uuid).toBeDefined();
		const uuid = status.invoice_uuid!;
		try {
			const doc = await apiGet<Record<string, unknown>>(`/internal_evidences/${uuid}.json`);
			expect(doc.classification_symbol).toBe('sold');
			expect(doc.number).toMatch(/DW/);
		} finally {
			await apiDelete(`/internal_evidences/${uuid}.json`);
		}
	});
});
