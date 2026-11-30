import type { INode } from 'n8n-workflow';
import { ACCOUNTING_CONFIG } from '../nodes/InFakt/accounting';
import { DICTIONARY_CONFIG } from '../nodes/InFakt/dictionaries';
import { INVOICE_TYPE_CONFIG } from '../nodes/InFakt/invoiceTypes';
import type { ApiErrorHandler } from '../nodes/InFakt/errors';
import { handleApiError as bankAccount } from '../nodes/InFakt/BankAccountExecute';
import { handleApiError as client } from '../nodes/InFakt/ClientExecute';
import { handleApiError as cost } from '../nodes/InFakt/CostExecute';
import { handleApiError as internalEvidence } from '../nodes/InFakt/InternalEvidenceExecute';
import { handleApiError as internalInvoice } from '../nodes/InFakt/InternalInvoiceExecute';
import { handleApiError as invoice } from '../nodes/InFakt/InvoiceExecute';
import { handleApiError as ksef } from '../nodes/InFakt/KsefExecute';
import { handleApiError as mossVatRate } from '../nodes/InFakt/MossVatRateExecute';
import { handleApiError as product } from '../nodes/InFakt/ProductExecute';
import { handleApiError as vatRate } from '../nodes/InFakt/VatRateExecute';

// The ten scopes on the inFakt API key form (docs.infakt.pl/referencje/uprawnienia). A 401/403
// message that names anything else sends the user looking for a checkbox that is not there.
const DOCUMENTED = new Set([
	'api:invoices:read',
	'api:invoices:write',
	'api:costs:read',
	'api:costs:write',
	'api:accounting:read',
	'api:accounting:write',
	'api:account:read',
	'api:sensitive:bank_accounts:read',
	'api:sensitive:bank_accounts:write',
	'api:ksef:integration:write',
]);

const NODE = { name: 'inFakt', type: '@infakt/n8n-nodes-infakt.inFakt', typeVersion: 1, position: [0, 0], parameters: {} } as unknown as INode;

const HANDLERS: Record<string, ApiErrorHandler> = {
	bankAccount, client, cost, internalEvidence, internalInvoice, invoice, ksef, mossVatRate, product, vatRate,
};

function scopesIn403(handle: ApiErrorHandler): string {
	try {
		handle({ httpCode: '403' }, NODE);
	} catch (error) {
		const m = /missing required scope \(([^)]*)\)/.exec((error as Error).message);
		if (m) return m[1];
	}
	throw new Error('403 message names no scopes');
}

function unknown(scopes: string): string[] {
	return scopes.split(',').map((s) => s.trim()).filter((s) => !DOCUMENTED.has(s));
}

describe('scopes named in error messages', () => {
	it.each(Object.entries(HANDLERS))('%s names only scopes inFakt offers', (_name, handle) => {
		expect(unknown(scopesIn403(handle))).toEqual([]);
	});

	it.each(Object.entries(INVOICE_TYPE_CONFIG))('invoice type %s names only scopes inFakt offers', (_type, cfg) => {
		expect(unknown(cfg.scopes)).toEqual([]);
	});

	it('accounting and dictionaries name only scopes inFakt offers', () => {
		for (const cfg of [...Object.values(ACCOUNTING_CONFIG), ...Object.values(DICTIONARY_CONFIG)]) {
			expect(unknown(cfg.scopes)).toEqual([]);
		}
	});
});
