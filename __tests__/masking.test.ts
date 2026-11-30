import { echoValue, maskSensitive, redactPiiValues } from '../nodes/InFakt/masking';

describe('maskSensitive', () => {
	it('masks email, NIP and phone', () => {
		const out = maskSensitive('mail jan@firma.pl NIP 0002220007 tel +48 600 700 800');
		expect(out).not.toContain('jan@firma.pl');
		expect(out).not.toContain('0002220007');
		expect(out).not.toContain('600 700 800');
	});

	it('masks a bank account however it is written', () => {
		const grouped = maskSensitive('konto 61 1090 1014 0000 0712 1981 2874');
		expect(grouped).not.toContain('1090 1014');
		expect(grouped).toContain('*** account ***');

		const bare = maskSensitive('konto 61109010140000071219812874');
		expect(bare).not.toContain('61109010140000071219812874');

		const iban = maskSensitive('konto PL61109010140000071219812874');
		expect(iban).not.toContain('61109010140000071219812874');
	});

	it('masks a PESEL, which the NIP pattern is one digit too short to catch', () => {
		const out = maskSensitive('pesel 44051401359');
		expect(out).not.toContain('44051401359');
	});

	it('leaves ordinary numbers in a message alone', () => {
		expect(maskSensitive('pozycja 3 z 12 na kwotę 4500 gr')).toBe('pozycja 3 z 12 na kwotę 4500 gr');
	});
});

describe('redactPiiValues', () => {
	it('keeps the field name and drops the value', () => {
		const out = redactPiiValues({ client: { first_name: 'Jan', last_name: 'Kowalski', id: 42 } }) as {
			client: Record<string, unknown>;
		};
		expect(Object.keys(out.client)).toEqual(['first_name', 'last_name', 'id']);
		expect(out.client.first_name).toBe('***');
		expect(out.client.last_name).toBe('***');
		expect(out.client.id).toBe(42);
	});

	it('reaches into arrays', () => {
		const out = redactPiiValues({ services: [{ unit: 'szt.', email: 'jan@firma.pl' }] });
		expect(JSON.stringify(out)).not.toContain('jan@firma.pl');
		expect(JSON.stringify(out)).toContain('szt.');
	});

	it('stops instead of following a self-referencing body forever', () => {
		const loop: Record<string, unknown> = { reason: 'closed' };
		loop.self = loop;
		expect(() => JSON.stringify(redactPiiValues(loop))).not.toThrow();
	});
});

describe('infaktRequest', () => {
	it('does not log the API key on error', async () => {
		const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
		const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
		const { infaktRequest } = await import('../nodes/InFakt/http');
		const call = jest.fn().mockRejectedValue({ httpCode: '404', config: { headers: { 'X-inFakt-ApiKey': 'SECRET' } } });
		const ctx = { helpers: { httpRequestWithAuthentication: call } } as unknown as import('n8n-workflow').IExecuteFunctions;
		await expect(infaktRequest(ctx, { method: 'GET', url: 'x', json: true })).rejects.toBeDefined();
		const all = [...errSpy.mock.calls, ...logSpy.mock.calls].flat().join(' ');
		expect(all).not.toContain('SECRET');
		errSpy.mockRestore(); logSpy.mockRestore();
	});
});

describe('maskSensitive - dates', () => {
	it('leaves dates alone, with or without a time', () => {
		expect(maskSensitive('sale_date 2026-11-05 must not be later than 2026-11-04 12:30:00')).toBe(
			'sale_date 2026-11-05 must not be later than 2026-11-04 12:30:00',
		);
	});

	it('still masks a phone number next to a date', () => {
		const out = maskSensitive('2026-11-05 tel 600 700 800');
		expect(out).toBe('2026-11-05 tel *** phone ***');
	});
});

describe('redactPiiValues - bare name', () => {
	it('drops the value of a bare name key', () => {
		expect(redactPiiValues({ name: 'Jan Kowalski', kind: 'private_person' })).toEqual({ name: '***', kind: 'private_person' });
	});
});

describe('maskSensitive - what the first patterns missed', () => {
	it('masks an e-mail with Polish letters before the @', () => {
		expect(maskSensitive('kontakt: zażółć.gęślą@firma.pl')).toBe('kontakt: ***@***');
	});

	it('masks a foreign IBAN with letters in it', () => {
		const out = maskSensitive('konto GB29 NWBK 6016 1331 9268 19 odrzucone');
		expect(out).not.toMatch(/NWBK|6016/);
		expect(out).toContain('*** account ***');
	});

	it.each(['DE123456789', 'ATU12345678', 'FRXX123456789'])('masks the EU VAT ID %s with its letters', (id) => {
		expect(maskSensitive(`VAT ${id} niepoprawny`)).toBe('VAT *** tax id *** niepoprawny');
	});

	it('leaves field names and short codes alone', () => {
		expect(maskSensitive('sale_date: PLN EUR KSeF FV/1/11/2026 tax_symbol 23')).toBe(
			'sale_date: PLN EUR KSeF FV/1/11/2026 tax_symbol 23',
		);
	});
});

describe('redactPiiValues - fields the node itself sends', () => {
	it.each([
		'client_tax_code', 'seller_tax_code', 'seller_name', 'seller_signature', 'recipient_signature',
		'swift', 'notes', 'note', 'file_name', 'filename', 'description', 'service_name', 'web_site',
	])('drops the value of %s', (key) => {
		expect(redactPiiValues({ [key]: 'Jan Kowalski, ul. Długa 1' })).toEqual({ [key]: '***' });
	});

	it('keeps an API description of what went wrong', () => {
		expect(redactPiiValues({ processing_description: 'Zlecenie przyjęte' })).toEqual({
			processing_description: 'Zlecenie przyjęte',
		});
	});
});

describe('echoValue', () => {
	it('quotes a short value as it is', () => {
		expect(echoValue('abc')).toBe('"abc"');
		expect(echoValue(12.5)).toBe('"12.5"');
	});

	it('cuts a long value short', () => {
		expect(echoValue('Jan Kowalski, ul. Długa 15/3, 31-147 Kraków')).toBe('"Jan Kowalski, ul. Dł..."');
	});

	it('masks before cutting', () => {
		expect(echoValue('jan.kowalski@firma.pl')).toBe('"***@***"');
	});
});
