import type { IExecuteFunctions, INode } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { executeInvoiceTypeOperation } from '../nodes/InFakt/InvoiceExecute';

const MOCK_NODE: INode = {
	id: 'test-node',
	name: 'Test Node',
	type: '@infakt/n8n-nodes-infakt.inFakt',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

function ctxWith(paramMap: Record<string, unknown>, httpMock: jest.Mock): IExecuteFunctions {
	return {
		getNode: () => MOCK_NODE,
		getNodeParameter: (name: string, _i: number, def?: unknown) =>
			name in paramMap ? paramMap[name] : def,
		helpers: {
			httpRequestWithAuthentication: httpMock,
			prepareBinaryData: jest.fn(async (buffer: Buffer, fileName: string, mimeType: string) => ({
				data: buffer.toString('base64'),
				mimeType,
				fileName,
			})),
		},
	} as unknown as IExecuteFunctions;
}

const VALID_CREATE_PARAMS = {
	margin_kind: 'second_hand_goods',
	payment_method: 'transfer',
	currency: 'PLN',
	client_id: 42,
	services: { item: [{ name: 'Używany rower', quantity: 1, gross_with_margin_amount_price: 50000, margin_amount_price: 2300 }] },
	servicesJson: '',
	waitForCompletion: false,
};

// ---------------------------------------------------------------------------
// Margin-specific validations (TDD RED: fail before margin block is added)
// ---------------------------------------------------------------------------

describe('margin invoice validations via executeInvoiceTypeOperation', () => {
	it('margin create rejects invalid margin_kind', async () => {
		const http = jest.fn();
		const ctx = ctxWith({
			margin_kind: 'bogus',
			client_id: 1,
			services: { item: [{ name: 'A', gross_with_margin_amount_price: 100, margin_amount_price: 20 }] },
			servicesJson: '',
		}, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'margin', 'create', 0, 'https://api.infakt.pl/api/v3'),
		).rejects.toThrow(/margin_kind/i);
	});

	it('margin create rejects when margin_kind missing (caught by requiredOnCreate)', async () => {
		const http = jest.fn();
		const ctx = ctxWith({
			margin_kind: '',
			client_id: 1,
			services: { item: [{ name: 'A', gross_with_margin_amount_price: 100, margin_amount_price: 20 }] },
			servicesJson: '',
		}, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'margin', 'create', 0, 'https://api.infakt.pl/api/v3'),
		).rejects.toThrow(NodeOperationError);
	});

	it('margin create posts kind=margin to /async/margin_invoices.json', async () => {
		const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: 'ref-1' });
		const ctx = ctxWith(VALID_CREATE_PARAMS, http);
		const result = await executeInvoiceTypeOperation.call(ctx, 'margin', 'create', 0, 'https://api.infakt.pl/api/v3');
		expect(result).toEqual(expect.objectContaining({ invoice_task_reference_number: 'ref-1' }));
		const opts = http.mock.calls[0][1] as { url: string; method: string; body: Record<string, unknown> };
		expect(opts.url).toBe('https://api.infakt.pl/api/v3/async/margin_invoices.json');
		expect(opts.method).toBe('POST');
		expect(opts.body).toEqual(
			expect.objectContaining({
				margin_invoice: expect.objectContaining({
					kind: 'margin',
					margin_kind: 'second_hand_goods',
					client_id: 42,
					services: [{ name: 'Używany rower', quantity: 1, gross_with_margin_amount_price: 50000, margin_amount_price: 2300 }],
				}),
			}),
		);
	});

	it('margin create allows all valid margin_kind values', async () => {
		const validKinds = ['second_hand_goods', 'travel_agencies', 'works_of_art', 'collectables_and_antiques'];
		for (const kind of validKinds) {
			const http = jest.fn().mockResolvedValue({ invoice_task_reference_number: `ref-${kind}` });
			const ctx = ctxWith({ ...VALID_CREATE_PARAMS, margin_kind: kind }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'margin', 'create', 0, 'https://api.infakt.pl/api/v3'),
			).resolves.toBeDefined();
		}
	});

	it('margin create rejects invalid currency code', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, currency: 'pl' }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'margin', 'create', 0, 'https://api.infakt.pl/api/v3'),
		).rejects.toThrow('Currency code');
	});

	it('margin create throws when services empty', async () => {
		const http = jest.fn();
		const ctx = ctxWith({ ...VALID_CREATE_PARAMS, services: { item: [] } }, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'margin', 'create', 0, 'https://api.infakt.pl/api/v3'),
		).rejects.toThrow('At least one service');
	});

	it('margin create throws when no client_id and no denormalized client', async () => {
		const http = jest.fn();
		const ctx = ctxWith({
			...VALID_CREATE_PARAMS,
			client_id: 0,
			services: { item: [{ name: 'X', gross_with_margin_amount_price: 100, margin_amount_price: 20 }] },
		}, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'margin', 'create', 0, 'https://api.infakt.pl/api/v3'),
		).rejects.toThrow('Client ID or denormalized');
	});
});

// ---------------------------------------------------------------------------
// CRUD through the shared router
// ---------------------------------------------------------------------------

describe('margin invoice CRUD via executeInvoiceTypeOperation', () => {
	it('throws for unsupported operation', async () => {
		const http = jest.fn();
		const ctx = ctxWith({}, http);
		await expect(
			executeInvoiceTypeOperation.call(ctx, 'margin', 'bogus', 0, 'https://api.infakt.pl'),
		).rejects.toThrow(NodeOperationError);
	});

	describe('getAsyncStatus', () => {
		it('calls GET /async/margin_invoices/status/{ref}.json', async () => {
			const http = jest.fn().mockResolvedValue({ processing_code: 200 });
			const ctx = ctxWith({ asyncReference: 'r1' }, http);
			await executeInvoiceTypeOperation.call(ctx, 'margin', 'getAsyncStatus', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1] as { url: string };
			expect(opts.url).toBe('https://api.infakt.pl/async/margin_invoices/status/r1.json');
		});

		it('throws when reference empty', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ asyncReference: '' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'margin', 'getAsyncStatus', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Async Reference is required');
		});
	});

	describe('get', () => {
		it('calls GET /margin_invoices/{uuid}.json', async () => {
			const http = jest.fn().mockResolvedValue({ uuid: 'u1' });
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			await executeInvoiceTypeOperation.call(ctx, 'margin', 'get', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1] as { url: string };
			expect(opts.url).toBe('https://api.infakt.pl/margin_invoices/u1.json');
		});

		it('throws when UUID empty', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ invoiceUuid: '' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'margin', 'get', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Margin Invoice UUID is required');
		});
	});

	describe('find', () => {
		it('queries /margin_invoices.json', async () => {
			const http = jest.fn().mockResolvedValue({ entities: [] });
			const ctx = ctxWith({ searchBy: 'all', limit: 50, offset: 0, returnAll: false }, http);
			await executeInvoiceTypeOperation.call(ctx, 'margin', 'find', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1] as { url: string };
			expect(opts.url).toBe('https://api.infakt.pl/margin_invoices.json');
		});

		// inFakt ignores q[margin_kind_eq], so the node does not offer it, and refuses it when
		// an old workflow still asks - the whole list would come back as if it matched.
		it('refuses a margin kind search', async () => {
			const http = jest.fn().mockResolvedValue({ entities: [] });
			const ctx = ctxWith({
				searchBy: 'margin_kind', query: 'travel_agencies', limit: 50, offset: 0, returnAll: false,
			}, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'margin', 'find', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(/cannot be searched by "margin_kind"/);
			expect(http).not.toHaveBeenCalled();
		});
	});

	describe('update', () => {
		it('calls PUT /margin_invoices/{uuid}.json and adds was_updated', async () => {
			const http = jest.fn().mockResolvedValue({ uuid: 'u1' });
			const ctx = ctxWith({ invoiceUuid: 'u1', notes: 'n' }, http);
			const result = await executeInvoiceTypeOperation.call(ctx, 'margin', 'update', 0, 'https://api.infakt.pl');
			expect(result).toEqual(expect.objectContaining({ was_updated: true }));
			const opts = http.mock.calls.find((c) => c[1].method === 'PUT')![1] as { url: string; method: string };
			expect(opts.url).toBe('https://api.infakt.pl/margin_invoices/u1.json');
			expect(opts.method).toBe('PUT');
		});

		it('throws when UUID empty', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ invoiceUuid: '' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'margin', 'update', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('Margin Invoice UUID is required');
		});
	});

	describe('delete', () => {
		it('calls DELETE /margin_invoices/{uuid}.json and returns marginInvoiceUuid', async () => {
			const http = jest.fn().mockResolvedValue({});
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			const result = await executeInvoiceTypeOperation.call(ctx, 'margin', 'delete', 0, 'https://api.infakt.pl');
			expect(result).toEqual({ deleted: true, marginInvoiceUuid: 'u1' });
		});
	});

	describe('getPdf', () => {
		it('requests PDF with arraybuffer encoding and returns binary data', async () => {
			const http = jest.fn().mockResolvedValue(Buffer.from('%PDF-1.4', 'binary'));
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			const result = await executeInvoiceTypeOperation.call(ctx, 'margin', 'getPdf', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1] as { url: string; encoding: string };
			expect(opts.url).toBe('https://api.infakt.pl/margin_invoices/u1/pdf.json');
			expect(opts.encoding).toBe('arraybuffer');
			expect(result).toEqual(
				expect.objectContaining({
					json: expect.objectContaining({ invoiceUuid: 'u1', filename: 'margin-invoice-u1.pdf' }),
					binary: expect.objectContaining({ data: expect.anything() }),
				}),
			);
		});
	});

	describe('sendEmail', () => {
		it('calls POST /margin_invoices/{uuid}/deliver_via_email.json', async () => {
			const http = jest.fn().mockResolvedValue({});
			const ctx = ctxWith({ invoiceUuid: 'u1', recipient: 'a@b.pl', sendCopy: true }, http);
			await executeInvoiceTypeOperation.call(ctx, 'margin', 'sendEmail', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1] as { url: string; method: string; body: Record<string, unknown> };
			expect(opts.url).toBe('https://api.infakt.pl/margin_invoices/u1/deliver_via_email.json');
			expect(opts.method).toBe('POST');
			expect(opts.body).toEqual(
				expect.objectContaining({ recipient: 'a@b.pl', send_copy: true }),
			);
		});

		// Margin answers { uuid, number, status } where the other types answer with nothing.
		it('reports the same { sent, marginInvoiceUuid } as the other types', async () => {
			const http = jest.fn().mockResolvedValue({ uuid: 'u1', number: '1/MAR/11/2026', status: 'success' });
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			const result = await executeInvoiceTypeOperation.call(ctx, 'margin', 'sendEmail', 0, 'https://api.infakt.pl');
			expect(result).toEqual(expect.objectContaining({ sent: true, marginInvoiceUuid: 'u1', number: '1/MAR/11/2026' }));
		});

		it('fails when inFakt reports the e-mail was not sent', async () => {
			const http = jest.fn().mockResolvedValue({ uuid: 'u1', number: '1/MAR/11/2026', status: 'failure' });
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'margin', 'sendEmail', 0, 'https://api.infakt.pl'),
			).rejects.toThrow('inFakt did not send 1/MAR/11/2026 by e-mail (status: failure).');
		});
	});

	describe('markPaid', () => {
		// /async/margin_invoices/{uuid}/paid.json is a 404; the plain route marks the invoice at once
		// and answers { uuid, number, status: 'success' } (production test account, 2026-11-02).
		it('calls the synchronous POST /margin_invoices/{uuid}/paid.json', async () => {
			const http = jest.fn().mockResolvedValue({ uuid: 'u1', number: '1/MAR/11/2026', status: 'success' });
			const ctx = ctxWith({ invoiceUuid: 'u1', paidDate: '2026-05-19' }, http);
			const result = await executeInvoiceTypeOperation.call(ctx, 'margin', 'markPaid', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1] as { url: string; body: Record<string, unknown> };
			expect(opts.url).toBe('https://api.infakt.pl/margin_invoices/u1/paid.json');
			expect(opts.body).toEqual(expect.objectContaining({ paid_date: '2026-05-19' }));
			expect(result).toEqual({ uuid: 'u1', number: '1/MAR/11/2026', status: 'success' });
		});

		it('rejects a line priced like a VAT invoice before calling the API', async () => {
			const http = jest.fn();
			const ctx = ctxWith({ ...VALID_CREATE_PARAMS, services: { item: [{ name: 'A', unit_net_price: 100, tax_symbol: '23' }] } }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'margin', 'create', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(/gross_with_margin_amount_price/);
			expect(http).not.toHaveBeenCalled();
		});
	});

	describe('markAccounted', () => {
		it('calls PUT /margin_invoices/{uuid}/mark_as_accounted.json', async () => {
			const http = jest.fn().mockResolvedValue({});
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			await executeInvoiceTypeOperation.call(ctx, 'margin', 'markAccounted', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1] as { url: string; method: string };
			expect(opts.url).toBe('https://api.infakt.pl/margin_invoices/u1/mark_as_accounted.json');
			expect(opts.method).toBe('PUT');
		});

		// inFakt refuses with HTTP 200 (production test account, 2026-11-02).
		it('fails when inFakt answers success: false', async () => {
			const http = jest.fn().mockResolvedValue({ success: false, entities: [{ uuid: 'u1', number: '1/MAR/11/2026', status: 'failure' }] });
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'margin', 'markAccounted', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(/did not mark 1\/MAR\/11\/2026 as accounted \(status: failure\)\. inFakt refuses this for a paid invoice or one already accounted/);
		});

		it('sends allow_correction when the user allows a change in a closed period', async () => {
			const http = jest.fn().mockResolvedValue({ uuid: 'u1', number: '1/MAR/11/2026', status: 'success' });
			const ctx = ctxWith({ invoiceUuid: 'u1', allowCorrection: true }, http);
			await executeInvoiceTypeOperation.call(ctx, 'margin', 'markAccounted', 0, 'https://api.infakt.pl');
			expect(http.mock.calls[0][1].qs).toEqual({ allow_correction: true });
		});

		it('leaves allow_correction out by default', async () => {
			const http = jest.fn().mockResolvedValue({});
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			await executeInvoiceTypeOperation.call(ctx, 'margin', 'markAccounted', 0, 'https://api.infakt.pl');
			expect(http.mock.calls[0][1].qs).toBeUndefined();
		});

		// The documented answer is flat - { uuid, number, status }.
		it('fails when inFakt answers a flat status failure', async () => {
			const http = jest.fn().mockResolvedValue({ uuid: 'u1', number: '1/MAR/11/2026', status: 'failure' });
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'margin', 'markAccounted', 0, 'https://api.infakt.pl'),
			).rejects.toThrow(/did not mark 1\/MAR\/11\/2026 as accounted \(status: failure\)/);
		});

		it('returns the response when inFakt accepts', async () => {
			const body = { success: true, entities: [{ uuid: 'u1', number: '1/MAR/11/2026', status: 'success' }] };
			const http = jest.fn().mockResolvedValue(body);
			const ctx = ctxWith({ invoiceUuid: 'u1' }, http);
			await expect(
				executeInvoiceTypeOperation.call(ctx, 'margin', 'markAccounted', 0, 'https://api.infakt.pl'),
			).resolves.toEqual(body);
		});
	});


	describe('KSeF', () => {
		it('sendToKsef hits /margin_invoices/{uuid}/send_to_ksef.json', async () => {
			const http = jest.fn().mockResolvedValue({ status: 'sent' });
			const ctx = ctxWith({ invoiceUuid: 'uuid-1' }, http);
			await executeInvoiceTypeOperation.call(ctx, 'margin', 'sendToKsef', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1] as { url: string; method: string };
			expect(opts.url).toBe('https://api.infakt.pl/margin_invoices/uuid-1/send_to_ksef.json');
			expect(opts.method).toBe('POST');
		});

		it('downloadKsefXml hits /margin_invoices/{uuid}/download_xml.json', async () => {
			const http = jest.fn().mockResolvedValue(Buffer.from('<?xml?>'));
			const ctx = ctxWith({ invoiceUuid: 'uuid-1' }, http);
			await executeInvoiceTypeOperation.call(ctx, 'margin', 'downloadKsefXml', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1] as { url: string; method: string };
			expect(opts.url).toBe('https://api.infakt.pl/margin_invoices/uuid-1/download_xml.json');
			expect(opts.method).toBe('GET');
		});

		it('sendToKsef includes inform_via_email when toggle enabled', async () => {
			const http = jest.fn().mockResolvedValue({ status: 'sent' });
			const ctx = ctxWith({
				invoiceUuid: 'uuid-2',
				informViaEmail: true,
				ksefRecipient: 'client@example.com',
				ksefSendCopy: true,
			}, http);
			await executeInvoiceTypeOperation.call(ctx, 'margin', 'sendToKsef', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1] as { body: Record<string, unknown> };
			expect(opts.body).toEqual({
				inform_via_email: expect.objectContaining({ recipient: 'client@example.com', send_copy: true }),
			});
		});
	});
	describe('getNextNumber', () => {
		it('calls GET /invoices/next_number.json with kind=margin', async () => {
			const http = jest.fn().mockResolvedValue({ number: '1/MAR/2026' });
			const ctx = ctxWith({ nextNumberDate: '2026-05-19' }, http);
			await executeInvoiceTypeOperation.call(ctx, 'margin', 'getNextNumber', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1] as { url: string; qs: Record<string, unknown> };
			expect(opts.url).toBe('https://api.infakt.pl/invoices/next_number.json');
			expect(opts.qs).toEqual(expect.objectContaining({ kind: 'margin', date: '2026-05-19' }));
		});

		it('omits date when not provided', async () => {
			const http = jest.fn().mockResolvedValue({ number: '1/MAR/2026' });
			const ctx = ctxWith({}, http);
			await executeInvoiceTypeOperation.call(ctx, 'margin', 'getNextNumber', 0, 'https://api.infakt.pl');
			const opts = http.mock.calls[0][1] as { qs: Record<string, unknown> };
			expect(opts.qs).toEqual({ kind: 'margin' });
		});
	});
});
