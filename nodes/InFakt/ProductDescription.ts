import type { INodeProperties } from 'n8n-workflow';
import { TAX_SYMBOL_OPTIONS } from './InvoiceDescription';
import { toUpdateField } from './updateFields';

// ---------------------------------------------------------------------------
// Operation selector
// ---------------------------------------------------------------------------

const operationProperty: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	options: [
		{ name: 'Create', value: 'create', action: 'Create a product', description: 'Create a new product or service' },
		{ name: 'Delete', value: 'delete', action: 'Delete a product', description: 'Delete an existing product' },
		{ name: 'Get', value: 'get', action: 'Get a product', description: 'Get a single product by UUID' },
		{ name: 'Get Many', value: 'find', action: 'Get many products', description: 'List or search products by criteria' },
		{ name: 'Update', value: 'update', action: 'Update a product', description: 'Update an existing product' },
	],
	default: 'create',
};

// ---------------------------------------------------------------------------
// Shared: Product UUID field
// ---------------------------------------------------------------------------

const UUID_OPERATIONS = ['get', 'update', 'delete'];

const productUuidField: INodeProperties = {
	displayName: 'Product UUID',
	name: 'productUuid',
	type: 'string',
	required: true,
	default: '',
	placeholder: '00000000-0000-4000-8000-000000000001',
	displayOptions: { show: { operation: UUID_OPERATIONS } },
	description: 'UUID of the product in inFakt',
};

// ---------------------------------------------------------------------------
// Create fields
// ---------------------------------------------------------------------------

const createFields: INodeProperties[] = [
	{
		displayName: 'Name',
		name: 'name',
		type: 'string',
		required: true,
		default: '',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Name of the product or service',
	},
	{
		displayName: 'Tax Symbol',
		name: 'tax_symbol',
		type: 'options',
		options: TAX_SYMBOL_OPTIONS,
		default: '23',
		displayOptions: { show: { operation: ['create'] } },
		description: 'VAT rate applied to this product',
	},
	{
		displayName: 'Unit Net Price (Groszy)',
		name: 'unit_net_price',
		type: 'number',
		default: 0,
		displayOptions: { show: { operation: ['create'] } },
		description: 'Net price per unit in groszy (1 PLN = 100 groszy)',
	},
	{
		displayName: 'Unit',
		name: 'unit',
		type: 'string',
		default: 'szt.',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Unit of measure (e.g. szt., godz., kg)',
	},
	{
		displayName: 'Symbol',
		name: 'symbol',
		type: 'string',
		default: '',
		placeholder: 'PROD-001',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Internal product symbol or SKU code (optional)',
	},
	{
		displayName: 'PKWiU',
		name: 'pkwiu',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Polish Classification of Products and Services code',
	},
	{
		displayName: 'CN',
		name: 'cn',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Combined Nomenclature (CN) code',
	},
	{
		displayName: 'PKOB',
		name: 'pkob',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Polish Classification of Construction Works (PKOB) code',
	},
	{
		displayName: 'GTU ID',
		name: 'gtu_id',
		type: 'number',
		default: 0,
		displayOptions: { show: { operation: ['create'] } },
		description: 'Numeric ID of the GTU (Goods and Services Classification) code to attach to this product (use Dictionary → GTU Codes → Get Many to look up IDs)',
	},
	{
		displayName: 'Purchase Unit Net Price (Groszy)',
		name: 'purchase_unit_net_price',
		type: 'number',
		default: 0,
		displayOptions: { show: { operation: ['create'] } },
		description: 'Purchase price per unit in groszy (for margin calculation)',
	},
	{
		displayName: 'Flat Rate Tax Symbol',
		name: 'flat_rate_tax_symbol',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['create'] } },
		description: 'Flat-rate tax symbol (for flat-rate taxpayers)',
	},
	{
		displayName: 'Discount (%)',
		name: 'discount',
		type: 'number',
		default: 0,
		displayOptions: { show: { operation: ['create'] } },
		description: 'Default discount in percent',
	},
	{
		displayName: 'VAT Exemption Reason ID',
		name: 'vat_exemption_reason',
		type: 'number',
		default: 0,
		displayOptions: { show: { operation: ['create'] } },
		description: 'Legal basis of the VAT exemption for a "zw" product. The ID of an entry from Dictionary > VAT Exemption Reasons (e.g. 1 = art. 113 ust. 1 i 9) - inFakt stores text as 0, i.e. no reason. 0 = not set.',
	},
];

// ---------------------------------------------------------------------------
// Find fields
// ---------------------------------------------------------------------------

const findFields: INodeProperties[] = [
	{
		displayName: 'Search By',
		name: 'searchBy',
		type: 'options',
		required: true,
		options: [
			{ name: 'All (List)', value: 'all' },
			{ name: 'Name', value: 'name' },
			{ name: 'Tax Symbol', value: 'tax_symbol' },
		],
		default: 'all',
		displayOptions: { show: { operation: ['find'] } },
		description: 'Criterion to filter products by',
	},
	{
		displayName: 'Query',
		name: 'query',
		type: 'string',
		default: '',
		displayOptions: { show: { operation: ['find'], searchBy: ['name', 'tax_symbol'] } },
		description: 'Value to search for — partial match on Name, exact symbol value for Tax Symbol (e.g. "23", "8", "zw")',
	},
	{ displayName: 'Return All', name: 'returnAll', type: 'boolean', default: false, displayOptions: { show: { operation: ['find'] } }, description: 'Whether to return all results or only up to a given limit' },
	{ displayName: 'Limit', name: 'limit', type: 'number', default: 50, typeOptions: { minValue: 1, maxValue: 100 }, displayOptions: { show: { operation: ['find'], returnAll: [false] } }, description: 'Max number of results to return' },
	{ displayName: 'Order', name: 'order', type: 'string', default: 'name asc', displayOptions: { show: { operation: ['find'] } }, description: 'Sort order, e.g. "name asc" or "updated_at desc"' },
];

// ---------------------------------------------------------------------------
// Update fields — derived from create fields (all optional)
// ---------------------------------------------------------------------------

const updateFields: INodeProperties[] = [
	...createFields.map((field) => toUpdateField(field, { operation: ['update'] })),
	{
		displayName: 'Remove Discount',
		name: 'removeDiscount',
		type: 'boolean',
		default: false,
		displayOptions: { show: { operation: ['update'] } },
		description:
			'Whether to set the product discount to 0%. Discount (%) cannot do that, since 0 there keeps the current discount.',
	},
];

// ---------------------------------------------------------------------------
// Export combined description — every property scoped to resource: ['product']
// ---------------------------------------------------------------------------

function scopeToProductResource(props: INodeProperties[]): INodeProperties[] {
	return props.map((prop) => {
		const existing = prop.displayOptions?.show ?? {};
		return {
			...prop,
			displayOptions: {
				...prop.displayOptions,
				show: { ...existing, resource: ['product'] },
			},
		} as INodeProperties;
	});
}

export const productDescription: INodeProperties[] = scopeToProductResource([
	operationProperty,
	productUuidField,
	...createFields,
	...findFields,
	...updateFields,
]);
