import type { IExecuteFunctions, INode, JsonObject } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { validateNip, validateEmail, validateCountryCode, validatePostalCode } from './validators';
import { CLIENT_FIELDS, CLIENT_SEARCH_BY_TO_RANSACK, buildClientPayload, buildFindQueryParams, buildDeleteOutput, isOwnKey } from './mappers';
import { makeErrorHandler, type ApiErrorHandler } from './errors';
import { infaktRequest, pathSegment } from './http';
import { getStringParam } from './params';
import { listCollection, readPaging } from './list';
import { echoValue } from './masking';

export const handleApiError: ApiErrorHandler = makeErrorHandler({
	entityLabel: 'Client',
	scopes: 'api:invoices:read, api:invoices:write',
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getClientParams(ctx: IExecuteFunctions, index: number): Record<string, string> {
	const params: Record<string, string> = {};
	for (const name of CLIENT_FIELDS) {
		const value = getStringParam(ctx, name, index);
		if (value) {
			params[name] = value;
		}
	}
	return params;
}

export function runValidations(params: Record<string, string>, node: INode, itemIndex: number): void {
	if (params.country) {
		const countryResult = validateCountryCode(params.country);
		if (!countryResult.valid) {
			throw new NodeOperationError(node, countryResult.error!, { itemIndex });
		}
	}

	if (params.nip) {
		const nipResult = validateNip(params.nip, params.country);
		if (!nipResult.valid) {
			throw new NodeOperationError(node, nipResult.error!, { itemIndex });
		}
	}

	if (params.email) {
		const emailResult = validateEmail(params.email);
		if (!emailResult.valid) {
			throw new NodeOperationError(node, emailResult.error!, { itemIndex });
		}
	}

	if (params.postal_code) {
		const postalResult = validatePostalCode(params.postal_code, params.country);
		if (!postalResult.valid) {
			throw new NodeOperationError(node, postalResult.error!, { itemIndex });
		}
	}

	if (params.days_to_payment && !/^\d+$/.test(params.days_to_payment)) {
		throw new NodeOperationError(
			node,
			`Default Days To Payment must be a whole number of days, got ${echoValue(params.days_to_payment)}.`,
			{ itemIndex },
		);
	}
}

// The Business Activity Kind as the form shows it - messages name the option, not its value.
const KIND_LABELS: Record<string, string> = {
	private_person: 'Private Person',
	self_employed: 'Self-Employed',
	other_business: 'Other Business',
};

const kindLabel = (kind: string): string => KIND_LABELS[kind] ?? kind;

export function validateBusinessKindFields(
	kind: string,
	params: Record<string, string>,
	node: INode,
	itemIndex: number,
	context = 'required for',
): void {
	if (kind === 'private_person' || kind === 'self_employed') {
		if (!params.first_name) {
			throw new NodeOperationError(node, `First Name is ${context} ${kindLabel(kind)}.`, { itemIndex });
		}
		if (!params.last_name) {
			throw new NodeOperationError(node, `Last Name is ${context} ${kindLabel(kind)}.`, { itemIndex });
		}
	}
	if (kind === 'other_business' || kind === 'self_employed') {
		if (!params.company_name) {
			throw new NodeOperationError(node, `Company Name is ${context} ${kindLabel(kind)}.`, { itemIndex });
		}
	}
}

// ---------------------------------------------------------------------------
// Per-operation executors
// ---------------------------------------------------------------------------

async function executeCreate(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const kind = this.getNodeParameter('business_activity_kind', index) as string;
	const params = getClientParams(this, index);

	validateBusinessKindFields(kind, params, this.getNode(), index);

	// What inFakt itself refuses (sandbox, 2026-11-03): a city for every kind and a NIP for a
	// business. A private person needs neither NIP, e-mail nor postal code.
	if (kind !== 'private_person' && !params.nip) {
		throw new NodeOperationError(this.getNode(), `NIP is required for ${kindLabel(kind)}.`, { itemIndex: index });
	}
	if (!params.city) {
		throw new NodeOperationError(this.getNode(), 'City is required.', { itemIndex: index });
	}

	runValidations(params, this.getNode(), index);

	const body = buildClientPayload(params);

	try {
		const response = (await infaktRequest(this, {
			method: 'POST',
			url: `${baseUrl}/clients.json`,
			body,
			json: true,
		})) as JsonObject;

		return { ...response, was_created: true };
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeFind(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject[]> {
	const searchBy = this.getNodeParameter('searchBy', index) as string;
	const query = String(this.getNodeParameter('query', index) ?? '').trim();
	// Both checks guard the same failure: inFakt drops a filter it does not know or that is
	// blank and answers with every client, so a lookup by an empty NIP - an upsert fed a record
	// without one - got someone else's client back.
	if (!isOwnKey(CLIENT_SEARCH_BY_TO_RANSACK, searchBy)) {
		throw new NodeOperationError(
			this.getNode(),
			`Unknown Search By ${echoValue(searchBy)}. Choose NIP, Email or Company Name.`,
			{ itemIndex: index },
		);
	}
	if (!query) {
		throw new NodeOperationError(this.getNode(), 'Query is required to find a client.', { itemIndex: index });
	}
	const { returnAll, limit } = readPaging(this, index);

	const qs = buildFindQueryParams(searchBy, query, limit);

	return listCollection(this, `${baseUrl}/clients.json`, qs, { returnAll, limit }, handleApiError);
}

async function executeGet(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const clientId = this.getNodeParameter('clientId', index) as number;

	try {
		return (await infaktRequest(this, {
			method: 'GET',
			url: `${baseUrl}/clients/${pathSegment(clientId)}.json`,
			json: true,
		})) as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeUpdate(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const clientId = this.getNodeParameter('clientId', index) as number;
	const params = getClientParams(this, index);

	if (params.business_activity_kind) {
		validateBusinessKindFields(
			params.business_activity_kind,
			params,
			this.getNode(),
			index,
			'required when changing to',
		);
	}

	runValidations(params, this.getNode(), index);

	const body = buildClientPayload(params);

	try {
		const response = (await infaktRequest(this, {
			method: 'PUT',
			url: `${baseUrl}/clients/${pathSegment(clientId)}.json`,
			body,
			json: true,
		})) as JsonObject;

		return { ...response, was_updated: true };
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

async function executeDelete(
	this: IExecuteFunctions,
	index: number,
	baseUrl: string,
): Promise<JsonObject> {
	const clientId = this.getNodeParameter('clientId', index) as number;

	try {
		await infaktRequest(this, {
			method: 'DELETE',
			url: `${baseUrl}/clients/${pathSegment(clientId)}.json`,
			json: true,
		});

		return buildDeleteOutput(clientId) as unknown as JsonObject;
	} catch (error) {
		handleApiError(error, this.getNode());
	}
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

export async function executeClientOperation(
	this: IExecuteFunctions,
	operation: string,
	index: number,
	baseUrl: string,
): Promise<JsonObject | JsonObject[]> {
	switch (operation) {
		case 'create':
			return executeCreate.call(this, index, baseUrl);
		case 'find':
			return executeFind.call(this, index, baseUrl);
		case 'get':
			return executeGet.call(this, index, baseUrl);
		case 'update':
			return executeUpdate.call(this, index, baseUrl);
		case 'delete':
			return executeDelete.call(this, index, baseUrl);
		default:
			throw new NodeOperationError(this.getNode(), `Unknown client operation: ${operation}`, {
				itemIndex: index,
			});
	}
}
