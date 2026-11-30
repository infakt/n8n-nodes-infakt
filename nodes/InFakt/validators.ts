import { echoValue } from './masking';

interface ValidationResult {
	valid: boolean;
	error?: string;
}

const NIP_WEIGHTS = [6, 5, 7, 2, 3, 4, 5, 6, 7];

export function validateNip(nip: string, country?: string): ValidationResult {
	if (country && country !== 'PL') {
		return { valid: true };
	}

	if (!/^\d+$/.test(nip)) {
		return { valid: false, error: 'NIP must contain only digits.' };
	}

	if (nip.length !== 10) {
		return { valid: false, error: 'NIP must be exactly 10 digits.' };
	}

	const digits = nip.split('').map(Number);
	const checksum = NIP_WEIGHTS.reduce((sum, w, i) => sum + w * digits[i], 0) % 11;

	if (checksum === 10 || checksum !== digits[9]) {
		return { valid: false, error: 'NIP checksum is invalid.' };
	}

	return { valid: true };
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmail(email: string): ValidationResult {
	if (!EMAIL_REGEX.test(email)) {
		// The address itself is not quoted: error messages carry no personal data.
		return { valid: false, error: 'Invalid email format.' };
	}
	return { valid: true };
}

const COUNTRY_CODE_REGEX = /^[A-Z]{2}$/;

// ISO 3166-1 alpha-2, plus XK (Kosovo) and EL (Greece as the EU VAT system spells it). inFakt
// does not refuse a code it does not know - it saves the client as PL without a word, so an
// unknown code has to be caught here.
const COUNTRY_CODES = new Set(
	(
		'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR ' +
		'BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ ' +
		'EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW ' +
		'GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY ' +
		'KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV ' +
		'MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY ' +
		'QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG ' +
		'TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK EL YE YT ZA ' +
		'ZM ZW'
	).split(' '),
);

export function validateCountryCode(code: string): ValidationResult {
	if (!COUNTRY_CODE_REGEX.test(code)) {
		return {
			valid: false,
			error: 'Country code must be exactly 2 uppercase letters (e.g. "PL", "DE").',
		};
	}
	if (!COUNTRY_CODES.has(code)) {
		return {
			valid: false,
			error: `Unknown country code ${echoValue(code)}. Use an ISO 3166-1 alpha-2 code (e.g. "PL", "DE").`,
		};
	}
	return { valid: true };
}

const CURRENCY_CODE_REGEX = /^[A-Z]{3}$/;

export function validateCurrencyCode(code: string): ValidationResult {
	if (!CURRENCY_CODE_REGEX.test(code)) {
		return {
			valid: false,
			error: 'Currency code must be exactly 3 uppercase letters (e.g. "PLN", "EUR", "USD").',
		};
	}
	return { valid: true };
}

const PL_POSTAL_CODE_REGEX = /^\d{2}-\d{3}$/;

export function validatePostalCode(code: string, country?: string): ValidationResult {
	if (country && country !== 'PL') {
		return { valid: true };
	}

	if (!PL_POSTAL_CODE_REGEX.test(code)) {
		return { valid: false, error: 'Polish postal code must match format XX-XXX (e.g. "00-001").' };
	}
	return { valid: true };
}

// Prices go to inFakt in grosze (1 PLN = 100). A price typed the way people write money -
// "123.45" - is not refused there: inFakt reads it as 123 grosze and issues a document for
// 1.23 PLN. So anything but a whole number stops here, before a document exists.
const WHOLE_NUMBER_REGEX = /^-?\d+$/;

export function validateGroszeAmount(value: unknown, field: string): ValidationResult {
	if (value === undefined || value === null || value === '') return { valid: true };
	if (typeof value === 'number' ? Number.isInteger(value) : WHOLE_NUMBER_REGEX.test(String(value).trim())) {
		return { valid: true };
	}
	const asPln = Number(String(value).replace(',', '.'));
	const hint = Number.isFinite(asPln) ? ` For ${asPln.toFixed(2)} PLN send ${Math.round(asPln * 100)}.` : '';
	return {
		valid: false,
		error: `${field} must be a whole number of grosze (1 PLN = 100), got ${echoValue(value)}.${hint}`,
	};
}
