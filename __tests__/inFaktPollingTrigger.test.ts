/* eslint-disable @typescript-eslint/no-explicit-any */
import { InFaktPollingTrigger, MAX_POLL_PAGES } from '../nodes/InFakt/InFaktPollingTrigger.node';
import type { IPollFunctions } from 'n8n-workflow';

// Serves `all` the way inFakt does (sandbox-verified 2026-11-27): order=id desc or id asc,
// q[id_gt] filters, limit/offset slice, metainfo.total_count counts the filtered set.
function serve(all: any[], qs: any) {
	const gt = qs['q[id_gt]'];
	const filtered = all.filter((e) => gt === undefined || e.id > gt);
	const sorted = [...filtered].sort((a, b) => (qs.order === 'id asc' ? a.id - b.id : b.id - a.id));
	return {
		entities: sorted.slice(qs.offset, qs.offset + qs.limit),
		metainfo: { total_count: filtered.length },
	};
}

function mockPollCtx(opts: { mode?: string; staticData?: any; all: any[] }) {
	const staticData = opts.staticData ?? {};
	const http = jest.fn().mockImplementation(async (_cred: string, req: any) => serve(opts.all, req.qs));
	const ctx = {
		getCredentials: async () => ({ environment: 'production' }),
		getMode: () => opts.mode ?? 'trigger',
		getNode: () => ({ name: 'inFakt Polling Trigger', type: 'inFaktPollingTrigger' }),
		getNodeParameter: (_n: string, fb?: unknown) => fb,
		getWorkflowStaticData: () => staticData,
		logger: { warn: jest.fn(), info: jest.fn() },
		helpers: {
			httpRequestWithAuthentication: http,
			returnJsonArray: (d: any) => (Array.isArray(d) ? d : [d]).map((json: any) => ({ json })),
		},
	} as unknown as IPollFunctions;
	return { ctx, staticData, http };
}

const ids = (n: number, from = 1) => Array.from({ length: n }, (_, i) => ({ id: from + i }));
const emitted = (res: any) => (res?.[0] ?? []).map((i: any) => i.json.id);
const node = new InFaktPollingTrigger();

describe('InFaktPollingTrigger.poll', () => {
	it('takes the baseline from the newest invoice by id, the only order that follows creation', async () => {
		const { ctx, http } = mockPollCtx({ all: ids(2) });
		await node.poll.call(ctx);
		expect(http.mock.calls[0][1].qs).toEqual({ order: 'id desc', limit: 100, offset: 0 });
	});

	it('first trigger run sets the baseline cursor and emits nothing', async () => {
		const { ctx, staticData } = mockPollCtx({ all: [{ id: 5 }, { id: 4 }] });
		const res = await node.poll.call(ctx);
		expect(res).toBeNull();
		expect(staticData.lastId).toBe(5);
	});

	it('reads after the cursor, oldest first', async () => {
		const { ctx, http } = mockPollCtx({ staticData: { lastId: 5 }, all: ids(7) });
		await node.poll.call(ctx);
		expect(http.mock.calls[0][1].qs).toEqual({ order: 'id asc', 'q[id_gt]': 5, limit: 100, offset: 0 });
	});

	it('emits newly-created invoices ascending and advances the cursor', async () => {
		const { ctx, staticData, http } = mockPollCtx({ staticData: { lastId: 5 }, all: ids(7) });
		const res = await node.poll.call(ctx);
		expect(res).toEqual([[{ json: { id: 6 } }, { json: { id: 7 } }]]);
		expect(staticData.lastId).toBe(7);
		// total_count says the page held everything: no second request.
		expect(http).toHaveBeenCalledTimes(1);
	});

	it('returns null when there is nothing new', async () => {
		const { ctx, staticData, http } = mockPollCtx({ staticData: { lastId: 7 }, all: ids(7) });
		expect(await node.poll.call(ctx)).toBeNull();
		expect(staticData.lastId).toBe(7);
		expect(http).toHaveBeenCalledTimes(1);
	});

	it('reads a burst larger than a page whole', async () => {
		const { ctx, staticData, http } = mockPollCtx({ staticData: { lastId: 10 }, all: ids(260) });
		const res = await node.poll.call(ctx);
		expect(emitted(res)).toEqual(ids(250, 11).map((e) => e.id));
		expect(http).toHaveBeenCalledTimes(3);
		expect(http.mock.calls.map((c) => c[1].qs['q[id_gt]'])).toEqual([10, 110, 210]);
		expect(staticData.lastId).toBe(260);
	});

	// With offset paging, an invoice created between two page reads shifted the next page by one.
	it('neither repeats nor skips an invoice created while it pages', async () => {
		const all = ids(150, 11);
		const { ctx, http } = mockPollCtx({ staticData: { lastId: 10 }, all });
		http.mockImplementation(async (_c: string, req: any) => {
			const page = serve(all, req.qs);
			if (http.mock.calls.length === 1) all.push({ id: 161 });
			return page;
		});
		const res = await node.poll.call(ctx);
		expect(emitted(res)).toEqual(ids(151, 11).map((e) => e.id));
	});

	it('keeps paging when inFakt serves fewer invoices than asked for', async () => {
		const all = ids(30, 1);
		const { ctx, http, staticData } = mockPollCtx({ staticData: { lastId: 0 }, all });
		http.mockImplementation(async (_c: string, req: any) => {
			const page = serve(all, req.qs);
			return { ...page, entities: page.entities.slice(0, 10) };
		});
		const res = await node.poll.call(ctx);
		expect(emitted(res)).toHaveLength(30);
		expect(staticData.lastId).toBe(30);
	});

	it('manual mode returns the newest invoice as a sample without moving the cursor', async () => {
		const { ctx, staticData } = mockPollCtx({ mode: 'manual', all: [{ id: 9 }, { id: 8 }] });
		const res = await node.poll.call(ctx);
		expect(res).toEqual([[{ json: { id: 9 } }]]);
		expect(staticData.lastId).toBeUndefined();
	});

	it('manual mode leaves an existing cursor alone', async () => {
		const { ctx, staticData } = mockPollCtx({ mode: 'manual', staticData: { lastId: 3 }, all: ids(9) });
		await node.poll.call(ctx);
		expect(staticData.lastId).toBe(3);
	});

	it('reports an API failure through the masked error, not the raw response', async () => {
		const { ctx, http } = mockPollCtx({ all: [] });
		http.mockRejectedValue({ httpCode: '401', message: 'Unauthorized', response: { data: { secret: 'x' } } });
		await expect(node.poll.call(ctx)).rejects.toMatchObject({ httpCode: '401' });
		await expect(node.poll.call(ctx)).rejects.not.toHaveProperty('context.data');
	});

	it('does not move the cursor when a later page fails', async () => {
		const { ctx, http, staticData } = mockPollCtx({ staticData: { lastId: 0 }, all: ids(150) });
		const real = http.getMockImplementation()!;
		// 403 is not retried, so the failure reaches the trigger at once.
		http.mockImplementationOnce(real).mockRejectedValueOnce({ httpCode: '403' });
		await expect(node.poll.call(ctx)).rejects.toBeDefined();
		expect(staticData.lastId).toBe(0);
	});
});

describe('InFaktPollingTrigger.poll - page limits', () => {
	it('stops after MAX_POLL_PAGES and leaves the rest for the next poll, skipping nothing', async () => {
		const total = MAX_POLL_PAGES * 100 + 500;
		const all = ids(total);
		const { ctx, staticData, http } = mockPollCtx({ staticData: { lastId: 0 }, all });
		const first = await node.poll.call(ctx);
		expect(http).toHaveBeenCalledTimes(MAX_POLL_PAGES);
		expect(emitted(first)).toHaveLength(MAX_POLL_PAGES * 100);
		expect(staticData.lastId).toBe(MAX_POLL_PAGES * 100);
		expect((ctx as any).logger.info).toHaveBeenCalledTimes(1);

		const second = await node.poll.call(ctx);
		expect(emitted(second)).toEqual(ids(500, MAX_POLL_PAGES * 100 + 1).map((e) => e.id));
		expect(staticData.lastId).toBe(total);
	});

	it('stops and warns when inFakt ignores the id filter', async () => {
		const http = jest.fn().mockResolvedValue({ entities: ids(100, 1), metainfo: { total_count: 500 } });
		const { ctx, staticData } = mockPollCtx({ staticData: { lastId: 200 }, all: [] });
		(ctx as any).helpers.httpRequestWithAuthentication = http;
		expect(await node.poll.call(ctx)).toBeNull();
		expect(http).toHaveBeenCalledTimes(1);
		expect(staticData.lastId).toBe(200);
		expect((ctx as any).logger.warn).toHaveBeenCalledTimes(1);
	});

	it('stops when inFakt serves the same page again', async () => {
		const page = { entities: ids(100, 101), metainfo: { total_count: 1000 } };
		const http = jest.fn().mockResolvedValue(page);
		const { ctx, staticData } = mockPollCtx({ staticData: { lastId: 100 }, all: [] });
		(ctx as any).helpers.httpRequestWithAuthentication = http;
		const res = await node.poll.call(ctx);
		expect(http).toHaveBeenCalledTimes(2);
		expect(emitted(res)).toHaveLength(100);
		expect(staticData.lastId).toBe(200);
	});
});
