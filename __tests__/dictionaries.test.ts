import type { INode } from 'n8n-workflow';
import { DICTIONARY_CONFIG, getDictionaryConfig } from '../nodes/InFakt/dictionaries';

describe('DICTIONARY_CONFIG', () => {
	it('maps gtu to /gtus with a selected variant', () => {
		expect(DICTIONARY_CONFIG.gtu).toMatchObject({ endpoint: 'gtus', hasSelected: true });
	});
	it('maps countries to /countries with no selected variant', () => {
		expect(DICTIONARY_CONFIG.countries).toMatchObject({ endpoint: 'countries', hasSelected: false });
	});
	it('maps flatRate to /flat_rates with no selected variant', () => {
		expect(DICTIONARY_CONFIG.flatRate).toMatchObject({ endpoint: 'flat_rates', hasSelected: false });
	});
	it('maps vatExemption to /vat_exemptions with no selected variant', () => {
		expect(DICTIONARY_CONFIG.vatExemption).toMatchObject({ endpoint: 'vat_exemptions', hasSelected: false });
	});
	it('every dictionary uses the read scope for invoices', () => {
		for (const cfg of Object.values(DICTIONARY_CONFIG)) {
			expect(cfg.scopes).toBe('api:invoices:read');
			expect(cfg.entityLabel.length).toBeGreaterThan(0);
		}
	});
	it('getDictionaryConfig throws on unknown key', () => {
		expect(() => getDictionaryConfig('nope', { name: 'inFakt' } as INode, 0)).toThrow(/unknown dictionary/i);
	});
});
