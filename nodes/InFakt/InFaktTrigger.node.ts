import { createHash, createHmac, timingSafeEqual } from 'crypto';
import type {
	ICredentialsDecrypted,
	ICredentialTestFunctions,
	IHookFunctions,
	IDataObject,
	INodeCredentialTestResult,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';

// The events inFakt documents for its webhooks, plus async_invoice_paid_success, which it sends for
// Mark Paid through the async API without listing it. They are matched by exact name - the names
// share fragments ("invoice", "ksef"), so a substring match would let unselected events through.
// n8n's node panel lists each event as an action and, without `action`, builds its label by
// lower-casing the name word by word, which turns KSeF into "k se f".
const EVENT_OPTIONS = [
	{ name: 'Async Invoice Creation Error', value: 'async_invoice_creation_error', action: 'On async invoice creation error' },
	{ name: 'Async Invoice Creation Success', value: 'async_invoice_creation_success', action: 'On async invoice creation success' },
	{
		name: 'Async Invoice Paid Success (Undocumented)',
		value: 'async_invoice_paid_success',
		action: 'On async invoice paid success (undocumented)',
		description: 'Not in the event list inFakt documents - observed when an invoice is marked paid through the async API',
	},
	{ name: 'Draft Invoice Created', value: 'draft_invoice_created', action: 'On draft invoice created' },
	{ name: 'Invoice Deleted', value: 'invoice_deleted', action: 'On invoice deleted' },
	{ name: 'Invoice Paid', value: 'invoice_paid', action: 'On invoice paid' },
	{ name: 'Send to KSeF Error', value: 'send_to_ksef_error', action: 'On send to KSeF error' },
	{ name: 'Send to KSeF Success', value: 'send_to_ksef_success', action: 'On send to KSeF success' },
];

/**
 * inFakt signs every delivery, the verification request included, with X-Infakt-Signature: the
 * hex HMAC-SHA256 of the raw body under the secret shown in the webhook's details, and expects 401
 * when it does not check out (https://pomoc.infakt.pl/hc/pl/articles/14603458812818-Jak-aktywowa%C4%87-dodany-webhook). The raw body
 * is what was signed - re-serialising the parsed JSON could reorder keys or change spacing.
 */
export function isValidSignature(rawBody: Buffer | string, signature: unknown, secret: string): boolean {
	if (typeof signature !== 'string' || signature === '') return false;
	const expected = Buffer.from(createHmac('sha256', secret).update(rawBody).digest('hex'));
	const given = Buffer.from(signature.trim().toLowerCase());
	return expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * The secret, trimmed: pasted from the inFakt panel it often carries a trailing space or newline,
 * and then no signature ever matched. No credential (version 2) or no value means no secret.
 */
async function signingSecret(ctx: IWebhookFunctions): Promise<string> {
	if (ctx.getNode().typeVersion >= 2) {
		try {
			const credentials = await ctx.getCredentials('inFaktWebhookApi');
			return String(credentials.signingSecret ?? '').trim();
		} catch {
			return '';
		}
	}
	return String(ctx.getNodeParameter('signingSecret', '') ?? '').trim();
}

// The signature covers the body only and inFakt sends no timestamp header, so a captured event
// passes the signature check forever. Every event carries its own event.uuid and event.created_at
// (seen on live deliveries): one already accepted is answered 200 again - inFakt must not retry
// it - but starts nothing, and so does one older than the window, which can no longer be told
// apart from a replay. The window and the cap keep the list in the workflow's static data small;
// past 1000 events in the window the oldest are forgotten, and a replay of one of those would
// start the workflow again. Refusing unknown events below that point instead would also drop
// genuine late deliveries - an inFakt retry after n8n was down - on a busy account.
export const REPLAY_WINDOW_MS = 7 * 24 * 3_600_000;
export const REPLAY_MAX_EVENTS = 1000;

interface SeenEvents extends IDataObject {
	// event key -> when this node accepted the event, in ms. The cap evicts by it, so an event
	// accepted late - its created_at older than everything held - lasts as long as any other.
	seenEvents?: Record<string, number>;
}

/**
 * The key an event is remembered by: its uuid, or - should inFakt ever send an event without one -
 * a hash of the body without retry_counter, which is the only part a retry changes. Refusing such
 * an event would repeat on every retry until inFakt disabled the whole webhook.
 */
export function eventKey(body: IDataObject): string {
	const event = (body.event ?? {}) as IDataObject;
	const uuid = typeof event.uuid === 'string' ? event.uuid.trim() : '';
	if (uuid) return uuid;
	const rest: IDataObject = { ...event };
	delete rest.retry_counter;
	return `sha256:${createHash('sha256').update(JSON.stringify({ ...body, event: rest })).digest('hex')}`;
}

// Static data alone does not hold the list: n8n saves what webhook() wrote only after answering,
// and when the event starts the workflow, the execution's own Workflow is built over the same
// object first, which clears the change flag - so every accepted event after the first was lost
// (n8n 2.x, seen on a live webhook 2026-11-05). The list is kept per trigger node in this n8n
// process as well; static data carries it over a restart whenever n8n does save it.
const seenInProcess = new Map<string, SeenEvents>();

/** For tests: forget the uuids kept in this process. */
export function resetSeenEvents(): void {
	seenInProcess.clear();
}

/**
 * 'new' for an event to start the workflow with, which is recorded; 'replay' for an event already
 * accepted; 'stale' for one older than the window, which can no longer be told from a replay.
 */
export function checkEvent(
	data: SeenEvents,
	key: string,
	createdAt: number,
	now = Date.now(),
): 'new' | 'replay' | 'stale' {
	if (now - createdAt > REPLAY_WINDOW_MS) return 'stale';
	const seen = { ...(data.seenEvents ?? {}) };
	// An entry accepted more than the window ago can only match an event whose created_at is older
	// still, which the check above calls stale anyway.
	for (const [k, at] of Object.entries(seen)) if (now - at > REPLAY_WINDOW_MS) delete seen[k];
	data.seenEvents = seen;
	if (Object.prototype.hasOwnProperty.call(seen, key)) return 'replay';
	seen[key] = now;
	const ordered = Object.entries(seen).sort((a, b) => a[1] - b[1]);
	data.seenEvents = Object.fromEntries(ordered.slice(-REPLAY_MAX_EVENTS));
	return 'new';
}

// No usableAsTool: n8n turns every node that sets it into an AI agent tool, triggers included,
// so a trigger would be offered to an agent as "inFakt Trigger Tool".
export class InFaktTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'inFakt Trigger',
		name: 'inFaktTrigger',
		icon: { light: 'file:../../icons/infakt.svg', dark: 'file:../../icons/infakt.dark.svg' },
		group: ['trigger'],
		// Version 2 reads the signing secret from the inFakt Webhook credential, which n8n encrypts.
		// Version 1 kept it as a node parameter - plain text in the database and in every export -
		// and stays only so that existing workflows keep running.
		version: [1, 2],
		defaultVersion: 2,
		subtitle: '={{($parameter["events"] || []).join(", ") || "all events"}}',
		description: 'Starts the workflow when inFakt sends a webhook event (invoice created, paid or deleted, KSeF send result)',
		defaults: { name: 'inFakt Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		// Not required: inFakt shows the secret only after the webhook exists, and the webhook
		// exists only once this URL has answered Zweryfikuj. Until a credential is chosen the node
		// answers that handshake and refuses every event.
		credentials: [
			{
				name: 'inFaktWebhookApi',
				required: false,
				testedBy: 'inFaktWebhookSecretTest',
				displayOptions: { show: { '@version': [2] } },
			},
		],
		webhooks: [
			// responseData defaults to 'firstEntryJson', which onReceived sends back as the literal
			// text. inFakt needs only the 200, so an accepted event gets an empty body.
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				responseData: 'noData',
				path: 'webhook',
				isFullPath: false,
			},
		],
		properties: [
			{
				displayName:
					'inFakt has no API for registering webhooks. Copy the <b>Production URL</b> above into inFakt: Ustawienia, Inne opcje, Webhooki (app.infakt.pl/app/webhooki), activate this workflow and click Zweryfikuj there - this node answers the verification itself. Then create an <b>inFakt Webhook</b> credential with the secret key of the webhook from inFakt and choose it above: no event starts the workflow until it is set.',
				name: 'setupNotice',
				type: 'notice',
				default: '',
				displayOptions: { show: { '@version': [2] } },
			},
			{
				displayName:
					"inFakt has no API for registering webhooks. Copy the <b>Production URL</b> above into inFakt: Ustawienia, Inne opcje, Webhooki (app.infakt.pl/app/webhooki), and click Zweryfikuj there once this workflow is active - this node answers the verification itself. n8n activates this version only with the webhook's secret key in <b>Signing Secret</b> below; for a new webhook, whose secret inFakt shows only after verification, add a new inFakt Trigger node instead.",
				name: 'setupNoticeV1',
				type: 'notice',
				default: '',
				displayOptions: { show: { '@version': [1] } },
			},
			{
				displayName:
					'This version keeps the Signing Secret in the workflow, where n8n does not encrypt it and every export carries it. Add a new inFakt Trigger node, which keeps the secret in an inFakt Webhook credential, and remove this one.',
				name: 'upgradeNotice',
				type: 'notice',
				default: '',
				displayOptions: { show: { '@version': [1] } },
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				options: EVENT_OPTIONS,
				default: [],
				description:
					'Only start the workflow for these events. Leave empty to accept every event inFakt sends. Which events inFakt sends at all is set on the webhook in inFakt.',
			},
			{
				displayName: 'Signing Secret',
				name: 'signingSecret',
				type: 'string',
				typeOptions: { password: true },
				default: '',
				required: true,
				displayOptions: { show: { '@version': [1] } },
				description:
					"The secret key from the webhook's details in inFakt. Every event is checked against it: a request whose X-Infakt-Signature does not match, or any event while the secret is empty, is refused with 401 and starts nothing.",
			},
		],
	};

	methods = {
		credentialTest: {
			// inFakt has no endpoint that checks a webhook secret: it is only ever used to sign the
			// events it sends. The test can check what the credential holds, nothing more.
			async inFaktWebhookSecretTest(
				this: ICredentialTestFunctions,
				credential: ICredentialsDecrypted,
			): Promise<INodeCredentialTestResult> {
				const secret = String(credential.data?.signingSecret ?? '').trim();
				return secret
					? { status: 'OK', message: 'Secret saved. inFakt checks it with the next event it sends.' }
					: { status: 'Error', message: 'Signing Secret is empty.' };
			},
		},
	};

	// inFakt has no API for registering webhooks: the user adds this URL in inFakt by hand (see
	// setupNotice). So there is nothing to look up, create or delete there - n8n is told the
	// webhook exists, and activating or deactivating the workflow does not touch inFakt.
	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				return true;
			},
			async create(this: IHookFunctions): Promise<boolean> {
				return true;
			},
			async delete(this: IHookFunctions): Promise<boolean> {
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const secret = await signingSecret(this);
		if (secret) {
			const signature = this.getHeaderData()['x-infakt-signature'];
			const req = this.getRequestObject();
			if (!isValidSignature(req.rawBody ?? '', signature, secret)) {
				// The status inFakt asks for when the signature does not check out.
				this.getResponseObject().status(401).json({ message: 'Invalid signature' });
				return { noWebhookResponse: true };
			}
		}

		const body = this.getBodyData() as IDataObject;

		// Clicking Zweryfikuj in inFakt sends a random verification_code, and the webhook stays
		// inactive until the same code comes back. It is a handshake, not an event - answer it
		// and do not start the workflow.
		if (body.verification_code !== undefined && body.event === undefined) {
			return { webhookResponse: { verification_code: body.verification_code } };
		}

		// Without a secret nothing can tell inFakt's delivery from anyone else's POST to this URL,
		// so no event starts the workflow. The handshake above still goes through: the webhook has
		// to exist in inFakt before it shows the secret, and it cannot exist without this URL.
		if (!secret) {
			this.getResponseObject()
				.status(401)
				.json({ message: 'Signing Secret is not set on the inFakt Trigger node' });
			return { noWebhookResponse: true };
		}

		const event = (body.event ?? {}) as IDataObject;
		const eventName = String(event.name ?? '');
		const filters = this.getNodeParameter('events', []) as string[];
		if (filters.length > 0 && !filters.includes(eventName)) {
			// Event not selected - acknowledge with 200, or inFakt keeps retrying and eventually
			// disables the webhook, but do not start the workflow.
			return {};
		}
		// Without a readable created_at the event counts from when it arrived.
		const sentAt = typeof event.created_at === 'string' ? Date.parse(event.created_at) : NaN;
		const createdAt = Number.isNaN(sentAt) ? Date.now() : sentAt;
		const nodeKey = `${this.getWorkflow().id ?? ''}:${this.getNode().name}`;
		const staticData = this.getWorkflowStaticData('node') as SeenEvents;
		const merged: SeenEvents = {
			seenEvents: { ...(staticData.seenEvents ?? {}), ...(seenInProcess.get(nodeKey)?.seenEvents ?? {}) },
		};
		const verdict = checkEvent(merged, eventKey(body), createdAt);
		seenInProcess.set(nodeKey, merged);
		staticData.seenEvents = merged.seenEvents;
		// A replay or a stale event is answered 200 - retrying it would not change the answer.
		if (verdict !== 'new') return {};
		return { workflowData: [this.helpers.returnJsonArray([body])] };
	}
}
