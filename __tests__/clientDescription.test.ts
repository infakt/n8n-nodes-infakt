/* eslint-disable @typescript-eslint/no-explicit-any */
import { clientDescription } from '../nodes/InFakt/ClientDescription';

describe('client update form', () => {
	const updateProps = clientDescription.filter((p) =>
		((p.displayOptions?.show as any)?.operation ?? []).includes('update'),
	);

	it('offers the empty default of every dropdown as a real option', () => {
		// Otherwise n8n marks the untouched field as invalid in red.
		for (const p of updateProps.filter((x) => x.type === 'options')) {
			const values = (p.options as Array<{ value: unknown }>).map((o) => o.value);
			expect({ name: p.name, ok: values.includes(p.default) }).toEqual({ name: p.name, ok: true });
		}
	});

	it('calls the empty option Keep Current, once - an empty field is left out of the update', () => {
		for (const p of updateProps.filter((x) => x.type === 'options')) {
			const empty = (p.options as Array<{ name: string; value: unknown }>).filter((o) => o.value === '');
			expect({ name: p.name, empty: empty.map((o) => o.name) }).toEqual({ name: p.name, empty: ['Keep Current'] });
		}
	});

	it('can change website, note and the payment defaults', () => {
		const names = updateProps.map((p) => p.name);
		expect(names).toEqual(expect.arrayContaining(['web_site', 'note', 'payment_method', 'days_to_payment']));
	});
});
