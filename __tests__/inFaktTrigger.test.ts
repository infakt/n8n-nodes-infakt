/* eslint-disable @typescript-eslint/no-explicit-any */
import { createHmac } from 'crypto';
import { InFaktTrigger, isValidSignature, checkEvent, eventKey, resetSeenEvents, REPLAY_WINDOW_MS, REPLAY_MAX_EVENTS } from '../nodes/InFakt/InFaktTrigger.node';
import type { IDataObject, IWebhookFunctions } from 'n8n-workflow';

const SECRET = 'webhook-secret';

// The event block as inFakt sends it (live delivery, 2026-11-06): its own uuid and time.
let eventCount = 0;
const evt = (name: string, extra: Record<string, unknown> = {}) => ({
	uuid: `evt-${(eventCount += 1)}`,
	name,
	retry_counter: 0,
	created_at: new Date().toISOString(),
	...extra,
});
const sign = (raw: string, secret = SECRET) => createHmac('sha256', secret).update(raw).digest('hex');

function mockWebhookCtx(
	body: any,
	opts: { events?: string[]; secret?: string; signature?: string; raw?: string; version?: number; credential?: string; staticData?: Record<string, unknown> } = {},
) {
	const res = { status: jest.fn(), json: jest.fn() };
	res.status.mockReturnValue(res);
	const params: Record<string, unknown> = { events: opts.events ?? [], signingSecret: opts.secret ?? '' };
	const staticData: Record<string, unknown> = opts.staticData ?? {};
	const ctx = {
		getBodyData: () => body,
		getHeaderData: () => (opts.signature === undefined ? {} : { 'x-infakt-signature': opts.signature }),
		getRequestObject: () => ({ rawBody: Buffer.from(opts.raw ?? JSON.stringify(body)) }),
		getResponseObject: () => res,
		getNodeParameter: (name: string, fallback?: unknown) => params[name] ?? fallback,
		getNode: () => ({ name: 'inFakt Trigger', typeVersion: opts.version ?? 1 }),
		getWorkflow: () => ({ id: 'wf-test' }),
		getWorkflowStaticData: () => staticData,
		getCredentials: async () => {
			if (opts.credential === undefined) throw new Error('Node does not have any credentials set');
			return { signingSecret: opts.credential };
		},
		helpers: {
			returnJsonArray: (d: any) => (Array.isArray(d) ? d : [d]).map((json: any) => ({ json })),
		},
	} as unknown as IWebhookFunctions;
	return { ctx, res };
}

const node = new InFaktTrigger();

beforeEach(() => resetSeenEvents());

// An event delivered the way inFakt sends it: signed with the secret set on the node.
const signed = (body: any, events?: string[]) => {
	const raw = JSON.stringify(body);
	return mockWebhookCtx(body, { events, secret: SECRET, signature: sign(raw), raw }).ctx;
};

describe('InFaktTrigger.webhook', () => {
	it('emits the full payload when no filter is set', async () => {
		const body = { event: evt('draft_invoice_created'), resource: { id: 7 } };
		const res = await node.webhook.call(signed(body));
		expect(res.workflowData).toEqual([[{ json: body }]]);
	});

	it('emits when the event is one of the selected ones', async () => {
		const body = { event: evt('invoice_paid'), resource: { uuid: 'u9' } };
		const res = await node.webhook.call(signed(body, ['invoice_paid']));
		expect(res.workflowData).toEqual([[{ json: body }]]);
	});

	it('does not start the workflow when the event is not selected', async () => {
		const body = { event: { name: 'draft_invoice_created' }, resource: { id: 9 } };
		const res = await node.webhook.call(signed(body, ['invoice_paid']));
		expect(res.workflowData).toBeUndefined();
	});

	// The names overlap: send_to_ksef_success must not pass a filter set to send_to_ksef_error.
	it('matches event names exactly, not by fragment', async () => {
		const body = { event: { name: 'send_to_ksef_success' }, resource: {} };
		const res = await node.webhook.call(signed(body, ['send_to_ksef_error']));
		expect(res.workflowData).toBeUndefined();
	});

	it('treats a missing event name as non-matching when a filter is set', async () => {
		const res = await node.webhook.call(signed({ resource: { id: 1 } }, ['invoice_paid']));
		expect(res.workflowData).toBeUndefined();
	});

	// inFakt keeps the webhook inactive until the code it sent comes back.
	it('answers the verification request with the same code and starts nothing', async () => {
		const res = await node.webhook.call(mockWebhookCtx({ verification_code: '3e18cd8c' }).ctx);
		expect(res).toEqual({ webhookResponse: { verification_code: '3e18cd8c' } });
	});

	it('answers the verification even when an event filter is set', async () => {
		const res = await node.webhook.call(
			mockWebhookCtx({ verification_code: 'abc' }, { events: ['invoice_paid'] }).ctx,
		);
		expect(res.webhookResponse).toEqual({ verification_code: 'abc' });
	});

	describe('without a signing secret', () => {
		it('refuses an event with 401 and starts nothing', async () => {
			const body = { event: { name: 'invoice_paid' }, resource: { uuid: 'u1' } };
			const { ctx, res } = mockWebhookCtx(body);
			const out = await node.webhook.call(ctx);
			expect(out).toEqual({ noWebhookResponse: true });
			expect(res.status).toHaveBeenCalledWith(401);
			expect(res.json).toHaveBeenCalledWith({ message: 'Signing Secret is not set on the inFakt Trigger node' });
		});

		// The secret appears in inFakt only once the webhook exists, so the handshake has to work first.
		it('still answers the verification handshake', async () => {
			const out = await node.webhook.call(mockWebhookCtx({ verification_code: 'abc' }).ctx);
			expect(out).toEqual({ webhookResponse: { verification_code: 'abc' } });
		});
	});

	describe('with a signing secret', () => {
		const body = { event: evt('invoice_paid'), resource: { uuid: 'u1' } };
		const raw = JSON.stringify(body);

		it('accepts a request signed with the secret', async () => {
			const { ctx } = mockWebhookCtx(body, { secret: SECRET, signature: sign(raw), raw });
			const res = await node.webhook.call(ctx);
			expect(res.workflowData).toEqual([[{ json: body }]]);
		});

		it('refuses a wrong signature with 401 and starts nothing', async () => {
			const { ctx, res: http } = mockWebhookCtx(body, { secret: SECRET, signature: sign(raw, 'other'), raw });
			const res = await node.webhook.call(ctx);
			expect(res).toEqual({ noWebhookResponse: true });
			expect(http.status).toHaveBeenCalledWith(401);
		});

		it('refuses a request with no signature', async () => {
			const { ctx, res: http } = mockWebhookCtx(body, { secret: SECRET, raw });
			expect(await node.webhook.call(ctx)).toEqual({ noWebhookResponse: true });
			expect(http.status).toHaveBeenCalledWith(401);
		});

		it('checks the signature of the verification request too', async () => {
			const v = { verification_code: '3e18cd8c' };
			const vRaw = JSON.stringify(v);
			const ok = await node.webhook.call(mockWebhookCtx(v, { secret: SECRET, signature: sign(vRaw), raw: vRaw }).ctx);
			expect(ok.webhookResponse).toEqual(v);
			const bad = await node.webhook.call(mockWebhookCtx(v, { secret: SECRET, signature: 'deadbeef', raw: vRaw }).ctx);
			expect(bad).toEqual({ noWebhookResponse: true });
		});
	});
});

describe('isValidSignature', () => {
	it('signs the raw body, so a re-serialised payload does not match', () => {
		const raw = '{"b":1, "a":2}';
		expect(isValidSignature(raw, sign(raw), SECRET)).toBe(true);
		expect(isValidSignature(JSON.stringify(JSON.parse(raw)), sign(raw), SECRET)).toBe(false);
	});

	it('accepts an upper-case hex digest', () => {
		expect(isValidSignature('x', sign('x').toUpperCase(), SECRET)).toBe(true);
	});

	it('rejects a missing or malformed signature without throwing', () => {
		expect(isValidSignature('x', undefined, SECRET)).toBe(false);
		expect(isValidSignature('x', '', SECRET)).toBe(false);
		expect(isValidSignature('x', 'short', SECRET)).toBe(false);
	});
});

describe('InFaktTrigger version 2 - secret from the inFakt Webhook credential', () => {
	// A new event per test: the same uuid twice would be caught as a replay.
	let body: any;
	let raw: string;
	beforeEach(() => {
		body = { event: evt('invoice_paid'), resource: { uuid: 'u1' } };
		raw = JSON.stringify(body);
	});

	it('accepts an event signed with the credential secret', async () => {
		const { ctx } = mockWebhookCtx(body, { version: 2, credential: SECRET, signature: sign(raw), raw });
		const res = await node.webhook.call(ctx);
		expect(res.workflowData).toEqual([[{ json: body }]]);
	});

	it('ignores a leftover node parameter: only the credential counts', async () => {
		const { ctx, res } = mockWebhookCtx(body, { version: 2, secret: SECRET, signature: sign(raw), raw });
		const out = await node.webhook.call(ctx);
		expect(out.workflowData).toBeUndefined();
		expect(res.status).toHaveBeenCalledWith(401);
	});

	it('answers the handshake before a credential is chosen', async () => {
		const { ctx } = mockWebhookCtx({ verification_code: 'abc' }, { version: 2 });
		const res = await node.webhook.call(ctx);
		expect(res.webhookResponse).toEqual({ verification_code: 'abc' });
	});

	it('refuses an event signed with another secret', async () => {
		const { ctx, res } = mockWebhookCtx(body, { version: 2, credential: SECRET, signature: sign(raw, 'other'), raw });
		await node.webhook.call(ctx);
		expect(res.status).toHaveBeenCalledWith(401);
	});

	it('trims a secret pasted with a trailing newline', async () => {
		const { ctx } = mockWebhookCtx(body, { version: 2, credential: `${SECRET}\n `, signature: sign(raw), raw });
		const res = await node.webhook.call(ctx);
		expect(res.workflowData).toEqual([[{ json: body }]]);
	});

	it('version 1 trims its parameter too', async () => {
		const { ctx } = mockWebhookCtx(body, { version: 1, secret: ` ${SECRET} `, signature: sign(raw), raw });
		const res = await node.webhook.call(ctx);
		expect(res.workflowData).toEqual([[{ json: body }]]);
	});

	it('shows the secret field and the upgrade notice only on version 1', () => {
		const props = node.description.properties;
		expect(props.find((p) => p.name === 'signingSecret')?.displayOptions).toEqual({ show: { '@version': [1] } });
		expect(props.find((p) => p.name === 'signingSecret')?.required).toBe(true);
		expect(props.find((p) => p.name === 'upgradeNotice')?.displayOptions).toEqual({ show: { '@version': [1] } });
		expect(node.description.defaultVersion).toBe(2);
		expect(node.description.credentials).toEqual([
			{ name: 'inFaktWebhookApi', required: false, testedBy: 'inFaktWebhookSecretTest', displayOptions: { show: { '@version': [2] } } },
		]);
	});

	it('the credential test accepts a secret and refuses an empty one', async () => {
		const test = node.methods.credentialTest.inFaktWebhookSecretTest;
		const call = (signingSecret: string) =>
			test.call({} as any, { id: '1', name: 'w', type: 'inFaktWebhookApi', data: { signingSecret } });
		await expect(call('abc')).resolves.toMatchObject({ status: 'OK' });
		await expect(call('  ')).resolves.toMatchObject({ status: 'Error' });
	});
});

describe('InFaktTrigger - replayed events', () => {
	const body = { event: evt('invoice_paid', { uuid: 'evt-1' }), resource: { uuid: 'u1' } };
	const raw = JSON.stringify(body);

	it('starts once for an event and answers a replay with 200 without starting', async () => {
		const staticData = {};
		const first = mockWebhookCtx(body, { secret: SECRET, signature: sign(raw), raw, staticData });
		expect((await node.webhook.call(first.ctx)).workflowData).toEqual([[{ json: body }]]);

		const again = mockWebhookCtx(body, { secret: SECRET, signature: sign(raw), raw, staticData });
		const res = await node.webhook.call(again.ctx);
		expect(res).toEqual({});
		expect(again.res.status).not.toHaveBeenCalled();
	});

	// n8n may not save static data written by an event that starts the workflow: the replay must
	// still be caught when the second delivery sees fresh static data.
	it('catches a replay even when n8n did not save the static data', async () => {
		const first = mockWebhookCtx(body, { secret: SECRET, signature: sign(raw), raw, staticData: {} });
		expect((await node.webhook.call(first.ctx)).workflowData).toBeDefined();
		const again = mockWebhookCtx(body, { secret: SECRET, signature: sign(raw), raw, staticData: {} });
		expect(await node.webhook.call(again.ctx)).toEqual({});
	});

	it('catches a replay recorded in static data before a restart', async () => {
		const staticData = { seenEvents: { 'evt-1': Date.now() } };
		const { ctx } = mockWebhookCtx(body, { secret: SECRET, signature: sign(raw), raw, staticData });
		expect(await node.webhook.call(ctx)).toEqual({});
	});

	// Refusing such an event would repeat on every retry until inFakt disabled the whole webhook.
	it.each([
		['no uuid', { name: 'invoice_paid', created_at: new Date().toISOString() }],
		['no created_at', { name: 'invoice_paid', uuid: 'evt-x' }],
		['an unreadable created_at', { name: 'invoice_paid', uuid: 'evt-y', created_at: 'yesterday' }],
	])('starts once for a signed event with %s and catches its retry', async (_, event) => {
		const staticData = {};
		const deliver = async (retry: number) => {
			const b = { event: { ...event, retry_counter: retry }, resource: { uuid: 'u1' } };
			const r = JSON.stringify(b);
			const { ctx, res } = mockWebhookCtx(b, { secret: SECRET, signature: sign(r), raw: r, staticData });
			const out = await node.webhook.call(ctx);
			expect(res.status).not.toHaveBeenCalled();
			return out;
		};
		expect((await deliver(0)).workflowData).toBeDefined();
		expect(await deliver(1)).toEqual({});
	});

	it('answers an event older than the window with 200 and starts nothing', async () => {
		const old = { event: evt('invoice_paid', { created_at: new Date(Date.now() - REPLAY_WINDOW_MS - 60_000).toISOString() }), resource: {} };
		const r = JSON.stringify(old);
		const { ctx, res } = mockWebhookCtx(old, { secret: SECRET, signature: sign(r), raw: r, staticData: {} });
		expect(await node.webhook.call(ctx)).toEqual({});
		expect(res.status).not.toHaveBeenCalled();
	});

	it('reads the time inFakt sends, with microseconds', async () => {
		const live = { event: evt('invoice_paid', { created_at: new Date().toISOString().replace('Z', '417Z') }), resource: {} };
		const r = JSON.stringify(live);
		const { ctx } = mockWebhookCtx(live, { secret: SECRET, signature: sign(r), raw: r, staticData: {} });
		expect((await node.webhook.call(ctx)).workflowData).toBeDefined();
	});
});

describe('checkEvent', () => {
	const DAY = 24 * 3_600_000;

	it('accepts an event once and calls it a replay after that', () => {
		const data: IDataObject = {};
		expect(checkEvent(data, 'a', 10 * DAY, 10 * DAY)).toBe('new');
		expect(checkEvent(data, 'a', 10 * DAY, 11 * DAY)).toBe('replay');
	});

	it('calls an event older than the window stale, even one never seen', () => {
		const data: IDataObject = {};
		expect(checkEvent(data, 'a', 0, REPLAY_WINDOW_MS + 1)).toBe('stale');
		expect(data.seenEvents).toBeUndefined();
	});

	it('forgets an event once it is older than the window, which then keeps it out', () => {
		const data: IDataObject = {};
		expect(checkEvent(data, 'a', DAY, DAY)).toBe('new');
		expect(checkEvent(data, 'b', 9 * DAY, 9 * DAY)).toBe('new');
		expect(data.seenEvents).toEqual({ b: 9 * DAY });
		expect(checkEvent(data, 'a', DAY, 9 * DAY)).toBe('stale');
	});

	// A genuine late delivery on a busy account must still start the workflow, so an event the cap
	// pushed out is accepted again rather than every unknown older event being refused.
	it('keeps at most REPLAY_MAX_EVENTS and still accepts a late event older than all of them', () => {
		const data: IDataObject = {};
		let now = DAY;
		for (let i = 1; i <= REPLAY_MAX_EVENTS + 1; i += 1) checkEvent(data, `e${i}`, now, (now += 1000));
		expect(Object.keys(data.seenEvents as object)).toHaveLength(REPLAY_MAX_EVENTS);
		expect(checkEvent(data, 'late', DAY - 3_600_000, (now += 1000))).toBe('new');
		// ...and remembers it as long as any other, or a retry after the next few events would start
		// the workflow again.
		for (let i = 0; i < 50; i += 1) checkEvent(data, `n${i}`, now, (now += 1000));
		expect(Object.keys(data.seenEvents as object)).toHaveLength(REPLAY_MAX_EVENTS);
		expect(checkEvent(data, 'late', DAY - 3_600_000, (now += 1000))).toBe('replay');
	});

	it('does not take an inherited name for a seen event', () => {
		expect(checkEvent({}, 'constructor', 1000, 1000)).toBe('new');
	});
});

describe('eventKey', () => {
	it('is the event uuid when there is one', () => {
		expect(eventKey({ event: { uuid: ' evt-1 ', retry_counter: 3 } })).toBe('evt-1');
	});

	it('without a uuid, is the same for every retry and different for another event', () => {
		const a = eventKey({ event: { name: 'invoice_paid', retry_counter: 0 }, resource: { uuid: 'u1' } });
		expect(eventKey({ event: { name: 'invoice_paid', retry_counter: 4 }, resource: { uuid: 'u1' } })).toBe(a);
		expect(eventKey({ event: { name: 'invoice_paid', retry_counter: 0 }, resource: { uuid: 'u2' } })).not.toBe(a);
		expect(a).toMatch(/^sha256:[0-9a-f]{64}$/);
	});
});
