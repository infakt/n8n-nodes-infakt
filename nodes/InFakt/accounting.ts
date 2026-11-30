import type { INode } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
export interface AccountingTypeConfig {
	key: string;
	label: string;
	endpoint: string; // without leading slash, e.g. 'saf_v7_files'
	entityLabel: string;
	scopes: string;
}

// Accounting documents (read + mark-paid only — the API does not expose generation).
// Field shapes are discovered via a production/sandbox probe (see
// __tests__/integration/accountingList.integration.test.ts); all use api:accounting scopes.
export const ACCOUNTING_CONFIG: Record<string, AccountingTypeConfig> = {
	jpkV7: {
		key: 'jpkV7', label: 'JPK V7', endpoint: 'saf_v7_files',
		entityLabel: 'JPK V7 File', scopes: 'api:accounting:read, api:accounting:write',
	},
	incomeTax: {
		key: 'incomeTax', label: 'PIT (Income Tax)', endpoint: 'income_taxes',
		entityLabel: 'Income Tax', scopes: 'api:accounting:read, api:accounting:write',
	},
	zus: {
		key: 'zus', label: 'ZUS (Insurance Fee)', endpoint: 'insurance_fees',
		entityLabel: 'Insurance Fee', scopes: 'api:accounting:read, api:accounting:write',
	},
};

export function getAccountingConfig(key: string, node: INode, itemIndex: number): AccountingTypeConfig {
	const cfg = ACCOUNTING_CONFIG[key];
	if (!cfg) throw new NodeOperationError(node, `Unknown accounting type: ${key}`, { itemIndex });
	return cfg;
}
