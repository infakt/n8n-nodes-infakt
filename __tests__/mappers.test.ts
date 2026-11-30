import {
	buildClientPayload,
	buildDeleteOutput,
	buildFindQuery,
	buildFindQueryParams,
	pickPresent,
	resolveBaseUrl,
} from '../nodes/InFakt/mappers';

// ---------------------------------------------------------------------------
// buildClientPayload
// ---------------------------------------------------------------------------

describe('buildClientPayload', () => {
	it('wraps provided fields in a client key', () => {
		const result = buildClientPayload({
			business_activity_kind: 'self_employed',
			first_name: 'Jan',
			last_name: 'Kowalski',
			nip: '0001110009',
		});

		expect(result).toEqual({
			client: {
				business_activity_kind: 'self_employed',
				first_name: 'Jan',
				last_name: 'Kowalski',
				nip: '0001110009',
			},
		});
	});

	it('omits empty string values', () => {
		const result = buildClientPayload({
			business_activity_kind: 'self_employed',
			first_name: '',
			email: '',
			city: 'Warszawa',
		});

		expect(result.client).toEqual({
			business_activity_kind: 'self_employed',
			city: 'Warszawa',
		});
		expect(result.client).not.toHaveProperty('first_name');
		expect(result.client).not.toHaveProperty('email');
	});

	it('omits undefined values', () => {
		const result = buildClientPayload({
			business_activity_kind: 'private_person',
			first_name: 'Anna',
			last_name: undefined as unknown as string,
		});

		expect(result.client).not.toHaveProperty('last_name');
	});

	it('omits null values', () => {
		const result = buildClientPayload({
			business_activity_kind: 'private_person',
			nip: null as unknown as string,
		});

		expect(result.client).not.toHaveProperty('nip');
	});

	it('ignores fields not in the known client field list', () => {
		const result = buildClientPayload({
			business_activity_kind: 'self_employed',
			unknown_field: 'should be ignored',
		});

		expect(result.client).toEqual({ business_activity_kind: 'self_employed' });
		expect(result.client).not.toHaveProperty('unknown_field');
	});

	it('returns empty client object when no fields provided', () => {
		const result = buildClientPayload({});
		expect(result).toEqual({ client: {} });
	});
});

// ---------------------------------------------------------------------------
// buildFindQueryParams
// ---------------------------------------------------------------------------

describe('buildFindQueryParams', () => {
	it('maps nip to q[nip_eq]', () => {
		const result = buildFindQueryParams('nip', '0001110009', 50);
		expect(result).toEqual({
			'q[nip_eq]': '0001110009',
			limit: 50,
			offset: 0,
		});
	});

	it('maps email to q[email_eq]', () => {
		const result = buildFindQueryParams('email', 'test@example.com', 10);
		expect(result).toEqual({
			'q[email_eq]': 'test@example.com',
			limit: 10,
			offset: 0,
		});
	});

	it('maps company_name to q[company_name_cont]', () => {
		const result = buildFindQueryParams('company_name', 'Acme', 100);
		expect(result).toEqual({
			'q[company_name_cont]': 'Acme',
			limit: 100,
			offset: 0,
		});
	});
});

// ---------------------------------------------------------------------------
// buildDeleteOutput
// ---------------------------------------------------------------------------

describe('buildDeleteOutput', () => {
	it('returns correct structure', () => {
		expect(buildDeleteOutput(42)).toEqual({ deleted: true, clientId: 42 });
	});

	it('preserves the client ID value', () => {
		const result = buildDeleteOutput(999);
		expect(result.clientId).toBe(999);
		expect(result.deleted).toBe(true);
	});

	it('has exactly two keys', () => {
		const result = buildDeleteOutput(1);
		expect(Object.keys(result)).toHaveLength(2);
	});

	it('deleted is always true', () => {
		expect(buildDeleteOutput(0).deleted).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// resolveBaseUrl
// ---------------------------------------------------------------------------

describe('resolveBaseUrl', () => {
	it('returns sandbox URL for sandbox environment', () => {
		expect(resolveBaseUrl('sandbox')).toBe('https://api.sandbox-infakt.pl/api/v3');
	});

	it('returns production URL for production environment', () => {
		expect(resolveBaseUrl('production')).toBe('https://api.infakt.pl/api/v3');
	});

});

// ---------------------------------------------------------------------------
// pickPresent
// ---------------------------------------------------------------------------

describe('pickPresent', () => {
	it('returns only present (non-empty, non-null, non-undefined) values', () => {
		const result = pickPresent({ a: 1, b: '', c: null, d: undefined, e: 'x', f: 0 });
		expect(result).toEqual({ a: 1, e: 'x', f: 0 });
	});

	it('filters by allowedFields when provided', () => {
		const result = pickPresent({ a: 1, b: 2, c: 3 }, ['a', 'c']);
		expect(result).toEqual({ a: 1, c: 3 });
	});

	it('returns empty object when nothing is present', () => {
		expect(pickPresent({ a: '', b: null })).toEqual({});
	});
});

describe('resolveBaseUrl - environments', () => {
	it('maps the two environments, and an empty one to production', () => {
		expect(resolveBaseUrl('production')).toBe('https://api.infakt.pl/api/v3');
		expect(resolveBaseUrl('sandbox')).toBe('https://api.sandbox-infakt.pl/api/v3');
		expect(resolveBaseUrl(undefined)).toBe('https://api.infakt.pl/api/v3');
		expect(resolveBaseUrl('')).toBe('https://api.infakt.pl/api/v3');
	});

	it.each(['Sandbox', 'sandbox ', 'staging', 'toString'])('refuses %p instead of falling back to production', (env) => {
		expect(() => resolveBaseUrl(env)).toThrow(/unknown Environment/);
	});
});

describe('buildFindQuery', () => {
	const cfg = {
		searchByRansack: { name: 'q[name_cont]', tax: 'q[tax_eq]' },
		searchByValues: { tax: { '23': '7' } },
		findFilter: { 'q[kind_eq]': 'vat' },
	};

	it('maps the criterion to its Ransack key, with the fixed filter and paging', () => {
		expect(buildFindQuery({ searchBy: 'name', query: 'Acme', limit: 10, offset: 20, order: 'name asc' }, cfg)).toEqual({
			limit: 10,
			offset: 20,
			order: 'name asc',
			'q[kind_eq]': 'vat',
			'q[name_cont]': 'Acme',
		});
	});

	it('translates a known value and passes an unknown one through', () => {
		expect(buildFindQuery({ searchBy: 'tax', query: ' 23 ' }, cfg)['q[tax_eq]']).toBe('7');
		expect(buildFindQuery({ searchBy: 'tax', query: '5' }, cfg)['q[tax_eq]']).toBe('5');
	});

	it('adds no filter for All or an empty query, and no paging when left out', () => {
		expect(buildFindQuery({ searchBy: 'all', query: 'x' }, cfg)).toEqual({ 'q[kind_eq]': 'vat' });
		expect(buildFindQuery({ searchBy: 'name', query: '' }, { searchByRansack: cfg.searchByRansack })).toEqual({});
	});

	it('refuses an unknown criterion instead of dropping it - inFakt would return the whole list', () => {
		expect(() => buildFindQuery({ searchBy: 'nope', query: 'x' }, cfg)).toThrow(/Unknown Search By "nope"/);
	});

	it.each(['constructor', 'toString', 'hasOwnProperty', '__proto__'])(
		'refuses the inherited name %s as a criterion',
		(searchBy) => {
			expect(() => buildFindQuery({ searchBy, query: 'x' }, cfg)).toThrow(/Unknown Search By/);
		},
	);

	it('passes a query that matches an inherited name through as itself, not as an alias', () => {
		const withAliases = { searchByRansack: { tax: 'q[tax_eq]' }, searchByValues: { tax: { '23': '1' } } };
		expect(buildFindQuery({ searchBy: 'tax', query: '23' }, withAliases)).toEqual({ 'q[tax_eq]': '1' });
		expect(buildFindQuery({ searchBy: 'tax', query: 'constructor' }, withAliases)).toEqual({
			'q[tax_eq]': 'constructor',
		});
	});
});
