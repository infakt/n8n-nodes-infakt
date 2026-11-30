import type { INode } from 'n8n-workflow';
import { ACCOUNTING_CONFIG, getAccountingConfig } from '../nodes/InFakt/accounting';

describe('ACCOUNTING_CONFIG', () => {
	it('maps the three accounting types to their endpoints', () => {
		expect(ACCOUNTING_CONFIG.jpkV7.endpoint).toBe('saf_v7_files');
		expect(ACCOUNTING_CONFIG.incomeTax.endpoint).toBe('income_taxes');
		expect(ACCOUNTING_CONFIG.zus.endpoint).toBe('insurance_fees');
	});

	it('uses the api:accounting read+write scopes for every type', () => {
		for (const key of Object.keys(ACCOUNTING_CONFIG)) {
			expect(ACCOUNTING_CONFIG[key].scopes).toBe('api:accounting:read, api:accounting:write');
		}
	});

	it('gives each type a distinct not-found label', () => {
		const labels = Object.values(ACCOUNTING_CONFIG).map((c) => c.entityLabel);
		expect(new Set(labels).size).toBe(labels.length);
	});
});

describe('getAccountingConfig', () => {
	it('returns the config for a known key', () => {
		expect(getAccountingConfig('zus', { name: 'inFakt' } as INode, 0).endpoint).toBe('insurance_fees');
	});

	it('throws on an unknown key', () => {
		expect(() => getAccountingConfig('bogus', { name: 'inFakt' } as INode, 0)).toThrow(/Unknown accounting type: bogus/);
	});
});
