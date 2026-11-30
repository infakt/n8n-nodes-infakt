import type { IExecuteFunctions, INode, INodeProperties } from 'n8n-workflow';
import { InFakt } from '../nodes/InFakt/InFakt.node';
import { executeInvoiceTypeOperation } from '../nodes/InFakt/InvoiceExecute';
import { executeInternalInvoiceOperation } from '../nodes/InFakt/InternalInvoiceExecute';
import { executeInternalEvidenceOperation } from '../nodes/InFakt/InternalEvidenceExecute';

// inFakt refuses a request that would change a declaration already filed unless it carries
// allow_correction. It documents the flag on Update, Delete, Get PDF and Send Email too.

const MOCK_NODE: INode = {
	id: 'test-node', name: 'Test Node', type: '@infakt/n8n-nodes-infakt.inFakt', typeVersion: 1, position: [0, 0], parameters: {},
};

function run(type: string, operation: string, allowCorrection: boolean) {
	const http = jest.fn().mockResolvedValue(operation === 'getPdf' ? Buffer.from('%PDF') : {});
	const params: Record<string, unknown> = {
		invoiceUuid: 'abc-123', allowCorrection, allowUpdateIssued: true, notes: 'n',
	};
	const ctx = {
		getNodeParameter: (name: string, _i: number, fallback?: unknown) => (name in params ? params[name] : fallback ?? ''),
		getNode: () => MOCK_NODE,
		helpers: {
			httpRequestWithAuthentication: http,
			prepareBinaryData: jest.fn(async () => ({ data: '', mimeType: 'application/pdf' })),
		},
	} as unknown as IExecuteFunctions;
	return { http, done: executeInvoiceTypeOperation.call(ctx, type, operation, 0, 'https://api.infakt.pl') };
}

const methodOf: Record<string, string> = { update: 'PUT', delete: 'DELETE', getPdf: 'GET', sendEmail: 'POST' };

const CASES: Array<[string, string]> = [
	...['vat', 'corrective', 'advance', 'final', 'margin'].flatMap((t) =>
		['update', 'delete', 'getPdf', 'sendEmail'].map((op): [string, string] => [t, op])),
	['fiscal', 'update'], ['fiscal', 'delete'], ['oss', 'delete'],
];

describe('Allow Correction on Update, Delete, Get PDF and Send Email', () => {
	it.each(CASES)('%s %s sends allow_correction when it is on', async (type, operation) => {
		const { http, done } = run(type, operation, true);
		await done;
		const call = http.mock.calls.map((c) => c[1]).find((o) => o.method === methodOf[operation]);
		expect(call.qs).toMatchObject({ allow_correction: true });
	});

	it.each(CASES)('%s %s sends nothing when it is off', async (type, operation) => {
		const { http, done } = run(type, operation, false);
		await done;
		for (const [, options] of http.mock.calls) expect(options.qs?.allow_correction).toBeUndefined();
	});
});

describe('the form shows Allow Correction where inFakt documents it', () => {
	const fields = new InFakt().description.properties.filter((p: INodeProperties) => p.name === 'allowCorrection');
	const shown = (type: string, operation: string) => fields.some((f) => {
		const show = f.displayOptions?.show ?? {};
		return ((show.invoiceType as string[] | undefined) ?? []).includes(type) && (show.operation as string[]).includes(operation);
	});

	it.each(CASES)('%s %s', (type, operation) => expect(shown(type, operation)).toBe(true));

	it.each([['oss', 'getPdf'], ['oss', 'sendEmail'], ['fiscal', 'getPdf'], ['vat', 'get']])(
		'not on %s %s', (type, operation) => expect(shown(type, operation)).toBe(false),
	);
});

describe('Allow Correction on internal documents', () => {
	const routers = { internalInvoice: executeInternalInvoiceOperation, internalEvidence: executeInternalEvidenceOperation };
	const INTERNAL: Array<[keyof typeof routers, string, string]> = [
		['internalInvoice', 'update', 'PUT'], ['internalInvoice', 'delete', 'DELETE'], ['internalInvoice', 'markAccounted', 'PUT'],
		['internalEvidence', 'update', 'PUT'], ['internalEvidence', 'delete', 'DELETE'], ['internalEvidence', 'getPdf', 'GET'],
	];

	function runInternal(resource: keyof typeof routers, operation: string, allowCorrection: boolean) {
		const http = jest.fn().mockResolvedValue(operation === 'getPdf' ? Buffer.from('%PDF') : {});
		const params: Record<string, unknown> = {
			internalInvoiceUuid: 'abc-123', internalEvidenceUuid: 'abc-123', allowCorrection, notes: 'n',
		};
		const ctx = {
			getNodeParameter: (name: string, _i: number, fallback?: unknown) => (name in params ? params[name] : fallback ?? ''),
			getNode: () => MOCK_NODE,
			helpers: {
				httpRequestWithAuthentication: http,
				prepareBinaryData: jest.fn(async () => ({ data: '', mimeType: 'application/pdf' })),
			},
		} as unknown as IExecuteFunctions;
		return { http, done: routers[resource].call(ctx, operation, 0, 'https://api.infakt.pl') };
	}

	it.each(INTERNAL)('%s %s sends allow_correction when it is on', async (resource, operation, method) => {
		const { http, done } = runInternal(resource, operation, true);
		await done;
		const call = http.mock.calls.map((c) => c[1]).find((o) => o.method === method);
		expect(call.qs).toMatchObject({ allow_correction: true });
	});

	it.each(INTERNAL)('%s %s sends nothing when it is off', async (resource, operation) => {
		const { http, done } = runInternal(resource, operation, false);
		await done;
		for (const [, options] of http.mock.calls) expect(options.qs?.allow_correction).toBeUndefined();
	});

	it.each(INTERNAL)('the form shows it on %s %s', (resource, operation) => {
		const shown = new InFakt().description.properties.some((p: INodeProperties) => p.name === 'allowCorrection'
			&& (p.displayOptions?.show?.resource as string[] | undefined)?.includes(resource)
			&& (p.displayOptions?.show?.operation as string[]).includes(operation));
		expect(shown).toBe(true);
	});
});
