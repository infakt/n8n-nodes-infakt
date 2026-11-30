import { buildMultipartFormData, contentDisposition } from '../nodes/InFakt/multipart';

describe('buildMultipartFormData', () => {
	it('encodes a single file part with a fixed boundary', () => {
		const content = Buffer.from('PDFDATA', 'utf8');
		const { body, contentType } = buildMultipartFormData('file', 'scan.pdf', 'application/pdf', content, 'BOUND123');

		expect(contentType).toBe('multipart/form-data; boundary=BOUND123');
		const text = body.toString('utf8');
		expect(text).toContain('--BOUND123\r\n');
		expect(text).toContain('Content-Disposition: form-data; name="file"; filename="scan.pdf"\r\n');
		expect(text).toContain('Content-Type: application/pdf\r\n\r\n');
		expect(text).toContain('PDFDATA');
		expect(text.endsWith('\r\n--BOUND123--\r\n')).toBe(true);
	});

	it('preserves raw binary bytes exactly (no utf8 corruption)', () => {
		const content = Buffer.from([0x00, 0xff, 0x10, 0x80]);
		const { body } = buildMultipartFormData('file', 'b.bin', 'application/octet-stream', content, 'B');
		// The 4 raw bytes must appear contiguously between header and trailing CRLF boundary.
		const tail = Buffer.from('\r\n--B--\r\n', 'utf8');
		const payload = body.subarray(body.length - tail.length - content.length, body.length - tail.length);
		expect(payload.equals(content)).toBe(true);
	});

	it('generates a unique boundary when none is provided', () => {
		const a = buildMultipartFormData('file', 'f', 'text/plain', Buffer.from('x'));
		const b = buildMultipartFormData('file', 'f', 'text/plain', Buffer.from('x'));
		expect(a.contentType).not.toBe(b.contentType);
	});
});

describe('contentDisposition', () => {
	it('keeps an ASCII name as it is', () => {
		expect(contentDisposition('uploads[]', 'scan.pdf')).toBe('form-data; name="uploads[]"; filename="scan.pdf"');
	});

	it('cannot be broken out of by a quote or a newline', () => {
		const header = contentDisposition('uploads[]', 'a".pdf\r\nContent-Type: text/html');
		expect(header).not.toMatch(/[\r\n]/);
		expect(header).toBe('form-data; name="uploads[]"; filename="a%22.pdfContent-Type: text/html"');
	});

	it('adds filename* for a name with Polish letters', () => {
		expect(contentDisposition('uploads[]', 'faktura styczeń.pdf')).toBe(
			`form-data; name="uploads[]"; filename="faktura styczeń.pdf"; filename*=UTF-8''faktura%20stycze%C5%84.pdf`,
		);
	});

	it('keeps the whole part intact around a hostile name and MIME type', () => {
		const { body } = buildMultipartFormData('uploads[]', 'x"\r\n\r\nINJECT', 'application/pdf\r\nX-Evil: 1', Buffer.from('D'), 'B');
		const head = body.toString('utf8').split('\r\n\r\n')[0];
		expect(head.split('\r\n')).toEqual([
			'--B',
			'Content-Disposition: form-data; name="uploads[]"; filename="x%22INJECT"',
			'Content-Type: application/pdfX-Evil: 1',
		]);
	});
});
