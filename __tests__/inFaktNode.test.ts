import type { IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

// The executors are tested one by one; this suite covers what only the node itself does -
// routing, the base URL, result mapping with pairedItem, and continueOnFail.
jest.mock('../nodes/InFakt/ClientExecute', () => ({ executeClientOperation: jest.fn() }));
jest.mock('../nodes/InFakt/InvoiceExecute', () => ({ executeInvoiceTypeOperation: jest.fn() }));
jest.mock('../nodes/InFakt/InternalInvoiceExecute', () => ({ executeInternalInvoiceOperation: jest.fn() }));
jest.mock('../nodes/InFakt/InternalEvidenceExecute', () => ({ executeInternalEvidenceOperation: jest.fn() }));
jest.mock('../nodes/InFakt/ProductExecute', () => ({ executeProductOperation: jest.fn() }));
jest.mock('../nodes/InFakt/VatRateExecute', () => ({ executeVatRateOperation: jest.fn() }));
jest.mock('../nodes/InFakt/MossVatRateExecute', () => ({ executeMossVatRateOperation: jest.fn() }));
jest.mock('../nodes/InFakt/BankAccountExecute', () => ({ executeBankAccountOperation: jest.fn() }));
jest.mock('../nodes/InFakt/DictionaryExecute', () => ({ executeDictionaryOperation: jest.fn() }));
jest.mock('../nodes/InFakt/CostExecute', () => ({ executeCostOperation: jest.fn() }));
jest.mock('../nodes/InFakt/AccountingExecute', () => ({ executeAccountingOperation: jest.fn() }));
jest.mock('../nodes/InFakt/KsefExecute', () => ({ executeKsefOperation: jest.fn() }));

import { InFakt } from '../nodes/InFakt/InFakt.node';
import { binaryResult } from '../nodes/InFakt/binaryResult';
import { executeClientOperation } from '../nodes/InFakt/ClientExecute';
import { executeInvoiceTypeOperation } from '../nodes/InFakt/InvoiceExecute';
import { executeInternalInvoiceOperation } from '../nodes/InFakt/InternalInvoiceExecute';
import { executeInternalEvidenceOperation } from '../nodes/InFakt/InternalEvidenceExecute';
import { executeProductOperation } from '../nodes/InFakt/ProductExecute';
import { executeVatRateOperation } from '../nodes/InFakt/VatRateExecute';
import { executeMossVatRateOperation } from '../nodes/InFakt/MossVatRateExecute';
import { executeBankAccountOperation } from '../nodes/InFakt/BankAccountExecute';
import { executeDictionaryOperation } from '../nodes/InFakt/DictionaryExecute';
import { executeCostOperation } from '../nodes/InFakt/CostExecute';
import { executeAccountingOperation } from '../nodes/InFakt/AccountingExecute';
import { executeKsefOperation } from '../nodes/InFakt/KsefExecute';

const SANDBOX = 'https://api.sandbox-infakt.pl/api/v3';

function context(
	itemParams: Array<Record<string, unknown>>,
	opts: { continueOnFail?: boolean; environment?: string } = {},
): IExecuteFunctions {
	return {
		getInputData: jest.fn(() => itemParams.map(() => ({ json: {} }))),
		getCredentials: jest.fn(async () => ({ environment: opts.environment ?? 'sandbox' })),
		getNodeParameter: jest.fn((name: string, index: number, fallback?: unknown) =>
			name in itemParams[index] ? itemParams[index][name] : fallback,
		),
		getNode: jest.fn(() => ({ name: 'inFakt', type: '@infakt/n8n-nodes-infakt.inFakt', typeVersion: 1, position: [0, 0], parameters: {} })),
		continueOnFail: jest.fn(() => opts.continueOnFail ?? false),
	} as unknown as IExecuteFunctions;
}

async function run(ctx: IExecuteFunctions): Promise<INodeExecutionData[]> {
	const [items] = await new InFakt().execute.call(ctx);
	return items;
}

beforeEach(() => jest.resetAllMocks());

describe('InFakt node dispatcher', () => {
	it.each([
		['client', executeClientOperation],
		['internalInvoice', executeInternalInvoiceOperation],
		['internalEvidence', executeInternalEvidenceOperation],
		['product', executeProductOperation],
		['vatRate', executeVatRateOperation],
		['mossVatRate', executeMossVatRateOperation],
		['bankAccount', executeBankAccountOperation],
		['cost', executeCostOperation],
		['ksef', executeKsefOperation],
	])('routes %s to its executor with the operation, item index and base URL', async (resource, executor) => {
		(executor as jest.Mock).mockResolvedValue({ ok: resource });
		const items = await run(context([{ resource, operation: 'get' }]));
		expect(executor).toHaveBeenCalledWith('get', 0, SANDBOX);
		expect(items).toEqual([{ json: { ok: resource }, pairedItem: { item: 0 } }]);
	});

	it.each([
		['invoice', 'invoiceType', 'margin', executeInvoiceTypeOperation],
		['dictionary', 'dictionary', 'flatRate', executeDictionaryOperation],
		['accounting', 'accountingType', 'pit', executeAccountingOperation],
	])('passes the %s sub-selector (%s) on to its executor', async (resource, selector, value, executor) => {
		(executor as jest.Mock).mockResolvedValue({});
		await run(context([{ resource, operation: 'find', [selector]: value }]));
		expect(executor).toHaveBeenCalledWith(value, 'find', 0, SANDBOX);
	});

	it('uses the production host for a production credential', async () => {
		(executeClientOperation as jest.Mock).mockResolvedValue({});
		await run(context([{ resource: 'client', operation: 'get' }], { environment: 'production' }));
		expect(executeClientOperation).toHaveBeenCalledWith('get', 0, 'https://api.infakt.pl/api/v3');
	});

	it('refuses an unknown resource, naming the item', async () => {
		const error = await run(context([{ resource: 'nope', operation: 'get' }])).catch((e) => e);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect(error.message).toBe('Unknown resource: nope');
		expect(error.context.itemIndex).toBe(0);
	});

	it('emits one item per array entry, each paired with its input item', async () => {
		(executeClientOperation as jest.Mock)
			.mockResolvedValueOnce([{ id: 1 }, { id: 2 }])
			.mockResolvedValueOnce({ id: 3 });
		const items = await run(context([
			{ resource: 'client', operation: 'find' },
			{ resource: 'client', operation: 'get' },
		]));
		expect(items).toEqual([
			{ json: { id: 1 }, pairedItem: { item: 0 } },
			{ json: { id: 2 }, pairedItem: { item: 0 } },
			{ json: { id: 3 }, pairedItem: { item: 1 } },
		]);
	});

	it('passes a file item on with its binary data', async () => {
		const file = binaryResult({ json: { uuid: 'u1' }, binary: { data: { data: 'JVBER', mimeType: 'application/pdf' } } });
		(executeInvoiceTypeOperation as jest.Mock).mockResolvedValue(file);
		const items = await run(context([{ resource: 'invoice', operation: 'getPdf' }]));
		expect(items).toEqual([{ json: { uuid: 'u1' }, binary: file.binary, pairedItem: { item: 0 } }]);
	});

	it('keeps an API response that merely has a binary key as JSON', async () => {
		(executeClientOperation as jest.Mock).mockResolvedValue({ id: 1, binary: 'not a file' });
		const items = await run(context([{ resource: 'client', operation: 'get' }]));
		expect(items).toEqual([{ json: { id: 1, binary: 'not a file' }, pairedItem: { item: 0 } }]);
	});

	it('with Continue On Fail, turns a failed item into an error item and goes on', async () => {
		(executeClientOperation as jest.Mock)
			.mockRejectedValueOnce(new Error('Client not found'))
			.mockResolvedValueOnce({ id: 2 });
		const items = await run(context(
			[
				{ resource: 'client', operation: 'get' },
				{ resource: 'client', operation: 'get' },
			],
			{ continueOnFail: true },
		));
		expect(items).toEqual([
			{ json: { error: 'Client not found' }, pairedItem: { item: 0 } },
			{ json: { id: 2 }, pairedItem: { item: 1 } },
		]);
	});

	it('masks the message it passes on with Continue On Fail', async () => {
		(executeClientOperation as jest.Mock).mockRejectedValueOnce(
			new Error('Default Days To Payment must be a whole number of days, got "jan@firma.pl".'),
		);
		const items = await run(context([{ resource: 'client', operation: 'get' }], { continueOnFail: true }));
		expect(items[0].json.error).toBe('Default Days To Payment must be a whole number of days, got "***@***".');
	});

	it('without Continue On Fail, stops at the first failed item', async () => {
		(executeClientOperation as jest.Mock).mockRejectedValueOnce(new Error('Client not found'));
		await expect(run(context([
			{ resource: 'client', operation: 'get' },
			{ resource: 'client', operation: 'get' },
		]))).rejects.toThrow('Client not found');
		expect(executeClientOperation).toHaveBeenCalledTimes(1);
	});

	it('wraps an error that is not an n8n error, naming the item', async () => {
		(executeClientOperation as jest.Mock)
			.mockResolvedValueOnce({ id: 1 })
			.mockRejectedValueOnce(new TypeError('x is undefined'));
		const error = await run(context([
			{ resource: 'client', operation: 'get' },
			{ resource: 'client', operation: 'get' },
		])).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect(error).toMatchObject({ message: 'x is undefined', context: { itemIndex: 1 } });
	});

	it('passes an n8n error on unchanged', async () => {
		const original = new NodeOperationError({ name: 'inFakt' } as never, 'Client not found');
		(executeClientOperation as jest.Mock).mockRejectedValueOnce(original);
		await expect(run(context([{ resource: 'client', operation: 'get' }]))).rejects.toBe(original);
	});
});
