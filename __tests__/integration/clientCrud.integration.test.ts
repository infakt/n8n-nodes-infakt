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
		// ignore — already deleted or never created
	}
}

// ---------------------------------------------------------------------------
// Test data — unique per run
// ---------------------------------------------------------------------------

const RUN_ID = Date.now();
const NIP_SEED = RUN_ID % 1_000_000_000;
const NIPS = [generateNip(NIP_SEED), generateNip(NIP_SEED + 100), generateNip(NIP_SEED + 200)];

const SELF_EMPLOYED_DATA = {
	client: {
		business_activity_kind: 'self_employed',
		first_name: 'Jan',
		last_name: 'Testowy',
		company_name: `TestFirma-${RUN_ID}`,
		nip: NIPS[0],
		email: `self-employed-${RUN_ID}@test.infakt.pl`,
		phone_number: '500100200',
		street: 'Testowa',
		street_number: '1',
		flat_number: '2A',
		city: 'Warszawa',
		postal_code: '00-001',
		country: 'PL',
	},
};

const PRIVATE_PERSON_DATA = {
	client: {
		business_activity_kind: 'private_person',
		first_name: 'Anna',
		last_name: 'Prywatna',
		nip: NIPS[1],
		street: 'Domowa',
		street_number: '5',
		city: 'Kraków',
		postal_code: '30-001',
		country: 'PL',
	},
};

const OTHER_BUSINESS_DATA = {
	client: {
		business_activity_kind: 'other_business',
		company_name: `AcmeCorp-${RUN_ID}`,
		nip: NIPS[2],
		street: 'Biznesowa',
		street_number: '10',
		city: 'Gdańsk',
		postal_code: '80-001',
		country: 'PL',
	},
};

// ---------------------------------------------------------------------------
// Integration tests — skipped when INFAKT_KEY is not set
// ---------------------------------------------------------------------------

interface ClientResponse {
	id: number;
	[key: string]: unknown;
}

interface FindResponse {
	entities: ClientResponse[];
	[key: string]: unknown;
}

const describeIf = API_KEY ? describe : describe.skip;

jest.setTimeout(30_000);

describeIf('Client CRUD – sandbox API', () => {
	const createdIds: number[] = [];

	afterAll(async () => {
		for (const id of createdIds) {
			await safeDeleteClient(id);
		}
	});

	// -----------------------------------------------------------------------
	// self_employed — full CRUD flow
	// -----------------------------------------------------------------------

	describe('self_employed flow', () => {
		let clientId: number;

		it('creates a client', async () => {
			const res = await apiPost<ClientResponse>('/clients.json', SELF_EMPLOYED_DATA);
			expect(res.id).toBeDefined();
			expect(typeof res.id).toBe('number');
			clientId = res.id;
			createdIds.push(clientId);
		});

		it('gets the created client', async () => {
			const res = await apiGet<ClientResponse>(`/clients/${clientId}.json`);
			expect(res.id).toBe(clientId);
			expect(res.first_name).toBe('Jan');
			expect(res.last_name).toBe('Testowy');
			expect(res.company_name).toBe(SELF_EMPLOYED_DATA.client.company_name);
			expect(res.nip).toBe(SELF_EMPLOYED_DATA.client.nip);
		});

		it('finds the client by NIP', async () => {
			const nip = SELF_EMPLOYED_DATA.client.nip;
			const res = await apiGet<FindResponse>(`/clients.json?q[nip_eq]=${nip}&limit=5`);
			expect(res.entities.length).toBeGreaterThanOrEqual(1);
			expect(res.entities.some((c) => c.id === clientId)).toBe(true);
		});

		it('finds the client by email', async () => {
			const email = encodeURIComponent(SELF_EMPLOYED_DATA.client.email);
			const res = await apiGet<FindResponse>(`/clients.json?q[email_eq]=${email}&limit=5`);
			expect(res.entities.length).toBeGreaterThanOrEqual(1);
			expect(res.entities.some((c) => c.id === clientId)).toBe(true);
		});

		it('finds the client by company name', async () => {
			const name = encodeURIComponent(SELF_EMPLOYED_DATA.client.company_name);
			const res = await apiGet<FindResponse>(`/clients.json?q[company_name_cont]=${name}&limit=5`);
			expect(res.entities.length).toBeGreaterThanOrEqual(1);
			expect(res.entities.some((c) => c.id === clientId)).toBe(true);
		});

		it('updates email', async () => {
			const newEmail = `updated-${RUN_ID}@test.infakt.pl`;
			await apiPut(`/clients/${clientId}.json`, { client: { email: newEmail } });
			const res = await apiGet<ClientResponse>(`/clients/${clientId}.json`);
			expect(res.email).toBe(newEmail);
		});

		it('updates phone_number', async () => {
			await apiPut(`/clients/${clientId}.json`, { client: { phone_number: '600700800' } });
			const res = await apiGet<ClientResponse>(`/clients/${clientId}.json`);
			expect(res.phone_number).toBe('600700800');
		});

		it('updates city', async () => {
			await apiPut(`/clients/${clientId}.json`, { client: { city: 'Wrocław' } });
			const res = await apiGet<ClientResponse>(`/clients/${clientId}.json`);
			expect(res.city).toBe('Wrocław');
		});

		it('updates street and street_number', async () => {
			await apiPut(`/clients/${clientId}.json`, {
				client: { street: 'Nowa', street_number: '99' },
			});
			const res = await apiGet<ClientResponse>(`/clients/${clientId}.json`);
			expect(res.street).toBe('Nowa');
			expect(res.street_number).toBe('99');
		});

		it('updates postal_code', async () => {
			await apiPut(`/clients/${clientId}.json`, { client: { postal_code: '50-001' } });
			const res = await apiGet<ClientResponse>(`/clients/${clientId}.json`);
			expect(res.postal_code).toBe('50-001');
		});

		it('deletes the client', async () => {
			const status = await apiDelete(`/clients/${clientId}.json`);
			expect(status).toBeLessThan(300);
			createdIds.splice(createdIds.indexOf(clientId), 1);
		});

		it('returns 404 after deletion', async () => {
			const status = await apiGetStatus(`/clients/${clientId}.json`);
			expect(status).toBe(404);
		});
	});

	// -----------------------------------------------------------------------
	// private_person — create, get, delete
	// -----------------------------------------------------------------------

	describe('private_person flow', () => {
		let clientId: number;

		it('creates a client', async () => {
			const res = await apiPost<ClientResponse>('/clients.json', PRIVATE_PERSON_DATA);
			expect(res.id).toBeDefined();
			clientId = res.id;
			createdIds.push(clientId);
		});

		it('gets the created client with correct kind', async () => {
			const res = await apiGet<ClientResponse>(`/clients/${clientId}.json`);
			expect(res.business_activity_kind).toBe('private_person');
			expect(res.first_name).toBe('Anna');
			expect(res.last_name).toBe('Prywatna');
		});

		it('deletes the client', async () => {
			const status = await apiDelete(`/clients/${clientId}.json`);
			expect(status).toBeLessThan(300);
			createdIds.splice(createdIds.indexOf(clientId), 1);
		});
	});

	// -----------------------------------------------------------------------
	// other_business — create, find by company name, delete
	// -----------------------------------------------------------------------

	describe('other_business flow', () => {
		let clientId: number;

		it('creates a client', async () => {
			const res = await apiPost<ClientResponse>('/clients.json', OTHER_BUSINESS_DATA);
			expect(res.id).toBeDefined();
			clientId = res.id;
			createdIds.push(clientId);
		});

		it('finds by company_name substring', async () => {
			const name = encodeURIComponent('AcmeCorp');
			const res = await apiGet<FindResponse>(`/clients.json?q[company_name_cont]=${name}&limit=5`);
			expect(res.entities.length).toBeGreaterThanOrEqual(1);
			expect(res.entities.some((c) => c.id === clientId)).toBe(true);
		});

		it('deletes the client', async () => {
			const status = await apiDelete(`/clients/${clientId}.json`);
			expect(status).toBeLessThan(300);
			createdIds.splice(createdIds.indexOf(clientId), 1);
		});
	});
});
