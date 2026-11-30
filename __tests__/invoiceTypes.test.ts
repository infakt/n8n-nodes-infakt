import type { INode } from 'n8n-workflow';
import { INVOICE_TYPE_CONFIG, getInvoiceTypeConfig } from '../nodes/InFakt/invoiceTypes';

describe('INVOICE_TYPE_CONFIG', () => {
	it('maps the VAT type to its endpoint and envelope', () => {
		expect(INVOICE_TYPE_CONFIG.vat).toMatchObject({
			endpoint: 'invoices',
			envelope: 'invoice',
			userKind: true,
			requiresServices: true,
		});
	});

	// Through /invoices inFakt drops the advance amount on create and resets it on update
	// (production, 2026-11-02). The actions that exist only there stay there.
	it('gives the advance invoice a collection of its own and requires its amount', () => {
		expect(INVOICE_TYPE_CONFIG.advance).toMatchObject({
			endpoint: 'advance_invoices',
			envelope: 'advance_invoice',
			actionEndpoint: 'invoices',
			requiresServices: true,
			syncMarkPaid: true,
		});
		expect(INVOICE_TYPE_CONFIG.advance.forcedKind).toBeUndefined();
		expect(INVOICE_TYPE_CONFIG.advance.findFilter).toBeUndefined();
		expect(INVOICE_TYPE_CONFIG.advance.requiredOnCreate).toContain('advance_price');
	});

	it('narrows the VAT type Find to VAT invoices', () => {
		// Every type under /invoices filters its own Find. Leaving the base invoice unfiltered
		// made "All" answer with advances and corrections mixed in - documents that have their
		// own type in the node, and their own rules about what may be done to them.
		expect(INVOICE_TYPE_CONFIG.vat.findFilter).toEqual({ 'q[kind_eq]': 'vat' });
	});

	// Through /invoices with kind vat_correction inFakt issues a plain VAT invoice, not a correction.
	it('gives the corrective type a collection of its own', () => {
		expect(INVOICE_TYPE_CONFIG.corrective).toMatchObject({
			endpoint: 'corrective_invoices',
			envelope: 'corrective_invoice',
			syncMarkPaid: true,
		});
		expect(INVOICE_TYPE_CONFIG.corrective.forcedKind).toBeUndefined();
		expect(INVOICE_TYPE_CONFIG.corrective.findFilter).toBeUndefined();
		expect(INVOICE_TYPE_CONFIG.corrective.requiredOnCreate)
			.toEqual(expect.arrayContaining(['parent_id', 'correction_reason']));
		expect(INVOICE_TYPE_CONFIG.corrective.serviceFields).toEqual(expect.arrayContaining(['group', 'correction']));
		expect(INVOICE_TYPE_CONFIG.corrective.operations).not.toContain('markAccounted');
		expect(INVOICE_TYPE_CONFIG.corrective.operations).not.toContain('getPaidStatus');
	});

	// Through /async/invoices.json inFakt refuses every final invoice on previous_advance_id.
	it('gives the final invoice a collection of its own and demands the advance it settles', () => {
		expect(INVOICE_TYPE_CONFIG.final).toMatchObject({
			endpoint: 'final_invoices',
			envelope: 'final_invoice',
			actionEndpoint: 'invoices',
			syncMarkPaid: true,
		});
		expect(INVOICE_TYPE_CONFIG.final.forcedKind).toBeUndefined();
		expect(INVOICE_TYPE_CONFIG.final.requiredOnCreate).toContain('previous_advance_id');
		expect(INVOICE_TYPE_CONFIG.final.operations).not.toContain('getPaidStatus');
		// Finding every final invoice raised against one advance is the question worth asking
		// here, and it is the one thing a kind filter alone cannot answer.
		expect(INVOICE_TYPE_CONFIG.final.searchByRansack.previous_advance_id)
			.toBe('q[previous_advance_id_eq]');
	});

	it('gives the margin invoice a collection of its own', () => {
		expect(INVOICE_TYPE_CONFIG.margin).toMatchObject({
			endpoint: 'margin_invoices',
			// With { invoice } inFakt drops the client and refuses the document (production, 2026-11-02).
			envelope: 'margin_invoice',
			forcedKind: 'margin',
		});
		expect(INVOICE_TYPE_CONFIG.margin.requiredOnCreate).toContain('margin_kind');
		// Nothing else lives under /margin_invoices, so unlike the types sharing /invoices this
		// one needs no filter to keep Find honest.
		expect(INVOICE_TYPE_CONFIG.margin.findFilter).toBeUndefined();
	});

	it('maps the OSS type onto its own collection and envelope', () => {
		expect(INVOICE_TYPE_CONFIG.oss).toMatchObject({
			endpoint: 'oss_invoices',
			envelope: 'oss_invoice',
			requiresServices: true,
		});
		// inFakt answers 404 on these three for OSS documents; the way to change one is to
		// delete it and issue a new one.
		for (const op of ['update', 'markPaid', 'markAccounted']) {
			expect(INVOICE_TYPE_CONFIG.oss.operations).not.toContain(op);
		}
		// An OSS document is dated by issue_date, and has no buyer tax code to search on.
		expect(INVOICE_TYPE_CONFIG.oss.searchByRansack.issue_date_from).toBe('q[issue_date_gteq]');
		expect(INVOICE_TYPE_CONFIG.oss.searchByRansack.client_tax_code).toBeUndefined();
	});

	it('keeps the fiscal report to the operations a cash-register summary can have', () => {
		expect(INVOICE_TYPE_CONFIG.fiscal).toMatchObject({
			endpoint: 'fiscal_reports',
			envelope: 'fiscal_report',
			requiresServices: true,
		});
		// No recipient to e-mail it to, no payment to record - the sale was settled at the till.
		for (const op of ['getPdf', 'sendEmail', 'markPaid', 'markUnpaid', 'sendReminder']) {
			expect(INVOICE_TYPE_CONFIG.fiscal.operations).not.toContain(op);
		}
		// What inFakt documents for the report itself: change it, account it, number it.
		for (const op of ['update', 'markAccounted', 'getNextNumber']) {
			expect(INVOICE_TYPE_CONFIG.fiscal.operations).toContain(op);
		}
	});

	it('declares daily takings with no operations until the API is documented', () => {
		expect(INVOICE_TYPE_CONFIG.dailyTakings).toMatchObject({
			endpoint: 'daily_revenues',
			operations: [],
		});
	});

	it('offers KSeF on the five types KSeF accepts, and on no other', () => {
		for (const type of ['vat', 'corrective', 'advance', 'final', 'margin'] as const) {
			expect(INVOICE_TYPE_CONFIG[type].operations).toContain('sendToKsef');
			expect(INVOICE_TYPE_CONFIG[type].operations).toContain('downloadKsefXml');
		}
		for (const type of ['oss', 'fiscal', 'dailyTakings'] as const) {
			expect(INVOICE_TYPE_CONFIG[type].operations).not.toContain('sendToKsef');
			expect(INVOICE_TYPE_CONFIG[type].operations).not.toContain('downloadKsefXml');
		}
	});

	it('offers the sharing features on the VAT invoice only', () => {
		// inFakt exposes share links, quick payments and attachments under /invoices for the
		// base invoice; listing them elsewhere would put dead options in the UI.
		for (const op of ['createShareLink', 'createQuickPayment', 'listAttachments']) {
			expect(INVOICE_TYPE_CONFIG.vat.operations).toContain(op);
			for (const type of ['corrective', 'advance', 'final', 'margin', 'oss', 'fiscal'] as const) {
				expect(INVOICE_TYPE_CONFIG[type].operations).not.toContain(op);
			}
		}
	});

	it('asks for the next number on the route that numbers the series', () => {
		// Two shapes. The shared /invoices route is asked by kind: vat and proforma share one
		// series so the user picks, and margin names its own kind. Corrective, advance and final
		// are numbered on collections of their own, which take no kind - the route says it.
		expect(INVOICE_TYPE_CONFIG.vat.nextNumberEndpoint).toBeUndefined();
		expect(INVOICE_TYPE_CONFIG.margin.nextNumberKind).toBe('margin');
		expect(INVOICE_TYPE_CONFIG.margin.nextNumberEndpoint).toBeUndefined();
		expect(INVOICE_TYPE_CONFIG.corrective.nextNumberEndpoint).toBe('corrective_invoices');
		expect(INVOICE_TYPE_CONFIG.advance.nextNumberEndpoint).toBe('advance_invoices');
		expect(INVOICE_TYPE_CONFIG.final.nextNumberEndpoint).toBe('final_invoices');
		expect(INVOICE_TYPE_CONFIG.oss.nextNumberEndpoint).toBe('oss_invoices');
		expect(INVOICE_TYPE_CONFIG.fiscal.nextNumberEndpoint).toBe('fiscal_reports');

		for (const type of ['vat', 'margin', 'corrective', 'advance', 'final', 'oss', 'fiscal'] as const) {
			expect(INVOICE_TYPE_CONFIG[type].operations).toContain('getNextNumber');
		}
	});

	it('every config has a uuidParam and a delete key, and every usable one can create', () => {
		for (const c of Object.values(INVOICE_TYPE_CONFIG)) {
			expect(typeof c.uuidParam).toBe('string');
			expect(c.deleteKey.length).toBeGreaterThan(0);
			// A type still waiting on its API contract declares no operations at all.
			if (c.operations.length > 0) {
				expect(c.operations).toContain('create');
			}
		}
	});

	it('gives every config a unique delete key', () => {
		// The delete key names the parameter the UI writes the UUID into; two types sharing one
		// would make a delete on the wrong document possible from a switched type.
		const keys = Object.values(INVOICE_TYPE_CONFIG).map((c) => c.deleteKey);
		expect(new Set(keys).size).toBe(keys.length);
	});

	it('uses the invoices OAuth scope hint', () => {
		// scope hints surface in 403 error messages — they must name the real endpoint
		expect(INVOICE_TYPE_CONFIG.vat.scopes).toBe('api:invoices:read, api:invoices:write');
		// ...which is why the types on their own collections name theirs instead.
		expect(INVOICE_TYPE_CONFIG.oss.scopes).toBe('api:invoices:read, api:invoices:write');
		expect(INVOICE_TYPE_CONFIG.fiscal.scopes)
			.toBe('api:invoices:read, api:invoices:write');
	});

	it('getInvoiceTypeConfig throws on unknown type', () => {
		expect(() => getInvoiceTypeConfig('nope', { name: 'inFakt' } as INode, 0)).toThrow(/unknown invoice type/i);
	});

	// A plain Error said nothing about which item carried the type.
	it('names the item whose invoice type is unknown', () => {
		let error: unknown;
		try {
			getInvoiceTypeConfig('nope', { name: 'inFakt' } as INode, 4);
		} catch (e) {
			error = e;
		}
		expect(error).toMatchObject({ context: { itemIndex: 4 } });
	});
});
