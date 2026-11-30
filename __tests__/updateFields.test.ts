/* eslint-disable @typescript-eslint/no-explicit-any */
import { InFakt } from '../nodes/InFakt/InFakt.node';

const properties = new InFakt().description.properties;

function updateOnly(p: any): boolean {
	const ops = p.displayOptions?.show?.operation;
	return Array.isArray(ops) && ops.length === 1 && ops[0] === 'update';
}

// An untouched Update dropdown defaulted to '' with no such option, which n8n flags invalid.
describe('Update fields', () => {
	it('every Update dropdown offers its default, so an untouched field is valid', () => {
		const dropdowns = properties.filter((p) => updateOnly(p) && p.type === 'options');
		expect(dropdowns.length).toBeGreaterThan(0);
		for (const p of dropdowns) {
			const values = (p.options as Array<{ value: unknown }>).map((o) => o.value);
			expect({ name: p.name, ok: values.includes(p.default) }).toEqual({ name: p.name, ok: true });
		}
	});

	// A 0 or an off on Update is skipped, and the field has to say so.
	it('every Update number and switch says that its default keeps the current value', () => {
		// Allow Update of Sent or Paid Invoice steers the operation; it is not a value to keep.
		const fields = properties.filter(
			(p) => updateOnly(p) && (p.type === 'number' || p.type === 'boolean') && p.name !== 'allowUpdateIssued',
		);
		expect(fields.length).toBeGreaterThan(0);
		for (const p of fields) {
			const says = /keep the current|keeps the current|leaves the current|unchanged/i.test(p.description ?? '');
			expect({ name: p.name, says }).toEqual({ name: p.name, says: true });
		}
	});

	it('does not offer the Create-only duplicate check on Update', () => {
		expect(properties.filter((p) => updateOnly(p) && p.name === 'check_duplicate_number')).toEqual([]);
	});
});
