import type {
	IExecuteFunctions,
	INode,
	INodeExecutionData,
	INodeProperties,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { clientDescription } from './ClientDescription';
import { executeClientOperation } from './ClientExecute';
import { DEFAULT_INVOICE_TYPE, invoiceDescription } from './InvoiceDescription';
import { executeInvoiceTypeOperation } from './InvoiceExecute';
import { internalInvoiceDescription } from './InternalInvoiceDescription';
import { executeInternalInvoiceOperation } from './InternalInvoiceExecute';
import { internalEvidenceDescription } from './InternalEvidenceDescription';
import { executeInternalEvidenceOperation } from './InternalEvidenceExecute';
import { productDescription } from './ProductDescription';
import { executeProductOperation } from './ProductExecute';
import { mossVatRateDescription } from './MossVatRateDescription';
import { executeMossVatRateOperation } from './MossVatRateExecute';
import { vatRateDescription } from './VatRateDescription';
import { executeVatRateOperation } from './VatRateExecute';
import { bankAccountDescription } from './BankAccountDescription';
import { executeBankAccountOperation } from './BankAccountExecute';
import { DEFAULT_DICTIONARY, dictionaryDescription } from './DictionaryDescription';
import { executeDictionaryOperation } from './DictionaryExecute';
import { costDescription } from './CostDescription';
import { executeCostOperation } from './CostExecute';
import { accountingDescription, DEFAULT_ACCOUNTING_TYPE } from './AccountingDescription';
import { executeAccountingOperation } from './AccountingExecute';
import { ksefDescription } from './KsefDescription';
import { executeKsefOperation } from './KsefExecute';
import { resolveBaseUrl } from './mappers';
import { isBinaryResult } from './binaryResult';
import { maskSensitive } from './masking';

// One resource list for every area of inFakt. The node used to group resources under a Category
// field and show each list only for its category, but n8n's node panel sets only `resource` and
// `operation` when an action is picked, so every Costs, Accounting and KSeF action landed under
// the default category with a resource that had no field to show it, and failed with "Could not
// get parameter". Workflows saved with `category` still open: n8n drops a parameter the
// node no longer has, and `resource` keeps its value.
const resourceProperty: INodeProperties = {
	displayName: 'Resource',
	name: 'resource',
	type: 'options',
	noDataExpression: true,
	options: [
		{ name: 'Accounting', value: 'accounting' },
		{ name: 'Bank Account', value: 'bankAccount' },
		{ name: 'Client', value: 'client' },
		{ name: 'Cost', value: 'cost' },
		{ name: 'Dictionary', value: 'dictionary' },
		{ name: 'Internal Evidence', value: 'internalEvidence' },
		{ name: 'Internal Invoice', value: 'internalInvoice' },
		{ name: 'Invoice', value: 'invoice' },
		{ name: 'KSeF', value: 'ksef' },
		{ name: 'Product', value: 'product' },
		{ name: 'VAT Rate', value: 'vatRate' },
		{ name: 'VAT Rate (OSS/MOSS)', value: 'mossVatRate' },
	],
	default: 'client',
};

// Errors from the resources are already n8n errors with a message for the user. Anything else
// - a bug, a TypeError - is wrapped, so n8n shows it on this node and item instead of as a crash.
function asNodeError(node: INode, error: unknown, itemIndex: number): NodeApiError | NodeOperationError {
	if (error instanceof NodeApiError || error instanceof NodeOperationError) return error;
	return new NodeOperationError(node, error as Error, { itemIndex });
}

export class InFakt implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'inFakt',
		name: 'inFakt',
		icon: { light: 'file:../../icons/infakt.svg', dark: 'file:../../icons/infakt.dark.svg' },
		group: ['input'],
		version: 1,
		subtitle: '={{$parameter["resource"] + ": " + $parameter["operation"]}}',
		description: 'Issue and manage invoices, clients and products in inFakt, upload costs, read accounting records and work with KSeF',
		defaults: {
			name: 'inFakt',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'inFaktApi',
				required: true,
			},
		],
		properties: [
			resourceProperty,
			...accountingDescription,
			...bankAccountDescription,
			...clientDescription,
			...costDescription,
			...dictionaryDescription,
			...internalEvidenceDescription,
			...internalInvoiceDescription,
			...invoiceDescription,
			...ksefDescription,
			...mossVatRateDescription,
			...productDescription,
			...vatRateDescription,
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		const credentials = await this.getCredentials('inFaktApi');
		const baseUrl = resolveBaseUrl(credentials.environment as string);

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;

				let result: JsonObject | JsonObject[] | INodeExecutionData;
				if (resource === 'client') {
					result = await executeClientOperation.call(this, operation, i, baseUrl);
				} else if (resource === 'invoice') {
					const invoiceType = this.getNodeParameter('invoiceType', i, DEFAULT_INVOICE_TYPE) as string;
					result = await executeInvoiceTypeOperation.call(this, invoiceType, operation, i, baseUrl);
				} else if (resource === 'internalInvoice') {
					result = await executeInternalInvoiceOperation.call(this, operation, i, baseUrl);
				} else if (resource === 'internalEvidence') {
					result = await executeInternalEvidenceOperation.call(this, operation, i, baseUrl);
				} else if (resource === 'product') {
					result = await executeProductOperation.call(this, operation, i, baseUrl);
				} else if (resource === 'vatRate') {
					result = await executeVatRateOperation.call(this, operation, i, baseUrl);
				} else if (resource === 'mossVatRate') {
					result = await executeMossVatRateOperation.call(this, operation, i, baseUrl);
				} else if (resource === 'bankAccount') {
					result = await executeBankAccountOperation.call(this, operation, i, baseUrl);
				} else if (resource === 'dictionary') {
					const dictionary = this.getNodeParameter('dictionary', i, DEFAULT_DICTIONARY) as string;
					result = await executeDictionaryOperation.call(this, dictionary, operation, i, baseUrl);
				} else if (resource === 'cost') {
					result = await executeCostOperation.call(this, operation, i, baseUrl);
				} else if (resource === 'accounting') {
					const accountingType = this.getNodeParameter('accountingType', i, DEFAULT_ACCOUNTING_TYPE) as string;
					result = await executeAccountingOperation.call(this, accountingType, operation, i, baseUrl);
				} else if (resource === 'ksef') {
					result = await executeKsefOperation.call(this, operation, i, baseUrl);
				} else {
					throw new NodeOperationError(this.getNode(), `Unknown resource: ${resource}`, { itemIndex: i });
				}

				if (Array.isArray(result)) {
					for (const item of result) {
						returnData.push({ json: item, pairedItem: { item: i } });
					}
				} else if (isBinaryResult(result)) {
					const data = result as INodeExecutionData;
					returnData.push({ json: data.json, binary: data.binary, pairedItem: { item: i } });
				} else {
					returnData.push({ json: result as JsonObject, pairedItem: { item: i } });
				}
			} catch (error) {
				if (this.continueOnFail()) {
					// The item goes on to the next node - an e-mail, a sheet, an AI agent - so it gets the
					// same masking as a message shown in n8n. API messages are masked already; the node's
					// own may quote an input value.
					returnData.push({
						json: { error: maskSensitive(String((error as Error).message ?? error)) },
						pairedItem: { item: i },
					});
					continue;
				}
				throw asNodeError(this.getNode(), error, i);
			}
		}

		return [returnData];
	}
}
