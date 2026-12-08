import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { dopostRequest, idPath, jsonParameter } from './GenericFunctions';

const automationOperations = [
	['List', 'list'],
	['Get', 'get'],
	['List Templates', 'templates'],
	['List Accounts', 'accounts'],
	['Find Post Targets', 'targets'],
	['List Runs', 'runs'],
	['Create Draft', 'create'],
	['Edit Draft', 'edit'],
	['Activate', 'activate'],
	['Pause', 'pause'],
] as const;
const bioOperations = [
	['List Variants', 'list'],
	['Get Variant', 'get'],
	['Get Design Catalog', 'catalog'],
	['Get Analytics', 'analytics'],
	['Create or Duplicate Variant', 'create'],
	['Edit Content', 'edit'],
	['Rename Variant', 'rename'],
	['Activate Variant', 'activate'],
	['Change Publication or Branding', 'publication'],
	['Import Image', 'image'],
] as const;

const operationOptions = (
	resource: 'automation' | 'bio',
	operations: ReadonlyArray<readonly [string, string]>,
): INodeProperties => ({
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	default: 'list',
	displayOptions: { show: { resource: [resource] } },
	options: [...operations]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([name, value]) => ({
			name,
			value,
			action: `${name} for ${resource === 'bio' ? 'Bio page' : 'automation'}`,
		})),
});

export const managementProperties: INodeProperties[] = [
	operationOptions('automation', automationOperations),
	operationOptions('bio', bioOperations),
	{
		displayName: 'Workspace ID',
		name: 'managementWorkspaceId',
		type: 'string',
		default: '',
		description:
			'Required if the OAuth connection has more than one eligible workspace and the target ID does not select one',
		displayOptions: { show: { resource: ['automation', 'bio'] } },
	},
	{
		displayName: 'Automation ID',
		name: 'managementId',
		type: 'string',
		default: '',
		required: true,
		displayOptions: {
			show: { resource: ['automation'], operation: ['get', 'runs', 'edit', 'activate', 'pause'] },
		},
	},
	{
		displayName: 'Bio Variant ID',
		name: 'managementId',
		type: 'string',
		default: '',
		required: true,
		displayOptions: {
			show: { resource: ['bio'], operation: ['get', 'edit', 'rename', 'activate', 'publication'] },
		},
	},
	{
		displayName: 'Bio Variant ID',
		name: 'managementId',
		type: 'string',
		default: '',
		description: 'Leave empty to aggregate all workspace variants',
		displayOptions: { show: { resource: ['bio'], operation: ['analytics'] } },
	},
	{
		displayName: 'Account ID',
		name: 'managementAccountId',
		type: 'string',
		default: '',
		required: true,
		displayOptions: { show: { resource: ['automation'], operation: ['targets'] } },
	},
	{
		displayName: 'Group ID',
		name: 'managementGroupId',
		type: 'string',
		default: '',
		description:
			'Optional groupId from a preceding Publish Post step. The result indicates which postId to use and whether it is ready.',
		displayOptions: { show: { resource: ['automation'], operation: ['targets'] } },
	},
	{
		displayName: 'Post Source',
		name: 'managementSource',
		type: 'options',
		default: 'scheduled',
		options: [
			{ name: 'Published', value: 'published' },
			{ name: 'Scheduled', value: 'scheduled' },
		],
		displayOptions: { show: { resource: ['automation'], operation: ['targets'] } },
	},
	{
		displayName: 'Cursor',
		name: 'managementCursor',
		type: 'string',
		default: '',
		description: 'Continuation cursor from the preceding response',
		displayOptions: { show: { resource: ['automation'], operation: ['targets', 'runs'] } },
	},
	{
		displayName: 'Revision',
		name: 'managementRevision',
		type: 'string',
		default: '',
		required: true,
		description: 'Latest updatedAt value from the Get operation',
		displayOptions: {
			show: {
				resource: ['automation', 'bio'],
				operation: ['edit', 'activate', 'pause', 'rename', 'publication'],
			},
		},
	},
	{
		displayName: 'Idempotency Key',
		name: 'managementKey',
		type: 'string',
		default: '',
		description:
			'Use the same key and body when retrying creation to avoid duplicate drafts or variants',
		displayOptions: { show: { resource: ['automation', 'bio'], operation: ['create'] } },
	},
	{
		displayName: 'Rule or Content JSON',
		name: 'managementBodyJson',
		type: 'json',
		default: '{}',
		description:
			'Automation rule fields, or Bio content, image, variant or publication fields for the selected operation',
		displayOptions: {
			show: {
				resource: ['automation', 'bio'],
				operation: ['create', 'edit', 'rename', 'publication', 'image'],
			},
		},
	},
	{
		displayName: 'Analytics Filters JSON',
		name: 'managementQueryJson',
		type: 'json',
		default: '{}',
		description: 'Optional from and to dates and filters such as country or referrer',
		displayOptions: { show: { resource: ['bio'], operation: ['analytics'] } },
	},
];

export async function executeManagementOperation(
	this: IExecuteFunctions,
	resource: 'automation' | 'bio',
	operation: string,
	index: number,
): Promise<IDataObject[]> {
	const supported = resource === 'automation' ? automationOperations : bioOperations;
	if (!supported.some(([, value]) => value === operation))
		throw new Error('Choose a supported management operation');
	const workspaceId = this.getNodeParameter('managementWorkspaceId', index, '') as string;
	const query: IDataObject = workspaceId ? { workspaceId } : {};
	const rawId = this.getNodeParameter('managementId', index, '') as string;
	const id = rawId ? idPath(rawId) : '';
	const root = resource === 'automation' ? '/automations' : '/bio';
	const path = id ? `${root}/${id}` : root;
	let result: IDataObject;
	if (operation === 'list' || operation === 'get') {
		result = await dopostRequest.call(this, 'GET', path, query);
	} else if (resource === 'automation' && operation === 'targets') {
		const account = idPath(this.getNodeParameter('managementAccountId', index));
		const groupId = this.getNodeParameter('managementGroupId', index, '') as string;
		const cursor = this.getNodeParameter('managementCursor', index, '') as string;
		result = await dopostRequest.call(this, 'GET', `${root}/accounts/${account}/posts`, {
			...query,
			...(groupId
				? { groupId }
				: {
						source: this.getNodeParameter('managementSource', index),
						...(cursor ? { cursor } : {}),
					}),
		});
	} else if (resource === 'automation' && operation === 'runs') {
		const cursor = this.getNodeParameter('managementCursor', index, '') as string;
		result = await dopostRequest.call(this, 'GET', `${path}/runs`, {
			...query,
			...(cursor ? { cursor } : {}),
		});
	} else if (['templates', 'accounts', 'catalog', 'analytics'].includes(operation)) {
		const filters =
			operation === 'analytics'
				? (jsonParameter.call(this, 'managementQueryJson', index, 'object') as IDataObject)
				: {};
		result = await dopostRequest.call(this, 'GET', `${path}/${operation}`, {
			...filters,
			...query,
		});
	} else {
		const body = ['activate', 'pause'].includes(operation)
			? {}
			: (jsonParameter.call(this, 'managementBodyJson', index, 'object') as IDataObject);
		if (operation === 'create' || operation === 'image') {
			const key =
				operation === 'create' ? (this.getNodeParameter('managementKey', index, '') as string) : '';
			result = await dopostRequest.call(
				this,
				'POST',
				operation === 'image' ? '/bio/images' : root,
				query,
				resource === 'automation' ? { rule: body } : body,
				key || undefined,
			);
		} else {
			const revision = this.getNodeParameter('managementRevision', index) as string;
			let target = path;
			let values: IDataObject;
			if (resource === 'automation') {
				if (operation === 'edit') values = { revision, rule: body };
				else {
					target = `${path}/status`;
					values = { revision, active: operation === 'activate' };
				}
			} else if (operation === 'publication') {
				target = '/bio/publication';
				values = { ...body, revision, activeBioId: rawId };
			} else if (operation === 'edit') {
				target = `${path}/content`;
				values = { revision, content: body };
			} else {
				values =
					operation === 'activate' ? { revision, active: true } : { revision, name: body.name };
			}
			result = await dopostRequest.call(this, 'PATCH', target, query, values);
		}
	}
	const value = result.data;
	if (!value || typeof value !== 'object' || Array.isArray(value))
		throw new Error('Invalid dopost management response');
	return [Object.fromEntries(Object.entries(value))];
}
