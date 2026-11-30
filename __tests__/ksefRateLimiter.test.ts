import type { IExecuteFunctions } from 'n8n-workflow';
import { KsefRateLimiter, KsefRateLimitError, infaktRequest, ksefLimiterFor, resetKsefLimiters } from '../nodes/InFakt/http';

describe('KsefRateLimiter (6/h)', () => {
	it('allows up to the limit, then reports the wait until the window slides', () => {
		let t = 0;
		const rl = new KsefRateLimiter(6, 3_600_000, () => t);
		for (let i = 0; i < 6; i++) {
			expect(rl.msUntilSlot()).toBe(0);
			rl.record();
		}
		expect(rl.msUntilSlot()).toBe(3_600_000); // the 7th waits a full hour
		t = 3_600_001;
		expect(rl.msUntilSlot()).toBe(0);
	});
});

describe('infaktRequest with { ksef: true }', () => {
	const ctx = (http: jest.Mock) =>
		({ helpers: { httpRequestWithAuthentication: http } }) as unknown as IExecuteFunctions;

	beforeEach(() => {
		resetKsefLimiters();
	});

	it('counts every request against the shared budget', async () => {
		const http = jest.fn().mockResolvedValue({});
		await infaktRequest(ctx(http), { method: 'GET', url: 'https://api.infakt.pl/api/v3/ksef2/import/incomes.json' }, { ksef: true });
		await infaktRequest(ctx(http), { method: 'GET', url: 'https://api.infakt.pl/api/v3/ksef2/import/incomes.json' }, { ksef: true });
		expect((ksefLimiterFor('default') as unknown as { timestamps: number[] }).timestamps).toHaveLength(2);
	});

	// Waiting for a slot could take an hour; an execution that sits silent that long looks hung.
	it('fails at once once the budget is spent, without calling the API', async () => {
		const http = jest.fn().mockResolvedValue({});
		for (let i = 0; i < 6; i++) {
			await infaktRequest(ctx(http), { method: 'GET', url: 'https://api.infakt.pl/api/v3/ksef2/import/incomes.json' }, { ksef: true });
		}
		await expect(infaktRequest(ctx(http), { method: 'GET', url: 'https://api.infakt.pl/api/v3/ksef2/import/incomes.json' }, { ksef: true }))
			.rejects.toBeInstanceOf(KsefRateLimitError);
		expect(http).toHaveBeenCalledTimes(6);
	});

	it('leaves requests without the flag alone', async () => {
		const http = jest.fn().mockResolvedValue({});
		for (let i = 0; i < 8; i++) {
			await infaktRequest(ctx(http), { method: 'GET', url: 'https://api.infakt.pl/api/v3/ksef2/import/incomes.json' });
		}
		expect(http).toHaveBeenCalledTimes(8);
		expect((ksefLimiterFor('default') as unknown as { timestamps: number[] }).timestamps).toHaveLength(0);
	});
});

describe('KSeF budget per account', () => {
	beforeEach(() => resetKsefLimiters());

	const ctxFor = (apiKey: string, http: jest.Mock) =>
		({
			getCredentials: async () => ({ apiKey, environment: 'production' }),
			helpers: { httpRequestWithAuthentication: http },
		}) as unknown as IExecuteFunctions;
	const URL_IMPORT = 'https://api.infakt.pl/api/v3/ksef2/import/incomes.json';

	it('one account using up its six slots leaves another account untouched', async () => {
		const http = jest.fn().mockResolvedValue({});
		for (let i = 0; i < 6; i += 1) {
			await infaktRequest(ctxFor('key-a', http), { method: 'GET', url: URL_IMPORT }, { ksef: true });
		}
		await expect(
			infaktRequest(ctxFor('key-a', http), { method: 'GET', url: URL_IMPORT }, { ksef: true }),
		).rejects.toBeInstanceOf(KsefRateLimitError);
		await expect(
			infaktRequest(ctxFor('key-b', http), { method: 'GET', url: URL_IMPORT }, { ksef: true }),
		).resolves.toEqual({});
	});
});
