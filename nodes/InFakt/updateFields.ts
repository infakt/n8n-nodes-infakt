import type { INodeProperties } from 'n8n-workflow';

// An empty value is left out of an update, so on Update it means "keep the current value" -
// whatever Create calls it. Every dropdown gets that option under that name; without an empty
// option the update's empty default is flagged as invalid by n8n.
const KEEP_CURRENT_OPTION = { name: 'Keep Current', value: '' };

// A number or a switch cannot be left empty, so its form default - 0, off - is what Update skips.
// Create's description does not say so, and a 0 or an off typed on purpose vanished silently.
const KEEP_CURRENT_HINT: Record<string, string> = {
	number: 'Leave 0 to keep the current value.',
	boolean: 'Off leaves the current setting unchanged.',
};

function withKeepCurrentHint(field: INodeProperties): string | undefined {
	const hint = KEEP_CURRENT_HINT[field.type];
	if (!hint) return field.description;
	return field.description ? `${field.description.replace(/\.$/, '')}. ${hint}` : hint;
}

/** The Update variant of a Create field: optional, empty by default, shown where `show` says. */
export function toUpdateField(
	field: INodeProperties,
	show: NonNullable<INodeProperties['displayOptions']>['show'],
): INodeProperties {
	return {
		displayName: field.displayName,
		name: field.name,
		type: field.type,
		description: withKeepCurrentHint(field),
		...(field.placeholder ? { placeholder: field.placeholder } : {}),
		...(field.options
			? {
					options:
						field.type === 'options'
							? [
									KEEP_CURRENT_OPTION,
									...(field.options as Array<{ value?: unknown }>).filter((o) => o.value !== ''),
								]
							: field.options,
				}
			: {}),
		default: typeof field.default === 'number' ? 0 : typeof field.default === 'boolean' ? false : '',
		displayOptions: { show },
	} as INodeProperties;
}
