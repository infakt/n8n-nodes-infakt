import type { IExecuteFunctions, INode } from 'n8n-workflow';
import { executeInvoiceTypeOperation } from '../nodes/InFakt/InvoiceExecute';
import { executeCostOperation } from '../nodes/InFakt/CostExecute';
import { buildCostListQuery } from '../nodes/InFakt/costFilters';
import { invoiceDescription } from '../nodes/InFakt/InvoiceDescription';

// Operations added later: Mark Unpaid, Send Reminder, Cancel in KSeF, fiscal report Update /
// Mark Accounted / Next Number, OSS Next Number and the Cost Get Many filters.

const NODE: INode = {
	id: 'n', name: 'inFakt', type: '@infakt/n8n-nodes-infakt.inFakt', typeVersion: 1, position: [0, 0], parameters: {},
};
const BASE = 'https://api.infakt.pl';

function ctxWith(params: Record<string, unknown>, http: jest.Mock): IExecuteFunctions {
	return {
		getNode: () => NODE,
		getNodeParameter: (name: string, _i: number, def?: unknown) => (name in params ? params[name] : def),
		helpers: { httpRequestWithAuthentication: http },
	} as unknown as IExecuteFunctions;
}

const run = (type: string, op: string, params: Record<string, unknown>, http: jest.Mock) =>
	executeInvoiceTypeOperation.call(ctxWith(params, http), type, op, 0, BASE);

describe('Mark Unpaid', () => {
	it.each([
		['advance', 'advance_invoices'],
		['final', 'final_invoices'],
		['margin', 'margin_invoices'],
	])('%s posts to /%s/{uuid}/unpaid.json', async (type, endpoint) => {
		const http = jest.fn().mockResolvedValue({ uuid: 'u1', number: '1/X/11/2026', status: 'success' });
		const res = await run(type, 'markUnpaid', { invoiceUuid: 'u1' }, http);
		expect(http.mock.calls[0][1]).toMatchObject({ method: 'POST', url: `${BASE}/${endpoint}/u1/unpaid.json` });
		expect(http.mock.calls[0][1].qs).toBeUndefined();
		expect(res).toMatchObject({ uuid: 'u1', status: 'success' });
	});

	it('sends allow_correction when the user allows a change in a closed period', async () => {
		const http = jest.fn().mockResolvedValue({ uuid: 'u1', number: '1', status: 'success' });
		await run('advance', 'markUnpaid', { invoiceUuid: 'u1', allowCorrection: true }, http);
		expect(http.mock.calls[0][1].qs).toEqual({ allow_correction: true });
	});

	it('fails when inFakt answers 200 with status failure', async () => {
		const http = jest.fn().mockResolvedValue({ uuid: 'u1', number: '', status: 'failure' });
		await expect(run('final', 'markUnpaid', { invoiceUuid: 'u1' }, http)).rejects.toThrow(
			/did not mark as unpaid u1 \(status: failure\)/,
		);
	});

	it('is not offered on the VAT, corrective, OSS or fiscal types', async () => {
		for (const type of ['vat', 'corrective', 'oss', 'fiscal']) {
			await expect(run(type, 'markUnpaid', { invoiceUuid: 'u1' }, jest.fn())).rejects.toThrow(/not supported/);
		}
	});
});

describe('Send Reminder', () => {
	it.each([
		['final', 'final_invoices'],
		['margin', 'margin_invoices'],
	])('%s posts to /%s/{uuid}/reminder.json', async (type, endpoint) => {
		const http = jest.fn().mockResolvedValue({ uuid: 'u1', number: '1', status: 'success' });
		await run(type, 'sendReminder', {
			invoiceUuid: 'u1', reminderRecipient: 'a@example.com, b@example.com', reminderContent: 'Prosimy o wpłatę', reminderSendCopy: true,
		}, http);
		expect(http.mock.calls[0][1]).toMatchObject({
			method: 'POST',
			url: `${BASE}/${endpoint}/u1/reminder.json`,
			body: { recipient: 'a@example.com, b@example.com', content: 'Prosimy o wpłatę', send_copy: true },
		});
	});

	it('sends no recipient or content when nothing is overridden - inFakt then e-mails the client', async () => {
		const http = jest.fn().mockResolvedValue({ uuid: 'u1', number: '1', status: 'success' });
		await run('margin', 'sendReminder', { invoiceUuid: 'u1' }, http);
		expect(http.mock.calls[0][1].body).toEqual({ send_copy: false });
	});

	it('refuses a malformed address before calling inFakt', async () => {
		const http = jest.fn();
		await expect(run('final', 'sendReminder', { invoiceUuid: 'u1', reminderRecipient: 'a@example.com, nope' }, http))
			.rejects.toThrow();
		expect(http).not.toHaveBeenCalled();
	});

	it('fails when inFakt answers 200 with status failure', async () => {
		const http = jest.fn().mockResolvedValue({ uuid: 'u1', number: '1/RZL/11/2026', status: 'failure' });
		await expect(run('final', 'sendReminder', { invoiceUuid: 'u1' }, http)).rejects.toThrow(
			/did not send a payment reminder for 1\/RZL\/11\/2026/,
		);
	});

	it('is offered on final and margin invoices only', async () => {
		for (const type of ['vat', 'corrective', 'advance', 'oss', 'fiscal']) {
			await expect(run(type, 'sendReminder', { invoiceUuid: 'u1' }, jest.fn())).rejects.toThrow(/not supported/);
		}
	});
});

describe('Cancel in KSeF', () => {
	it.each(['vat', 'advance', 'final'])('%s posts to /invoices/{uuid}/cancel_ksef.json', async (type) => {
		const http = jest.fn().mockResolvedValue({ request_uuid: 'r1', invoice_kind: 'correction', status: 'sent' });
		const res = await run(type, 'cancelKsef', { invoiceUuid: 'u1' }, http);
		expect(http.mock.calls[0][1]).toMatchObject({ method: 'POST', url: `${BASE}/invoices/u1/cancel_ksef.json` });
		expect(res).toMatchObject({ invoice_kind: 'correction' });
	});

	it('passes inFakt refusal on as an error', async () => {
		const http = jest.fn().mockRejectedValue({ httpCode: '422', message: 'Faktura nie została wysłana do KSeF.' });
		await expect(run('vat', 'cancelKsef', { invoiceUuid: 'u1' }, http)).rejects.toThrow();
	});
});

describe('Next Number on OSS invoices and fiscal reports', () => {
	it.each([
		['oss', 'oss_invoices'],
		['fiscal', 'fiscal_reports'],
	])('%s asks /%s/next_number.json without a kind', async (type, endpoint) => {
		const http = jest.fn().mockResolvedValue({ next_number: '2/X/11/2026' });
		await run(type, 'getNextNumber', { nextNumberDate: '2026-11-16' }, http);
		expect(http.mock.calls[0][1]).toMatchObject({ method: 'GET', url: `${BASE}/${endpoint}/next_number.json` });
		expect(http.mock.calls[0][1].qs).toEqual({ date: '2026-11-16' });
	});
});

describe('fiscal report Update and Mark Accounted', () => {
	it('updates only what was given, under the fiscal_report envelope', async () => {
		const http = jest.fn().mockResolvedValue({ uuid: 'f1' });
		await run('fiscal', 'update', { invoiceUuid: 'f1', notes: 'Kasa nr 1' }, http);
		expect(http).toHaveBeenCalledTimes(1);
		expect(http.mock.calls[0][1]).toMatchObject({ method: 'PUT', url: `${BASE}/fiscal_reports/f1.json` });
		expect(http.mock.calls[0][1].body).toEqual({ fiscal_report: { notes: 'Kasa nr 1' } });
	});

	it('offers no lines on Update - inFakt refuses every line sent there', () => {
		const lineFields = invoiceDescription.filter((p) => {
			const show = (p.displayOptions?.show ?? {}) as Record<string, string[]>;
			return ['services', 'servicesJson'].includes(p.name)
				&& (show.invoiceType ?? []).includes('fiscal') && (show.operation ?? []).includes('update');
		});
		expect(lineFields).toEqual([]);
	});

	it('marks a report accounted on its own collection and reads the nested refusal', async () => {
		const http = jest.fn().mockResolvedValue({ success: false, entities: [{ uuid: 'f1', number: '1/RO/11/2026', status: 'failure' }] });
		await expect(run('fiscal', 'markAccounted', { invoiceUuid: 'f1' }, http)).rejects.toThrow(
			/did not mark 1\/RO\/11\/2026 as accounted/,
		);
		expect(http.mock.calls[0][1]).toMatchObject({ method: 'PUT', url: `${BASE}/fiscal_reports/f1/mark_as_accounted.json` });
	});
});

describe('Cost Get Many filters', () => {
	it('maps every filter onto its documented Ransack key', () => {
		expect(buildCostListQuery({
			search: 'Orlen', sellerName: 'Orlen', sellerTaxCode: '774', number: 'FV', description: 'paliwo',
			categoryContains: 'Pal', issueDateFrom: '2026-11-01', issueDateTo: '2026-11-30',
			receivedDateFrom: '2026-11-02', dueDateTo: '2026-12-15', createdFrom: '2026-10-01', accountedTo: '2026-11-30',
			netMin: 1000, grossMax: 50000, currencies: 'EUR, usd ', categories: 'Paliwo',
			paymentStatus: ['unpaid', 'partial_payment'], accountingStatus: ['to_clarify'],
			withAttachments: 'true', withNotes: 'false',
		})).toEqual({
			'q[search_input]': 'Orlen',
			'q[seller_name_i_cont]': 'Orlen',
			'q[seller_tax_code_i_cont]': '774',
			'q[number_i_cont]': 'FV',
			'q[description_i_cont]': 'paliwo',
			'q[category_i_cont]': 'Pal',
			'q[issue_date_gteq]': '2026-11-01',
			'q[issue_date_lteq]': '2026-11-30',
			'q[received_date_gteq]': '2026-11-02',
			'q[due_date_lteq]': '2026-12-15',
			'q[created_at_gteq]': '2026-10-01',
			'q[accounted_at_date_lteq]': '2026-11-30',
			'q[net_in_cents_gteq]': 1000,
			'q[gross_in_cents_lteq]': 50000,
			'q[currency_in]': ['EUR', 'usd'],
			'q[category_in]': ['Paliwo'],
			'q[payment_document_statuses_symbol_in]': ['unpaid', 'partial_payment'],
			'q[cost_accounting_document_statuses_symbol_in]': ['to_clarify'],
			'q[with_attachments_eq]': true,
			'q[with_notes_eq]': false,
		});
	});

	it('sends nothing for an empty collection', () => {
		expect(buildCostListQuery({})).toEqual({});
	});

	it('refuses With Attachments = No - inFakt ignores it and answers with every cost', () => {
		expect(() => buildCostListQuery({ withAttachments: 'false' })).toThrow(/With Attachments/);
	});

	it('refuses more than one category - inFakt answers it with a server error', () => {
		expect(() => buildCostListQuery({ categories: 'Paliwo, Telefon' })).toThrow(/one category/);
	});

	it('refuses a date inFakt would ignore - it would answer with every cost', () => {
		expect(() => buildCostListQuery({ issueDateFrom: '01.11.2026' })).toThrow(/issueDateFrom.*YYYY-MM-DD/);
	});

	// Values set by an expression arrive as the upstream node had them: n8n does not convert them.
	describe('values from an expression', () => {
		it('reads an amount given as text', () => {
			expect(buildCostListQuery({ grossMin: '5000', netMax: ' 12300 ' })).toEqual({
				'q[gross_in_cents_gteq]': 5000,
				'q[net_in_cents_lteq]': 12300,
			});
		});

		it('rounds an amount that is a whole number apart from float noise', () => {
			expect(buildCostListQuery({ grossMin: 12309.999999999998 })).toEqual({ 'q[gross_in_cents_gteq]': 12310 });
		});

		it('treats 0 and an empty amount as no filter', () => {
			expect(buildCostListQuery({ grossMin: 0, grossMax: '', netMin: null })).toEqual({});
		});

		it.each([['abc'], [-1], ['-1'], [12.5], ['12,50'], [true]])(
			'refuses the amount %p instead of dropping it',
			(value) => {
				expect(() => buildCostListQuery({ grossMin: value })).toThrow(/grossMin.*whole number of groszy/);
			},
		);

		it('reads one status given as text, or several separated by commas', () => {
			expect(buildCostListQuery({ paymentStatus: 'unpaid' })).toEqual({
				'q[payment_document_statuses_symbol_in]': ['unpaid'],
			});
			expect(buildCostListQuery({ accountingStatus: 'cost_accounted, to_clarify' })).toEqual({
				'q[cost_accounting_document_statuses_symbol_in]': ['cost_accounted', 'to_clarify'],
			});
		});

		it('refuses a status that is neither text nor a list', () => {
			expect(() => buildCostListQuery({ paymentStatus: 5 })).toThrow(/paymentStatus/);
		});

		it('reads a status in capitals as the form value', () => {
			expect(buildCostListQuery({ paymentStatus: 'UNPAID, Partial_Payment' })).toEqual({
				'q[payment_document_statuses_symbol_in]': ['unpaid', 'partial_payment'],
			});
		});

		it.each([
			['paymentStatus', 'Not unpaid'],
			['paymentStatus', ['unpaid', 'Partially Paid']],
			['accountingStatus', 'unpaid'],
		])('refuses %s %j that is not one of its status values', (name, value) => {
			expect(() => buildCostListQuery({ [name]: value })).toThrow(/unknown status/);
		});

		it('reads a flag given as a boolean', () => {
			expect(buildCostListQuery({ withAttachments: true, withNotes: false })).toEqual({
				'q[with_attachments_eq]': true,
				'q[with_notes_eq]': false,
			});
			expect(buildCostListQuery({ withNotes: ' TRUE ' })).toEqual({ 'q[with_notes_eq]': true });
		});

		it('refuses With Attachments = false as a boolean too', () => {
			expect(() => buildCostListQuery({ withAttachments: false })).toThrow(/With Attachments/);
		});

		it.each([['yes'], [1], ['0']])('refuses the flag %p instead of dropping it', (value) => {
			expect(() => buildCostListQuery({ withNotes: value })).toThrow(/withNotes.*true or false/);
		});
	});

	it('sends the filters with list values in brackets, next to order and paging', async () => {
		const http = jest.fn().mockResolvedValue({ entities: [] });
		const ctx = ctxWith({ returnAll: false, limit: 50, order: 'issue_date desc', filters: { currencies: 'EUR', paymentStatus: ['paid'] } }, http);
		await executeCostOperation.call(ctx, 'list', 0, BASE);
		const req = http.mock.calls[0][1];
		expect(req.arrayFormat).toBe('brackets');
		expect(req.qs).toMatchObject({
			order: 'issue_date desc',
			'q[currency_in]': ['EUR'],
			'q[payment_document_statuses_symbol_in]': ['paid'],
			limit: 50,
			offset: 0,
		});
	});

	it('fails the item on a malformed date', async () => {
		const ctx = ctxWith({ filters: { dueDateTo: 'jutro' } }, jest.fn());
		await expect(executeCostOperation.call(ctx, 'list', 0, BASE)).rejects.toThrow(/dueDateTo/);
	});
});
