import type { IExecuteFunctions } from 'n8n-workflow';
import { asTrimmedString, getStringParam, getNumberParam, getBoolParam } from '../nodes/InFakt/params';

function ctx(params: Record<string, unknown>): IExecuteFunctions {
	return {
		getNodeParameter: jest.fn((name: string, _index: number, fallback?: unknown) => (name in params ? params[name] : fallback)),
	} as unknown as IExecuteFunctions;
}

describe('asTrimmedString', () => {
	it.each([
		['  FV/1  ', 'FV/1'],
		[42, '42'],
		[undefined, ''],
		[null, ''],
		[['a', 'b'], 'a,b'],
	])('turns %p into %p', (raw, expected) => {
		expect(asTrimmedString(raw)).toBe(expected);
	});
});

describe('parameter getters', () => {
	it('reads a string trimmed, and an absent one as empty', () => {
		expect(getStringParam(ctx({ name: '  Jan ' }), 'name', 0)).toBe('Jan');
		expect(getStringParam(ctx({}), 'name', 0)).toBe('');
		expect(getStringParam(ctx({ id: 7 }), 'id', 0)).toBe('7');
	});

	it('reads a number, coerces a numeric string, and falls back to 0 on anything else', () => {
		expect(getNumberParam(ctx({ limit: 25 }), 'limit', 0)).toBe(25);
		expect(getNumberParam(ctx({ limit: '30' }), 'limit', 0)).toBe(30);
		expect(getNumberParam(ctx({ limit: 'abc' }), 'limit', 0)).toBe(0);
		expect(getNumberParam(ctx({}), 'limit', 0, 50)).toBe(50);
	});

	it('reads a switch, with its own fallback when absent', () => {
		expect(getBoolParam(ctx({ returnAll: true }), 'returnAll', 0)).toBe(true);
		expect(getBoolParam(ctx({}), 'returnAll', 0)).toBe(false);
		expect(getBoolParam(ctx({}), 'returnAll', 0, true)).toBe(true);
	});

	it.each([
		['false', false],
		['0', false],
		['no', false],
		['', false],
		[1, false],
		['true', true],
		[' TRUE ', true],
	])('reads the expression value %p as %p, not by truthiness', (value, expected) => {
		expect(getBoolParam(ctx({ allowCorrection: value }), 'allowCorrection', 0)).toBe(expected);
	});
});
