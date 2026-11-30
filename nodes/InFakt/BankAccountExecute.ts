import type { IExecuteFunctions, JsonObject } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import {
	BANK_ACCOUNT_FIELDS,
	buildBankAccountPayload,
	buildBankAccountFindQueryParams,
	buildBankAccountDeleteOutput,
} from './mappers';
import { infaktRequest, pathSegment } from './http';
import { makeErrorHandler, type ApiErrorHandler } from './errors';
import { getStringParam, getBoolParam } from './params';
import { listCollection, readFindCriterion, readPaging } from './list';

// Bank accounts live under /bank_accounts. Envelope: { bank_account }.
// Synchronous CRUD, keyed by integer id (param: bankAccountId).
const ENDPOINT = 'bank_accounts';

export const handleApiError: ApiErrorHandler = makeErrorHandler({
	entityLabel: 'Bank Account',
	scopes: 'api:sensitive:bank_accounts:read, api:sensitive:bank_accounts:write',
});

function collectBankAccountParams(ctx: IExecuteFunctions, index: number): Record<string, unknown> {
	const params: Record<string, unknown> = {};
	for (const field of BANK_ACCOUNT_FIELDS) {
		if (field === 'default') {
			// Only send `default` when explicitly enabled — never push default:false.
			if (getBoolParam(ctx, 'default', index, false)) params.default = true;
			continue;
		}
		const raw = getStringParam(ctx, field, index);
		if (raw) params[field] = raw;
	}
	return params;
}

async function executeCreate(this: IExecuteFunctions, index: number, baseUrl: string): Promise<JsonObject> {
	const accountNumber = getStringParam(this, 'account_number', index);
	const bankName = getStringParam(this, 'bank_name', index);
	if (!accountNumber) {
		throw new NodeOperationError(this.getNode(), 'Account Number is required.', { itemIndex: index });
	}
	if (!bankName) {
		throw new NodeOperationError(this.getNode(), 'Bank Name is required.', { itemIndex: index });
	}

	const body = buildBankAccountPayload(collectBankAccountParams(this, index));

	try {
		const response = (await infaktRequest(this, {
			method: 'POST',
			url: `${baseUrl}/${ENDPOINT}.json`,
			body,
			json: true,
		})) as JsonObject;
		return { ...response, was_created: true };
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeGet(this: IExecuteFunctions, index: number, baseUrl: string): Promise<JsonObject> {
	const id = getStringParam(this, 'bankAccountId', index);
	if (!id) {
		throw new NodeOperationError(this.getNode(), 'Bank Account ID is required.', { itemIndex: index });
	}
	try {
		return (await infaktRequest(this, {
			method: 'GET',
			url: `${baseUrl}/${ENDPOINT}/${pathSegment(id)}.json`,
			json: true,
		})) as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeFind(this: IExecuteFunctions, index: number, baseUrl: string): Promise<JsonObject[]> {
	const { returnAll, limit } = readPaging(this, index);
	const qs = buildBankAccountFindQueryParams({
		...readFindCriterion(this, index),
		order: getStringParam(this, 'order', index) || undefined,
	});
	return listCollection(this, `${baseUrl}/${ENDPOINT}.json`, qs, { returnAll, limit }, handleApiError);
}

async function executeUpdate(this: IExecuteFunctions, index: number, baseUrl: string): Promise<JsonObject> {
	const id = getStringParam(this, 'bankAccountId', index);
	if (!id) {
		throw new NodeOperationError(this.getNode(), 'Bank Account ID is required.', { itemIndex: index });
	}
	const body = buildBankAccountPayload(collectBankAccountParams(this, index));
	try {
		const response = (await infaktRequest(this, {
			method: 'PUT',
			url: `${baseUrl}/${ENDPOINT}/${pathSegment(id)}.json`,
			body,
			json: true,
		})) as JsonObject;
		return { ...response, was_updated: true };
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeDelete(this: IExecuteFunctions, index: number, baseUrl: string): Promise<JsonObject> {
	const id = getStringParam(this, 'bankAccountId', index);
	if (!id) {
		throw new NodeOperationError(this.getNode(), 'Bank Account ID is required.', { itemIndex: index });
	}
	try {
		await infaktRequest(this, {
			method: 'DELETE',
			url: `${baseUrl}/${ENDPOINT}/${pathSegment(id)}.json`,
			json: true,
		});
		return buildBankAccountDeleteOutput(id) as unknown as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

export async function executeBankAccountOperation(
	this: IExecuteFunctions,
	operation: string,
	index: number,
	baseUrl: string,
): Promise<JsonObject | JsonObject[]> {
	switch (operation) {
		case 'create':
			return executeCreate.call(this, index, baseUrl);
		case 'get':
			return executeGet.call(this, index, baseUrl);
		case 'find':
			return executeFind.call(this, index, baseUrl);
		case 'update':
			return executeUpdate.call(this, index, baseUrl);
		case 'delete':
			return executeDelete.call(this, index, baseUrl);
		default:
			throw new NodeOperationError(this.getNode(), `Unknown bank account operation: ${operation}`, {
				itemIndex: index,
			});
	}
}
