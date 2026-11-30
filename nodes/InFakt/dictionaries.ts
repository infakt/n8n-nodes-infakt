import type { INode } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
export interface DictionaryConfig {
	key: string;
	label: string;
	endpoint: string;     // without leading slash, e.g. 'gtus'
	hasSelected: boolean; // exposes /{endpoint}/selected.json as a listSelected operation
	entityLabel: string;
	scopes: string;
}

// Read-only reference dictionaries. Field shapes are discovered via sandbox
// integration probes (see __tests__/integration/dictionaryList.integration.test.ts);
// all use the api:invoices:read scope per the inFakt API docs.
export const DICTIONARY_CONFIG: Record<string, DictionaryConfig> = {
	gtu: {
		key: 'gtu', label: 'GTU Codes', endpoint: 'gtus', hasSelected: true,
		entityLabel: 'GTU Code', scopes: 'api:invoices:read',
	},
	countries: {
		key: 'countries', label: 'Countries', endpoint: 'countries', hasSelected: false,
		entityLabel: 'Country', scopes: 'api:invoices:read',
	},
	flatRate: {
		key: 'flatRate', label: 'Flat Rates', endpoint: 'flat_rates', hasSelected: false,
		entityLabel: 'Flat Rate', scopes: 'api:invoices:read',
	},
	vatExemption: {
		key: 'vatExemption', label: 'VAT Exemption Reasons', endpoint: 'vat_exemptions', hasSelected: false,
		entityLabel: 'VAT Exemption Reason', scopes: 'api:invoices:read',
	},
};

export function getDictionaryConfig(key: string, node: INode, itemIndex: number): DictionaryConfig {
	const cfg = DICTIONARY_CONFIG[key];
	if (!cfg) throw new NodeOperationError(node, `Unknown dictionary: ${key}`, { itemIndex });
	return cfg;
}
