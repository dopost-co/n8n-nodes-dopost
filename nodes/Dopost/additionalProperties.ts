import type { INodeProperties, INodePropertyOptions } from 'n8n-workflow';

function operation(
	resource: string,
	defaultOperation: string,
	options: INodePropertyOptions[],
): INodeProperties {
	return {
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		default: defaultOperation,
		options,
		displayOptions: { show: { resource: [resource] } },
	};
}

function field(
	resource: string,
	operations: string[],
	property: Omit<INodeProperties, 'displayOptions'>,
): INodeProperties {
	return { ...property, displayOptions: { show: { resource: [resource], operation: operations } } };
}

export const accountLocator: Omit<INodeProperties, 'displayOptions'> = {
	displayName: 'Account',
	name: 'accountId',
	type: 'resourceLocator',
	default: { mode: 'list', value: '' },
	required: true,
	description: 'Connected social account',
	modes: [
		{
			displayName: 'From List',
			name: 'list',
			type: 'list',
			typeOptions: { searchListMethod: 'searchAccounts', searchable: true },
		},
		{ displayName: 'By ID', name: 'id', type: 'string' },
	],
};

const recurringWrites = ['create', 'update'];
const communityOperations = ['add', 'list', 'remove'];

export const additionalOperations: INodeProperties[] = [
	operation('download', 'getOptions', [
		{ name: 'Get Options', value: 'getOptions', action: 'Get social media download options' },
		{ name: 'Prepare', value: 'prepare', action: 'Prepare a social media download' },
	]),
	operation('media', 'list', [
		{ name: 'Delete', value: 'delete', action: 'Delete a media file' },
		{ name: 'List', value: 'list', action: 'List media files' },
		{ name: 'Upload', value: 'upload', action: 'Upload a media file' },
	]),
	operation('platform', 'getLimits', [
		{ name: 'Get Limits', value: 'getLimits', action: 'Get platform publishing limits' },
	]),
	operation('recurringPost', 'list', [
		{ name: 'Create', value: 'create', action: 'Create a recurring post' },
		{ name: 'List', value: 'list', action: 'List recurring posts' },
		{ name: 'Update', value: 'update', action: 'Update a recurring post' },
	]),
	operation('xCommunity', 'list', [
		{ name: 'Add', value: 'add', action: 'Add an X community' },
		{ name: 'List', value: 'list', action: 'List saved X communities' },
		{ name: 'Remove', value: 'remove', action: 'Remove an X community' },
	]),
];

export const additionalFields: INodeProperties[] = [
	field('analytics', ['getAudience'], accountLocator),
	field('analytics', ['getPostPerformance'], {
		displayName: 'Post ID',
		name: 'postId',
		type: 'string',
		default: '',
		required: true,
		description: 'Dopost post ID',
	}),
	field('download', ['getOptions', 'prepare'], {
		displayName: 'Source URL',
		name: 'sourceUrl',
		type: 'string',
		default: '',
		required: true,
		description:
			'Public YouTube, Instagram, or TikTok URL for content you have permission to download',
	}),
	field('download', ['getOptions'], {
		displayName: 'Mode',
		name: 'downloadMode',
		type: 'options',
		default: 'both',
		options: [
			{ name: 'Audio', value: 'audio' },
			{ name: 'Both', value: 'both' },
			{ name: 'Video', value: 'video' },
		],
	}),
	field('download', ['prepare'], {
		displayName: 'Format',
		name: 'downloadFormat',
		type: 'options',
		default: 'mp4',
		options: [
			{ name: 'MP3', value: 'mp3' },
			{ name: 'MP4', value: 'mp4' },
		],
	}),
	field('download', ['prepare'], {
		displayName: 'Preferred Quality',
		name: 'downloadQuality',
		type: 'number',
		default: 0,
		typeOptions: { minValue: 0, maxValue: 4320 },
		description:
			'MP4 height in pixels or MP3 bitrate in kbps. Leave at 0 to choose the first available option.',
	}),
	field('media', ['delete'], {
		displayName: 'Media ID',
		name: 'mediaId',
		type: 'string',
		default: '',
		required: true,
	}),
	field('media', ['upload'], {
		displayName: 'Input Binary Field',
		name: 'binaryProperty',
		type: 'string',
		default: 'data',
		required: true,
		description: 'Name of the input binary field containing the file to upload',
	}),
	field('media', ['upload'], {
		displayName: 'Purpose',
		name: 'uploadPurpose',
		type: 'options',
		default: 'library',
		options: [
			{ name: 'Media Library', value: 'library' },
			{ name: 'Post Attachment', value: 'post' },
		],
	}),
	field('platform', ['getLimits'], {
		displayName: 'Platform',
		name: 'platform',
		type: 'string',
		default: '',
		required: true,
		description: 'Dopost platform identifier, such as INSTAGRAM or GOOGLE_BUSINESS',
	}),
	field('recurringPost', ['create'], accountLocator),
	field('recurringPost', ['update'], {
		displayName: 'Recurring Post ID',
		name: 'recurringPostId',
		type: 'string',
		default: '',
		required: true,
	}),
	field('recurringPost', recurringWrites, {
		displayName: 'Starts At',
		name: 'startsAt',
		type: 'dateTime',
		default: '',
		required: true,
		description: 'First or next occurrence, at least two minutes in the future',
	}),
	field('recurringPost', recurringWrites, {
		displayName: 'Recurrence (JSON)',
		name: 'recurrenceJson',
		type: 'json',
		default: '{}',
		description:
			'On create, set frequency to DAILY, WEEKLY, or MONTHLY and set weekdays for weekly schedules (Sunday is 0). On update, provide the fields to replace.',
	}),
	field('recurringPost', recurringWrites, {
		displayName: 'Options',
		name: 'recurringOptions',
		type: 'collection',
		default: {},
		placeholder: 'Add Option',
		options: [
			{
				displayName: 'Media (JSON)',
				name: 'mediaJson',
				type: 'json',
				default: '[]',
				description: 'Array of public media URLs',
			},
			{
				displayName: 'Platform Options (JSON)',
				name: 'platformOptionsJson',
				type: 'json',
				default: '{}',
			},
			{ displayName: 'Text', name: 'text', type: 'string', default: '', typeOptions: { rows: 4 } },
			{
				displayName: 'Timezone',
				name: 'timezone',
				type: 'string',
				default: '',
				displayOptions: { show: { '/operation': ['create'] } },
				description: 'IANA timezone for a new series. Defaults to the workspace timezone.',
			},
		],
	}),
	field('recurringPost', ['list'], {
		displayName: 'Status',
		name: 'recurringStatus',
		type: 'options',
		default: '',
		options: [
			{ name: 'All', value: '' },
			{ name: 'Active', value: 'ACTIVE' },
			{ name: 'Completed', value: 'COMPLETED' },
			{ name: 'Paused', value: 'PAUSED' },
		],
	}),
	field('xCommunity', communityOperations, accountLocator),
	field('xCommunity', ['add'], {
		displayName: 'Community',
		name: 'community',
		type: 'string',
		default: '',
		required: true,
		description: 'X Community ID or URL',
	}),
	field('xCommunity', ['remove'], {
		displayName: 'Find By',
		name: 'communityLookup',
		type: 'options',
		default: 'name',
		options: [
			{ name: 'ID', value: 'id' },
			{ name: 'Name', value: 'name' },
		],
	}),
	field('xCommunity', ['remove'], {
		displayName: 'Community to Remove',
		name: 'communityToRemove',
		type: 'string',
		default: '',
		required: true,
		description: 'Saved X Community name or ID, as selected above',
	}),
];
