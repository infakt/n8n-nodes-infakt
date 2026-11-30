function randomBoundary(): string {
	return `----infaktFormBoundary${Math.random().toString(16).slice(2)}${Date.now().toString(16)}`;
}

/**
 * Encode a single file as a multipart/form-data body. Returns the raw body Buffer
 * (binary-safe) and the matching Content-Type header value (with boundary).
 * Kept as a pure function so it is fully unit-testable and avoids the global
 * `FormData` type, which is not declared under the project's @types/node + lib config.
 */
// Characters that end a header line or the quoted value. A file name taken from an expression
// can carry a newline, and one with a quote broke the part: inFakt refused the file, or a crafted
// name added part headers of its own.
// eslint-disable-next-line no-control-regex
const HEADER_BREAKERS = /[\u0000-\u001f\u007f]/g;

/** Header value for a quoted name: control characters dropped, quote and backslash escaped. */
function quoteHeaderValue(value: string): string {
	return value.replace(HEADER_BREAKERS, '').replace(/\\/g, '%5C').replace(/"/g, '%22');
}

/**
 * Content-Disposition for one file. An ASCII name goes as it is; a name with Polish letters also
 * gets filename* (RFC 6266 / 5987), so a server that reads only one of the two still sees it.
 */
export function contentDisposition(fieldName: string, filename: string): string {
	const name = quoteHeaderValue(filename);
	let header = `form-data; name="${quoteHeaderValue(fieldName)}"; filename="${name}"`;
	// eslint-disable-next-line no-control-regex
	if (/[^\u0000-\u007f]/.test(name)) {
		const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
		header += `; filename*=UTF-8''${encoded}`;
	}
	return header;
}

export function buildMultipartFormData(
	fieldName: string,
	filename: string,
	mimeType: string,
	content: Buffer,
	boundary: string = randomBoundary(),
): { body: Buffer; contentType: string } {
	const head = Buffer.from(
		`--${boundary}\r\n` +
			`Content-Disposition: ${contentDisposition(fieldName, filename)}\r\n` +
			`Content-Type: ${mimeType.replace(HEADER_BREAKERS, '') || 'application/octet-stream'}\r\n\r\n`,
		'utf8',
	);
	const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
	return {
		body: Buffer.concat([head, content, tail]),
		contentType: `multipart/form-data; boundary=${boundary}`,
	};
}
