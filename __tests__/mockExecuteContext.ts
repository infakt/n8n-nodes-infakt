import type { IExecuteFunctions, INode } from 'n8n-workflow';

/**
 * Minimal IExecuteFunctions mock for driving executors with a custom HTTP mock.
 *
 * `httpMock` lets a test supply sequential responses (e.g. `mockResolvedValueOnce`
 * per page) so the real `infaktRequestAllPages` pagination loop is exercised end to
 * end. Shared across the *Execute test suites to avoid triplicating the boilerplate.
 *
 * Note: only wires `httpRequestWithAuthentication` — it does NOT provide
 * `prepareBinaryData`, so it is for Find/multi-page tests, not binary (PDF) ops.
 */
export function mockExecuteCtx(
	node: INode,
	params: Record<string, unknown>,
	httpMock: jest.Mock,
): IExecuteFunctions {
	return {
		getNodeParameter: jest.fn((name: string, _index: number, fallback?: unknown) => {
			return name in params ? params[name] : fallback ?? '';
		}),
		getNode: jest.fn(() => node),
		helpers: { httpRequestWithAuthentication: httpMock },
	} as unknown as IExecuteFunctions;
}
