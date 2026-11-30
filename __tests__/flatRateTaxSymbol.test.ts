import type { INodeProperties } from 'n8n-workflow';
import { InFakt } from '../nodes/InFakt/InFakt.node';
import { INVOICE_TYPE_CONFIG } from '../nodes/InFakt/invoiceTypes';
import {
	buildInternalEvidencePayload,
	buildInternalInvoicePayload,
	buildInvoiceTypePayload,
	pairCorrectionLines,
} from '../nodes/InFakt/mappers';

// An account on the flat rate (ryczałt) is refused most documents without a flat-rate symbol on
// the lines. The node used to drop the field from every line.

const LINE_TYPES = ['vat', 'corrective', 'advance', 'final', 'margin', 'oss', 'fiscal'] as const;

describe('flat_rate_tax_symbol on document lines', () => {
	it.each(LINE_TYPES)('%s keeps the symbol given on a line', (type) => {
		const cfg = INVOICE_TYPE_CONFIG[type];
		const payload = buildInvoiceTypePayload(
			{ services: [{ name: 'Usługa', flat_rate_tax_symbol: '12' }] },
			cfg,
		);
		const services = (payload[cfg.envelope] as { services: Array<Record<string, unknown>> }).services;
		expect(services[0].flat_rate_tax_symbol).toBe('12');
	});

	it.each(LINE_TYPES)('%s leaves an empty symbol out', (type) => {
		const cfg = INVOICE_TYPE_CONFIG[type];
		const payload = buildInvoiceTypePayload({ services: [{ name: 'Usługa', flat_rate_tax_symbol: '' }] }, cfg);
		const services = (payload[cfg.envelope] as { services: Array<Record<string, unknown>> }).services;
		expect(services[0]).not.toHaveProperty('flat_rate_tax_symbol');
	});

	it('internal invoice keeps the symbol on a line', () => {
		const payload = buildInternalInvoicePayload({
			services: [{ tax_symbol: '23', net_price: 10000, flat_rate_tax_symbol: '8.5' }],
		});
		expect(payload.internal_invoice.services).toEqual([
			{ tax_symbol: '23', net_price: 10000, flat_rate_tax_symbol: '8.5' },
		]);
	});

	it('internal evidence sends the symbol at the top level', () => {
		const payload = buildInternalEvidencePayload({ service_name: 'Sprzedaż', flat_rate_tax_symbol: '3' });
		expect(payload.internal_evidence.flat_rate_tax_symbol).toBe('3');
	});
});

describe('pairCorrectionLines and the flat-rate symbol', () => {
	const before = [{ id: 1, name: 'A', tax_symbol: '23', flat_rate_tax_symbol: '12', quantity: 1, unit_net_price: 10000 }];

	it('resends the original line with its symbol, and the corrected line inherits it', () => {
		const lines = pairCorrectionLines(before, [{ name: 'A', tax_symbol: '23', quantity: 1, unit_net_price: 9000 }]);
		expect(lines[0]).toMatchObject({ flat_rate_tax_symbol: '12', correction: false });
		expect(lines[1]).toMatchObject({ flat_rate_tax_symbol: '12', unit_net_price: 9000, correction: true });
	});

	it('keeps a symbol the corrected line names itself', () => {
		const lines = pairCorrectionLines(before, [{ name: 'A', flat_rate_tax_symbol: '8.5', unit_net_price: 9000 }]);
		expect(lines[1].flat_rate_tax_symbol).toBe('8.5');
	});

	it('adds nothing when the original has no symbol', () => {
		const lines = pairCorrectionLines([{ name: 'A', tax_symbol: '23', quantity: 1, unit_net_price: 10000 }], [
			{ name: 'A', unit_net_price: 9000 },
		]);
		expect(lines[1]).not.toHaveProperty('flat_rate_tax_symbol');
	});
});

describe('the form offers Flat Rate Tax Symbol', () => {
	const properties = new InFakt().description.properties;
	const lineTables = properties.filter((p) => p.name === 'services' && p.type === 'fixedCollection');

	it('in every line table', () => {
		expect(lineTables.length).toBeGreaterThanOrEqual(6);
		for (const table of lineTables) {
			const item = (table.options as Array<{ values: INodeProperties[] }>)[0];
			expect(item.values.map((v) => v.name)).toContain('flat_rate_tax_symbol');
		}
	});

	it('on the internal evidence', () => {
		const field = properties.find(
			(p) => p.name === 'flat_rate_tax_symbol' && p.displayOptions?.show?.resource?.includes('internalEvidence'),
		);
		expect(field).toBeDefined();
	});
});
