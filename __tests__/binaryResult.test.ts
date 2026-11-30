import { binaryResult, isBinaryResult } from '../nodes/InFakt/binaryResult';

// An API response with a binary field was taken for an item carrying a file.
describe('binaryResult', () => {
	it('recognises only items marked where they were built', () => {
		const item = binaryResult({ json: { filename: 'a.pdf' }, binary: {} });
		expect(isBinaryResult(item)).toBe(true);
		expect(isBinaryResult({ id: 1, binary: 'from the API' })).toBe(false);
		expect(isBinaryResult(null)).toBe(false);
		expect(isBinaryResult([item])).toBe(false);
	});
});
