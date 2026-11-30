import type { IExecuteFunctions, INode, INodeProperties } from 'n8n-workflow';
// @ts-expect-error luxon (from n8n-workflow) ships no type declarations here
import { DateTime } from 'luxon';
import { InFakt } from '../nodes/InFakt/InFakt.node';
import { executeInvoiceTypeOperation } from '../nodes/InFakt/InvoiceExecute';
import { buildCostListQuery } from '../nodes/InFakt/costFilters';
import { toIsoDate } from '../nodes/InFakt/params';

// Date fields are date pickers. inFakt takes calendar days, so whatever the picker or an
// expression gives is sent as YYYY-MM-DD.

describe('toIsoDate', () => {
	it.each([
		['2026-11-19T00:00:00', '2026-11-19'],
		['2026-11-19', '2026-11-19'],
		[' 2026-11-19 ', '2026-11-19'],
		['2026-11-19 10:30', '2026-11-19'],
		['', ''],
		[undefined, ''],
		[null, ''],
	])('%p -> %p', (raw, day) => expect(toIsoDate(raw)).toBe(day));

	it('takes the day of a Luxon DateTime in its own zone', () => {
		expect(toIsoDate(DateTime.fromISO('2026-11-19T23:30:00', { zone: 'Europe/Warsaw' }))).toBe('2026-11-19');
	});

	it('takes the local day of a JS Date', () => {
		expect(toIsoDate(new Date(2026, 10, 19, 23, 30))).toBe('2026-11-19');
	});

	it('passes anything else on, for the validators to name', () => {
		expect(toIsoDate('19.11.2026')).toBe('19.11.2026');
		expect(toIsoDate(new Date('nonsense'))).toBe('');
	});
});

const MOCK_NODE: INode = {
	id: 'test-node', name: 'Test Node', type: '@infakt/n8n-nodes-infakt.inFakt', typeVersion: 1, position: [0, 0], parameters: {},
};

describe('a date picker value reaches inFakt as a day', () => {
	it('on Create of a VAT invoice', async () => {
		const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'ref' });
		const params: Record<string, unknown> = {
			payment_method: 'cash', client_company_name: 'Firma', client_tax_code: '0001110009',
			invoice_date: '2026-11-19T00:00:00', sale_date: DateTime.fromISO('2026-11-18T12:00:00'),
			payment_date: '2026-11-26T00:00:00',
			servicesJson: JSON.stringify([{ name: 'A', unit_net_price: 100, quantity: 1, tax_symbol: '23' }]),
		};
		const ctx = {
			getNodeParameter: (name: string, _i: number, fallback?: unknown) => (name in params ? params[name] : fallback ?? ''),
			getNode: () => MOCK_NODE,
			helpers: { httpRequestWithAuthentication: http },
		} as unknown as IExecuteFunctions;
		await executeInvoiceTypeOperation.call(ctx, 'vat', 'create', 0, 'https://api.infakt.pl');
		const body = http.mock.calls[0][1].body.invoice;
		expect(body).toMatchObject({ invoice_date: '2026-11-19', sale_date: '2026-11-18', payment_date: '2026-11-26' });
	});

	it('on Mark Paid', async () => {
		const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'ref' });
		const params: Record<string, unknown> = { invoiceUuid: 'abc-123', paidDate: '2026-11-19T00:00:00' };
		const ctx = {
			getNodeParameter: (name: string, _i: number, fallback?: unknown) => (name in params ? params[name] : fallback ?? ''),
			getNode: () => MOCK_NODE,
			helpers: { httpRequestWithAuthentication: http },
		} as unknown as IExecuteFunctions;
		await executeInvoiceTypeOperation.call(ctx, 'vat', 'markPaid', 0, 'https://api.infakt.pl');
		const sent = http.mock.calls.map((c) => c[1]).find((o) => o.method === 'POST');
		expect(JSON.stringify(sent)).toContain('"paid_date":"2026-11-19"');
	});

	it('in the cost filters', () => {
		expect(buildCostListQuery({ issueDateFrom: '2026-11-01T00:00:00', issueDateTo: '2026-11-30' })).toMatchObject({
			'q[issue_date_gteq]': '2026-11-01',
			'q[issue_date_lteq]': '2026-11-30',
		});
	});
});

describe('the form offers a date picker', () => {
	const properties = new InFakt().description.properties;
	const dateNames = ['invoice_date', 'sale_date', 'payment_date', 'paidDate', 'nextNumberDate', 'confirmation_date',
		'advance_date', 'issue_date', 'service_date', 'dateFrom', 'dateTo'];

	it.each(dateNames)('%s', (name) => {
		const fields = properties.filter((p: INodeProperties) => p.name === name);
		expect(fields.length).toBeGreaterThan(0);
		for (const field of fields) expect(field.type).toBe('dateTime');
	});
});
