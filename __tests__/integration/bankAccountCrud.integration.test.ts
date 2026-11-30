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
const BANK_ACCOUNT_DATA = {
	bank_account: {
		account_number: 'PL61109010140000071219812874',
		bank_name: `Test Bank ${RUN_ID}`,
		custom_name: `IT-${RUN_ID}`,
	},
};

interface BankAccountResponse { id: number; account_number: string; bank_name: string; custom_name?: string | null; [k: string]: unknown }
interface BankAccountList { entities: BankAccountResponse[]; [k: string]: unknown }

const describeIf = API_KEY ? describe : describe.skip;
jest.setTimeout(60_000);

describeIf('Bank Account CRUD – sandbox API', () => {
	let bankAccountId: number;

	afterAll(async () => {
		if (bankAccountId) await safeDelete(`/bank_accounts/${bankAccountId}.json`);
	});

	it('creates a bank account via POST /bank_accounts.json', async () => {
		const created = await apiPost<BankAccountResponse>('/bank_accounts.json', BANK_ACCOUNT_DATA);
		expect(typeof created.id).toBe('number');
		expect(created.bank_name).toBe(BANK_ACCOUNT_DATA.bank_account.bank_name);
		bankAccountId = created.id;
	});

	it('fetches the created account via GET /bank_accounts/{id}.json', async () => {
		const fetched = await apiGet<BankAccountResponse>(`/bank_accounts/${bankAccountId}.json`);
		expect(fetched.id).toBe(bankAccountId);
	});

	it('lists accounts via GET /bank_accounts.json with the entities envelope', async () => {
		const list = await apiGet<BankAccountList>('/bank_accounts.json');
		expect(Array.isArray(list.entities)).toBe(true);
		expect(list.entities.some((a) => a.id === bankAccountId)).toBe(true);
	});

	it('updates custom_name via PUT', async () => {
		const updated = await apiPut<BankAccountResponse>(`/bank_accounts/${bankAccountId}.json`, {
			bank_account: { custom_name: `IT-upd-${RUN_ID}` },
		});
		expect(updated.custom_name).toBe(`IT-upd-${RUN_ID}`);
	});

	it('deletes the account via DELETE (2xx)', async () => {
		const status = await apiDelete(`/bank_accounts/${bankAccountId}.json`);
		expect(status).toBeGreaterThanOrEqual(200);
		expect(status).toBeLessThan(300);
		bankAccountId = 0; // already deleted — skip afterAll cleanup
	});
});
