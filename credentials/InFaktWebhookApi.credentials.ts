import type { Icon, ICredentialType, INodeProperties } from 'n8n-workflow';

/**
 * The webhook's signing secret, kept where n8n encrypts it. As a node parameter (inFakt Trigger
 * version 1) it was stored in plain text with the workflow and went out with every export, so
 * anyone holding an export could sign forged events.
 */
export class InFaktWebhookApi implements ICredentialType {
	name = 'inFaktWebhookApi';

	displayName = 'inFakt Webhook API';

	icon: Icon = { light: 'file:../icons/infakt.svg', dark: 'file:../icons/infakt.dark.svg' };

	documentationUrl = 'https://pomoc.infakt.pl/hc/pl/articles/14603458812818-Jak-aktywowa%C4%87-dodany-webhook';

	properties: INodeProperties[] = [
		{
			displayName: 'Signing Secret',
			name: 'signingSecret',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				"The secret key from the webhook's details in inFakt (Ustawienia, Inne opcje, Webhooki). Events are checked against it with the X-Infakt-Signature header.",
		},
	];
}
