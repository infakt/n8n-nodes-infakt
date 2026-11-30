/* eslint-disable @typescript-eslint/no-explicit-any */
import { invoiceDescription, PAYMENT_METHOD_OPTIONS } from '../nodes/InFakt/InvoiceDescription';
import { INVOICE_FIELDS, OSS_INVOICE_FIELDS, FISCAL_REPORT_FIELDS } from '../nodes/InFakt/mappers';
import { INVOICE_TYPE_CONFIG } from '../nodes/InFakt/invoiceTypes';

function byName(name: string) {
	return invoiceDescription.find((p) => p.name === name);
}

function allByName(name: string) {
	return invoiceDescription.filter((p) => p.name === name);
}

function getInvoiceTypes(prop: any): string[] {
	return (prop?.displayOptions?.show as any)?.invoiceType ?? [];
}

describe('invoiceDescription invoiceType selector', () => {
	it('exposes an invoiceType selector listing every implemented type', () => {
		const sel = byName('invoiceType');
		expect(sel).toBeDefined();
		// Sorted on both sides: the dropdown is ordered alphabetically by label for the UI,
		// which says nothing about the order the types are declared in.
		const values = (sel!.options as Array<{ value: string }>).map((o) => o.value);
		expect(values.slice().sort()).toEqual(Object.keys(INVOICE_TYPE_CONFIG).slice().sort());
	});

	it('every property — including the invoiceType and operation selectors — is scoped to resource=invoice', () => {
		for (const p of invoiceDescription) {
			expect((p.displayOptions?.show as any)?.resource).toEqual(['invoice']);
		}
	});
});

describe('field naming — names must match executor getNodeParameter calls', () => {
	// INVOICE_FIELDS are the exact names collectInvoiceTypeParams iterates over, so a
	// property whose name drifts from this list silently stops being sent to the API.
	// One entry is collected but deliberately not exposed on the VAT form: sale_type belongs to
	// consumer sales rather than a VAT invoice.
	const NOT_ON_THE_VAT_FORM = ['sale_type'];

	for (const field of INVOICE_FIELDS.filter((f) => !NOT_ON_THE_VAT_FORM.includes(f))) {
		it(`property name="${field}" exists scoped to invoiceType=['vat']`, () => {
			const vatScoped = allByName(field).filter((p) => getInvoiceTypes(p).includes('vat'));
			expect(vatScoped.length).toBeGreaterThan(0);
		});
	}

	it('services, invoiceUuid and asyncReference are scoped to invoiceType=["vat"]', () => {
		for (const name of ['services', 'servicesJson', 'invoiceUuid', 'asyncReference']) {
			const vatScoped = allByName(name).filter((p) => getInvoiceTypes(p).includes('vat'));
			expect(vatScoped.length).toBeGreaterThan(0);
		}
	});

	// The types on their own collections carry their own field lists, and their forms are
	// written out separately rather than reusing the VAT one - so each needs the same guard.
	for (const field of OSS_INVOICE_FIELDS) {
		it(`property name="${field}" exists scoped to invoiceType=['oss']`, () => {
			const ossScoped = allByName(field).filter((p) => getInvoiceTypes(p).includes('oss'));
			expect(ossScoped.length).toBeGreaterThan(0);
		});
	}

	for (const field of FISCAL_REPORT_FIELDS) {
		it(`property name="${field}" exists scoped to invoiceType=['fiscal']`, () => {
			const scoped = allByName(field).filter((p) => getInvoiceTypes(p).includes('fiscal'));
			expect(scoped.length).toBeGreaterThan(0);
		});
	}

	it('every type that can create offers a services collection and an async reference', () => {
		for (const [type, cfg] of Object.entries(INVOICE_TYPE_CONFIG)) {
			if (!cfg.requiresServices) continue;
			for (const name of ['services', 'servicesJson', 'asyncReference']) {
				const scoped = allByName(name).filter((p) => getInvoiceTypes(p).includes(type));
				expect(scoped.length).toBeGreaterThan(0);
			}
		}
	});

	it('scopes the margin-only fields to the margin invoice', () => {
		expect(getInvoiceTypes(byName('margin_kind'))).toEqual(['margin']);
	});

	it('prices margin invoice lines by sell price and margin, not like a VAT invoice', () => {
		const lines = allByName('services').filter((p) => getInvoiceTypes(p).includes('margin'));
		expect(lines).toHaveLength(1);
		expect(getInvoiceTypes(lines[0])).toEqual(['margin']);
		const values = (lines[0].options as Array<{ values: Array<{ name: string }> }>)[0].values.map((v) => v.name);
		expect(values).toEqual(expect.arrayContaining(['gross_with_margin_amount_price', 'margin_amount_price']));
		expect(values).not.toContain('unit_net_price');
		expect(values).not.toContain('gross_price');
	});
});

describe('Operation dropdowns match INVOICE_TYPE_CONFIG', () => {
	// Regression guard: the operation dropdown shown for a type must list ONLY values
	// the executor router actually accepts for it, otherwise the UI offers dead options.
	for (const invoiceType of Object.keys(INVOICE_TYPE_CONFIG)) {
		const configOps = INVOICE_TYPE_CONFIG[invoiceType as 'vat'].operations;
		if (configOps.length === 0) continue;

		it(`operation dropdown for invoiceType="${invoiceType}" offers only ops in its config`, () => {
			const opProps = invoiceDescription.filter(
				(p) => p.name === 'operation' && getInvoiceTypes(p).includes(invoiceType),
			);
			expect(opProps.length).toBeGreaterThan(0);
			const offeredValues = opProps.flatMap((p) =>
				(p.options as Array<{ value: string }>).map((o) => o.value),
			);
			for (const v of offeredValues) {
				expect(configOps).toContain(v);
			}
		});

		it(`operation dropdown for invoiceType="${invoiceType}" offers every op in its config`, () => {
			// The other direction: an operation the router accepts but the form never offers is
			// reachable only from an expression, which is not how anyone finds a feature.
			const offeredValues = invoiceDescription
				.filter((p) => p.name === 'operation' && getInvoiceTypes(p).includes(invoiceType))
				.flatMap((p) => (p.options as Array<{ value: string }>).map((o) => o.value));
			for (const op of configOps) {
				expect(offeredValues).toContain(op);
			}
		});
	}

	it('says so in the form when a type has no operations yet', () => {
		// Daily takings is declared but not implementable: /daily_revenues is named in the API
		// reference without a field schema. An empty form would read as a broken node, so the
		// type shows a notice instead of an operation dropdown.
		for (const [type, cfg] of Object.entries(INVOICE_TYPE_CONFIG)) {
			if (cfg.operations.length > 0) continue;
			const opProps = invoiceDescription.filter(
				(p) => p.name === 'operation' && getInvoiceTypes(p).includes(type),
			);
			expect(opProps).toHaveLength(0);
			const notices = invoiceDescription.filter(
				(p) => p.type === 'notice' && getInvoiceTypes(p).includes(type),
			);
			expect(notices.length).toBeGreaterThan(0);
		}
	});
});

describe('update form', () => {
	const updateProps = invoiceDescription.filter(
		(p) => ((p.displayOptions?.show as any)?.operation ?? []).includes('update') &&
			getInvoiceTypes(p).includes('vat'),
	);

	it('has no Wait For Completion - an update is not an async task', () => {
		expect(updateProps.find((p) => p.name === 'waitForCompletion')).toBeUndefined();
	});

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
});

// The toggle used to list ['vat'] by hand while the executor read syncMarkPaid.
describe('Mark Paid Wait For Completion', () => {
	const markPaidWait = invoiceDescription.find(
		(p) => p.name === 'waitForCompletion' && ((p.displayOptions?.show as any)?.operation ?? []).includes('markPaid'),
	);

	it('is offered for every type marked paid asynchronously, and only those', () => {
		const asyncTypes = Object.values(INVOICE_TYPE_CONFIG)
			.filter((c) => c.operations.includes('markPaid') && !c.syncMarkPaid)
			.map((c) => c.type);
		expect(asyncTypes.length).toBeGreaterThan(0);
		expect(getInvoiceTypes(markPaidWait).slice().sort()).toEqual(asyncTypes.slice().sort());
	});
});

// inFakt took payment_card without an error and issued the invoice as paid in cash.
describe('payment methods', () => {
	it('offers the values of the inFakt API reference and nothing else', () => {
		expect(PAYMENT_METHOD_OPTIONS.map((o) => o.value).sort()).toEqual([
			'accredited', 'barter', 'bill_of_sale', 'card', 'cash', 'check', 'compensation', 'delivery',
			'dotpay', 'instalment_sale', 'other', 'paypal', 'payu', 'przelewy24', 'tpay', 'transfer',
		]);
	});
});

// inFakt ignores a confirmation sent on Update, so the form must not offer one there.
describe('corrective confirmation', () => {
	it('is offered on Create only, and says so', () => {
		for (const name of ['confirmation', 'confirmation_date']) {
			const ops = allByName(name).flatMap((p: any) => p.displayOptions?.show?.operation ?? []);
			expect(ops).toEqual(['create']);
		}
		expect(byName('confirmation')!.description).toContain('ignores it on Update');
	});
});

// The margin form showed the VAT-shaped Services JSON example, which margin validation refuses.
describe('Services JSON example per invoice type', () => {
	function exampleFor(operation: string, type: string): Array<Record<string, unknown>> {
		const fields = allByName('servicesJson').filter((p: any) => {
			const show = p.displayOptions?.show ?? {};
			return show.operation?.includes(operation) && getInvoiceTypes(p).includes(type);
		});
		expect(fields).toHaveLength(1);
		const match = /Example: (\[.*\])/.exec(fields[0].description ?? '');
		expect(match).not.toBeNull();
		return JSON.parse(match![1]);
	}

	it.each(['create', 'update'])('gives margin lines on %s of a margin invoice', (operation) => {
		for (const line of exampleFor(operation, 'margin')) {
			expect(line).toHaveProperty('gross_with_margin_amount_price');
			expect(line).toHaveProperty('margin_amount_price');
		}
	});

	it.each(['create', 'update'])('gives net-priced lines on %s of a VAT invoice', (operation) => {
		for (const line of exampleFor(operation, 'vat')) {
			expect(line).toHaveProperty('unit_net_price');
			expect(line).toHaveProperty('tax_symbol');
		}
	});
});

// Every price said "groszy", also on forms in EUR or USD.
describe('amount units', () => {
	it('every currency field says amounts are in its minor unit', () => {
		const currencies = allByName('currency');
		expect(currencies.length).toBeGreaterThan(0);
		for (const p of currencies) expect(p.description).toContain('minor unit');
	});

	it('the OSS form, in EUR by default, does not label its amounts in grosze', () => {
		const oss = invoiceDescription.filter((p) => getInvoiceTypes(p).includes('oss'));
		expect(JSON.stringify(oss.map((p) => [p.displayName, p.options]))).not.toMatch(/\(Groszy\)/);
	});
});

// Kind (VAT or proforma) belongs to the VAT invoice; every other type is its own kind.
describe('Kind field', () => {
	it('is offered for the VAT invoice only, on Create and on Update', () => {
		const fields = allByName('kind');
		for (const field of fields) expect(field.displayOptions?.show?.invoiceType).toEqual(['vat']);
		expect(fields.flatMap((p: any) => p.displayOptions.show.operation).sort()).toEqual(['create', 'update']);
	});
});

// One shared list offered Kind on types whose Find ignores it.
describe('Find Search By per invoice type', () => {
	const searchByFor = (type: string) =>
		invoiceDescription.filter(
			(p) => p.name === 'searchBy' && ((p.displayOptions?.show as any)?.invoiceType ?? []).includes(type),
		);
	const values = (type: string) => (searchByFor(type)[0].options as Array<{ value: string }>).map((o) => o.value);

	it.each(['vat', 'corrective', 'advance', 'final', 'margin'])('%s has one Search By, offering only filters its Find sends', (type) => {
		expect(searchByFor(type)).toHaveLength(1);
		const sent = Object.keys(INVOICE_TYPE_CONFIG[type as keyof typeof INVOICE_TYPE_CONFIG].searchByRansack);
		for (const v of values(type)) expect(['all', 'paid_status', ...sent]).toContain(v);
		expect(values(type)).toEqual(expect.arrayContaining(['all', 'paid_status', ...sent]));
	});

	it('offers Kind where it is sent and nowhere else', () => {
		expect(values('vat')).toContain('kind');
		for (const type of ['corrective', 'final', 'margin']) expect(values(type)).not.toContain('kind');
	});

	it('reaches the previous advance filter', () => {
		expect(values('final')).toContain('previous_advance_id');
	});

	it('shows the Query for every filter that reads it', () => {
		const query = invoiceDescription.find((p) => p.name === 'query' && ((p.displayOptions?.show as any)?.invoiceType ?? []).includes('vat'));
		const shownFor = (query!.displayOptions!.show as any).searchBy as string[];
		for (const type of ['vat', 'corrective', 'advance', 'final', 'margin']) {
			for (const v of values(type).filter((x) => x !== 'all' && x !== 'paid_status')) expect(shownFor).toContain(v);
		}
	});
});
