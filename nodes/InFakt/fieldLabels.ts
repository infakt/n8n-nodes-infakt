// Form labels of the fields that validation messages name. A message names the field the way
// the form shows it, with the API key in parentheses for those who fill in Services JSON.
const FIELD_LABELS: Record<string, string> = {
	advance_price: 'Advance Price',
	client_first_name: 'Client First Name',
	client_last_name: 'Client Last Name',
	correction_reason: 'Correction Reason',
	country: 'Country',
	gross_price: 'Gross Price',
	gross_with_margin_amount_price: 'Sell Price Including Margin',
	margin_amount_price: 'Margin Amount Price',
	margin_kind: 'Margin Kind',
	name: 'Name',
	net_price: 'Net Price',
	parent_id: 'Original Invoice ID',
	previous_advance_id: 'Previous Advance Invoice ID',
	sale_date: 'Sale Date',
	service_date: 'Service Date',
	service_place_primary: 'Service Place Primary',
	service_type: 'Service Type',
	servicesJson: 'Services JSON',
	tax_rate: 'Tax Rate',
	tax_symbol: 'Tax Symbol',
	transaction_kind_symbol: 'Transaction Kind',
	unit_net_price: 'Unit Net Price',
};

/** "Gross Price (gross_price)"; a field without a label is named by its key alone. */
export function fieldLabel(field: string): string {
	const label = FIELD_LABELS[field];
	return label ? `${label} (${field})` : field;
}
