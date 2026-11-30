import type {
	IDataObject,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IPollFunctions,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';
import { infaktRequest } from './http';
import { resolveBaseUrl } from './mappers';
import { handleApiError } from './errors';

// The largest page /invoices.json serves.
const PAGE_SIZE = 100;

// How many pages one poll reads. A trigger reactivated after months would otherwise load the
// whole backlog in one go; past this, the oldest invoices are emitted and the rest follow on the
// next polls - the cursor stops at the last invoice emitted, so nothing is skipped.
export const MAX_POLL_PAGES = 20;

const id = (e: IDataObject) => Number(e.id) || 0;

// No usableAsTool: n8n turns every node that sets it into an AI agent tool, triggers included,
// so a trigger would be offered to an agent as "inFakt Trigger Tool".
export class InFaktPollingTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'inFakt Polling Trigger',
		name: 'inFaktPollingTrigger',
		icon: { light: 'file:../../icons/infakt.svg', dark: 'file:../../icons/infakt.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '=New invoice',
		description: 'Polls inFakt on a schedule and starts the workflow for newly created invoices',
		defaults: { name: 'inFakt Polling Trigger' },
		polling: true,
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'inFaktApi', required: true }],
		properties: [
			{
				displayName: 'Trigger On',
				name: 'triggerOn',
				type: 'options',
				noDataExpression: true,
				options: [{ name: 'New Invoice Created', value: 'invoiceCreated' }],
				default: 'invoiceCreated',
				description:
					'Polling detects newly created records (inFakt exposes no updated_at). For paid, deleted or KSeF events use the inFakt Trigger webhook.',
			},
		],
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const credentials = await this.getCredentials('inFaktApi');
		const baseUrl = resolveBaseUrl(credentials.environment as string);
		// The list defaults to invoice_date DESC, which says nothing about what was created since the
		// last poll - an invoice can be issued with a past date. Ids only grow.
		const fetchPage = async (qs: IDataObject): Promise<{ entities: IDataObject[]; total: number }> => {
			try {
				const response = (await infaktRequest(this, {
					method: 'GET',
					url: `${baseUrl}/invoices.json`,
					qs: { ...qs, limit: PAGE_SIZE },
					json: true,
				})) as { entities?: IDataObject[]; metainfo?: { total_count?: unknown } };
				return { entities: response.entities ?? [], total: Number(response.metainfo?.total_count) };
			} catch (error) {
				handleApiError(error, this.getNode(), { entityLabel: 'Invoice', scopes: 'api:invoices:read' });
			}
		};

		const staticData = this.getWorkflowStaticData('node');
		const manual = this.getMode() === 'manual';

		if (manual || staticData.lastId === undefined) {
			const newest = (await fetchPage({ order: 'id desc', offset: 0 })).entities;
			// Manual run (editor test): show the newest invoice as a sample; do not move the cursor.
			if (manual) return newest.length === 0 ? null : [this.helpers.returnJsonArray([newest[0]])];
			// First activation: baseline only, do not replay history.
			staticData.lastId = newest.reduce((m, e) => Math.max(m, id(e)), 0);
			return null;
		}

		// Each page starts after the last invoice read (q[id_gt], oldest first), not at an offset: an
		// offset shifts when invoices are added between two pages, which served one invoice twice and
		// skipped another. The cursor moves only past what was emitted, so a poll cut short by the
		// page limit leaves the rest for the next poll.
		let cursor = staticData.lastId as number;
		const fresh: IDataObject[] = [];
		for (let pages = 1; ; pages += 1) {
			const { entities, total } = await fetchPage({ order: 'id asc', 'q[id_gt]': cursor, offset: 0 });
			const newer = entities.filter((e) => id(e) > cursor).sort((a, b) => id(a) - id(b));
			if (newer.length === 0) {
				// Invoices, none of them past the cursor: inFakt did not apply the filter. Stop rather
				// than page through the history, and say so - nothing new would ever be seen.
				if (entities.length > 0) {
					this.logger.warn('inFakt Polling Trigger: inFakt ignored the id filter; no invoices were emitted.');
				}
				break;
			}
			fresh.push(...newer);
			cursor = id(newer[newer.length - 1]);
			// total_count counts what lies past this page's cursor, so it says whether more is left.
			if (Number.isFinite(total) && newer.length >= total) break;
			if (pages >= MAX_POLL_PAGES) {
				this.logger.info(
					`inFakt Polling Trigger: more than ${MAX_POLL_PAGES * PAGE_SIZE} new invoices; the rest follow on the next poll.`,
				);
				break;
			}
		}

		if (fresh.length === 0) return null;
		staticData.lastId = cursor;
		return [this.helpers.returnJsonArray(fresh)];
	}
}
