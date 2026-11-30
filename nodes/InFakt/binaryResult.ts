import type { INodeExecutionData } from 'n8n-workflow';

// Executors return either API JSON or a ready item with a file. The dispatcher used to tell
// them apart by a `binary` key, which an API response may carry as well - its json would then
// be lost. Items with a file are now marked where they are built.
const BINARY_RESULTS = new WeakSet<object>();

/** Marks an item that carries a file, so the dispatcher passes it on as it is. */
export function binaryResult(item: INodeExecutionData): INodeExecutionData {
	BINARY_RESULTS.add(item);
	return item;
}

export function isBinaryResult(value: unknown): value is INodeExecutionData {
	return typeof value === 'object' && value !== null && BINARY_RESULTS.has(value);
}
