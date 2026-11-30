import { InFakt } from '../nodes/InFakt/InFakt.node';
import { InFaktPollingTrigger } from '../nodes/InFakt/InFaktPollingTrigger.node';
import { InFaktTrigger } from '../nodes/InFakt/InFaktTrigger.node';
import { InFaktApi } from '../credentials/InFaktApi.credentials';
import { InFaktWebhookApi } from '../credentials/InFaktWebhookApi.credentials';

// n8n verification requires the UI in English. Polish diacritics are the cheap, reliable
// sign of a Polish string; internal option values (e.g. 'przychody') carry none and stay as they
// are, so saved workflows keep working.
const POLISH = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/;
const SHOWN = ['displayName', 'name', 'description', 'placeholder', 'hint', 'subtitle', 'action'];

function polishStrings(value: unknown, path: string, out: string[]): string[] {
	if (Array.isArray(value)) {
		value.forEach((v, i) => polishStrings(v, `${path}[${i}]`, out));
	} else if (value && typeof value === 'object') {
		for (const [key, v] of Object.entries(value)) {
			if (typeof v === 'string') {
				if (SHOWN.includes(key) && POLISH.test(v)) out.push(`${path}.${key}: ${v}`);
			} else {
				polishStrings(v, `${path}.${key}`, out);
			}
		}
	}
	return out;
}

describe('node UI is in English', () => {
	it.each([
		['InFakt', new InFakt().description],
		['InFaktPollingTrigger', new InFaktPollingTrigger().description],
		['InFaktTrigger', new InFaktTrigger().description],
		['InFaktApi', new InFaktApi()],
		['InFaktWebhookApi', new InFaktWebhookApi()],
	])('%s shows no Polish text', (label, description) => {
		expect(polishStrings(description, label, [])).toEqual([]);
	});

	it('labels the resources in English', () => {
		const resource = new InFakt().description.properties.find((p) => p.name === 'resource')!;
		expect((resource.options as Array<{ name: string }>).map((o) => o.name)).toEqual([
			'Accounting', 'Bank Account', 'Client', 'Cost', 'Dictionary', 'Internal Evidence',
			'Internal Invoice', 'Invoice', 'KSeF', 'Product', 'VAT Rate', 'VAT Rate (OSS/MOSS)',
		]);
	});
});
