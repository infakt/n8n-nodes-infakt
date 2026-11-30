import type { INodePropertyOptions } from 'n8n-workflow';
import { InFakt } from '../nodes/InFakt/InFakt.node';
import { InFaktTrigger } from '../nodes/InFakt/InFaktTrigger.node';
import { InFaktPollingTrigger } from '../nodes/InFakt/InFaktPollingTrigger.node';

// What n8n's node panel builds from the descriptions.

describe('AI agent tools', () => {
	it('the action node is offered as a tool', () => {
		expect(new InFakt().description.usableAsTool).toBe(true);
	});

	// n8n wraps every node with usableAsTool as a tool, triggers included.
	it.each([
		['inFakt Trigger', new InFaktTrigger().description],
		['inFakt Polling Trigger', new InFaktPollingTrigger().description],
	])('%s is not', (_label, description) => {
		expect(description.usableAsTool).toBeUndefined();
	});
});

describe('trigger events in the node panel', () => {
	const events = new InFaktTrigger().description.properties.find((p) => p.name === 'events')!;
	const options = events.options as INodePropertyOptions[];

	// Without `action` the panel lower-cases the name word by word: "On send to k se f error".
	it.each(options.map((o) => [o.value, o]))('%s has its own label', (_value, option) => {
		const o = option as INodePropertyOptions;
		expect(o.action).toMatch(/^On [a-z]/);
		expect(o.action!.toLowerCase()).toBe(`on ${o.name.toLowerCase()}`);
	});

	it('keeps KSeF spelled as KSeF', () => {
		const ksef = options.filter((o) => String(o.value).includes('ksef')).map((o) => o.action);
		expect(ksef).toEqual(['On send to KSeF error', 'On send to KSeF success']);
	});
});
