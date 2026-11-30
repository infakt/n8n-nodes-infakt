import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class InFaktApi implements ICredentialType {
	name = 'inFaktApi';

	displayName = 'inFakt API';

	icon: Icon = { light: 'file:../icons/infakt.svg', dark: 'file:../icons/infakt.dark.svg' };

	documentationUrl = 'https://docs.infakt.pl/';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'API key from the inFakt panel (Settings > API). Tick the scopes for what the workflows do: api:account:read (needed by the credential test), api:invoices:read/write (sales documents, clients, products, dictionaries, KSeF), api:costs:read/write, api:accounting:read/write, api:sensitive:bank_accounts:read/write.',
		},
		{
			displayName: 'Environment',
			name: 'environment',
			type: 'options',
			options: [
				{
					name: 'Production',
					value: 'production',
				},
				{
					name: 'Sandbox',
					value: 'sandbox',
				},
			],
			default: 'production',
			required: true,
			description: 'Choose between production and sandbox API',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				'X-inFakt-ApiKey': '={{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL:
				'={{$credentials.environment === "sandbox" ? "https://api.sandbox-infakt.pl/api/v3" : "https://api.infakt.pl/api/v3"}}',
			url: '/account/details.json',
			method: 'GET',
		},
	};
}
