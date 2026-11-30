// Tests never ship in the package, so the n8n Cloud runtime restrictions do not apply.
/* eslint-disable @n8n/community-nodes/no-restricted-globals, @n8n/community-nodes/no-restricted-imports */
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

const DIR = join(__dirname, '..', 'n8n_example');
const files = readdirSync(DIR).filter((f) => f.endsWith('.json'));

const INFAKT_TYPES = new Set([
	'@infakt/n8n-nodes-infakt.inFakt',
	'@infakt/n8n-nodes-infakt.inFaktTool', // AI-Agent "usableAsTool" variant of the main node
	'@infakt/n8n-nodes-infakt.inFaktTrigger',
	'@infakt/n8n-nodes-infakt.inFaktPollingTrigger',
]);

describe('example workflows are structurally valid', () => {
	it('there is at least one example workflow', () => {
		expect(files.length).toBeGreaterThan(0);
	});

	describe.each(files)('%s', (file) => {
		const wf = JSON.parse(readFileSync(join(DIR, file), 'utf8')) as {
			nodes: Array<Record<string, unknown>>;
			connections: Record<string, unknown>;
		};

		it('parses and has nodes + connections', () => {
			expect(Array.isArray(wf.nodes)).toBe(true);
			expect(wf.nodes.length).toBeGreaterThan(0);
			expect(wf.connections).toBeTruthy();
			expect(typeof wf.connections).toBe('object');
		});

		it('every node has required structural keys', () => {
			for (const n of wf.nodes) {
				expect(typeof n.name).toBe('string');
				expect(typeof n.type).toBe('string');
				expect(n.typeVersion).toBeDefined();
				expect(Array.isArray(n.position)).toBe(true);
				expect(typeof n.parameters).toBe('object');
			}
		});

		// The webhook trigger is on version 2, which keeps its secret in a credential; the rest on 1.
		it('every inFakt node uses its current typeVersion', () => {
			const infaktNodes = wf.nodes.filter((n) => INFAKT_TYPES.has(n.type as string));
			expect(infaktNodes.length).toBeGreaterThan(0); // each example must showcase the node
			for (const n of infaktNodes) {
				expect(n.typeVersion).toBe(n.type === '@infakt/n8n-nodes-infakt.inFaktTrigger' ? 2 : 1);
			}
		});

		it('the webhook trigger carries a placeholder inFaktWebhookApi credential and no secret', () => {
			for (const n of wf.nodes.filter((x) => x.type === '@infakt/n8n-nodes-infakt.inFaktTrigger')) {
				const creds = n.credentials as Record<string, { id?: string }> | undefined;
				expect(creds?.inFaktWebhookApi?.id).toBe('REPLACE_ME');
				expect(n.parameters).not.toHaveProperty('signingSecret');
			}
		});

		// The webhook trigger does not call the API - inFakt calls it, not the other way round.
		it('every inFakt node that calls the API carries a placeholder inFaktApi credential', () => {
			const callers = wf.nodes.filter(
				(n) => INFAKT_TYPES.has(n.type as string) && n.type !== '@infakt/n8n-nodes-infakt.inFaktTrigger',
			);
			for (const n of callers) {
				const creds = n.credentials as Record<string, { id?: string }> | undefined;
				expect(creds?.inFaktApi?.id).toBe('REPLACE_ME');
			}
		});

		it('opens with a sticky note explaining what it does', () => {
			expect(wf.nodes.some((n) => n.type === 'n8n-nodes-base.stickyNote')).toBe(true);
		});

		// A NIP with a valid checksum may belong to a real company. Example NIPs start with 000,
		// which no tax office issues, and keep a valid checksum so the node accepts them.
		it('uses only artificial NIPs and contact data', () => {
			const raw = readFileSync(join(DIR, file), 'utf8');
			for (const nip of raw.match(/(?<![\d-])\d{10}(?!\d)/g) ?? []) expect(nip.startsWith('000')).toBe(true);
			for (const phone of raw.match(/\+48[\d\s]{9,}/g) ?? []) expect(phone.replace(/\D/g, '')).toBe('48000000000');
		});

		it('contains no leaked API key', () => {
			const raw = readFileSync(join(DIR, file), 'utf8');
			// The credential is injected by n8n at runtime; the key must never appear
			// in a shipped example.
			expect(raw).not.toMatch(/X-inFakt-ApiKey/i);
		});
	});
});
