import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import {
	arrayResponse,
	dopostRequest,
	futureDate,
	idPath,
	jsonParameter,
	listPages,
	parseJsonParameter,
	publicDownloadRequest,
} from './GenericFunctions';

const analyticsPaths = {
	getOverview: '/analytics/overview',
	getSearchTerms: '/analytics/search-terms',
	getPostPerformanceList: '/analytics/posts',
	getContentInsights: '/analytics/insights',
	getAudience: '/analytics/audience',
};

export async function executeAnalytics(
	this: IExecuteFunctions,
	operation: string,
	index: number,
	workspaceQuery: IDataObject,
): Promise<IDataObject[]> {
	if (operation === 'getPostPerformance') {
		const postId = idPath(this.getNodeParameter('postId', index) as string);
		return [await dopostRequest.call(this, 'GET', `/analytics/posts/${postId}`)];
	}

	if (!Object.hasOwn(analyticsPaths, operation))
		throw new Error('Choose a supported analytics operation');
	const path = analyticsPaths[operation as keyof typeof analyticsPaths];
	const options = this.getNodeParameter('analyticsOptions', index, {}) as IDataObject;
	const query: IDataObject = { ...workspaceQuery, ...options };
	if (Boolean(options.startDate) !== Boolean(options.endDate))
		throw new Error('Provide both Start Date and End Date');
	if (!options.startDate) query.days = this.getNodeParameter('days', index);
	if (operation === 'getAudience') {
		query.accountId = accountId.call(this, index);
	}
	return [await dopostRequest.call(this, 'GET', path, query)];
}

export function accountId(this: IExecuteFunctions, index: number): string {
	const value = this.getNodeParameter('accountId', index, '', { extractValue: true }) as string;
	idPath(value);
	return value;
}

function communitiesPath(id: string): string {
	return `/social/accounts/${idPath(id)}/x-communities`;
}

export async function resolvePublishOptions(
	this: IExecuteFunctions,
	id: string,
	options: IDataObject,
): Promise<IDataObject> {
	const { communityName, ...rest } = options;
	if (communityName === undefined) return options;
	if (typeof communityName !== 'string' || !communityName.trim())
		throw new Error('Enter a saved X Community name');
	if (rest.communityId) throw new Error('Use either communityName or communityId');
	const response = await dopostRequest.call(this, 'GET', communitiesPath(id));
	const matches = arrayResponse
		.call(this, response, 'communities')
		.filter(
			(community) =>
				community.isValid !== false &&
				typeof community.name === 'string' &&
				typeof community.communityId === 'string' &&
				community.name.localeCompare(communityName.trim(), undefined, { sensitivity: 'base' }) ===
					0,
		);
	if (!matches.length) throw new Error(`No valid saved X Community is named "${communityName}"`);
	if (matches.length > 1)
		throw new Error(`Multiple saved X Communities are named "${communityName}". Use communityId.`);
	return { ...rest, communityId: matches[0].communityId };
}

async function recurringPost(
	this: IExecuteFunctions,
	operation: string,
	index: number,
	workspaceQuery: IDataObject,
): Promise<IDataObject[]> {
	if (operation === 'list') {
		const status = this.getNodeParameter('recurringStatus', index, '') as string;
		const response = await dopostRequest.call(this, 'GET', '/recurring-post', {
			...workspaceQuery,
			...(status ? { status } : {}),
		});
		return arrayResponse.call(this, response, 'recurringPosts');
	}
	if (operation !== 'create' && operation !== 'update')
		throw new Error('Choose a supported recurring post operation');
	const recurrence = jsonParameter.call(this, 'recurrenceJson', index, 'object') as IDataObject;
	const options = this.getNodeParameter('recurringOptions', index, {}) as IDataObject;
	const { mediaJson, platformOptionsJson, text, timezone } = options;
	const body: IDataObject = {
		startsAt: futureDate.call(this, this.getNodeParameter('startsAt', index) as string, index),
		recurrence,
		...(text === undefined ? {} : { text }),
		...(operation === 'create' && timezone ? { timezone } : {}),
	};
	if (mediaJson !== undefined)
		body.media = parseJsonParameter.call(this, mediaJson, 'Media', 'array');
	if (platformOptionsJson !== undefined)
		body.platformOptions = parseJsonParameter.call(
			this,
			platformOptionsJson,
			'Platform Options',
			'object',
		);
	if (operation === 'create') {
		body.accountId = accountId.call(this, index);
		return [await dopostRequest.call(this, 'POST', '/recurring-post', {}, body)];
	}
	const id = idPath(this.getNodeParameter('recurringPostId', index) as string);
	return [await dopostRequest.call(this, 'PATCH', `/recurring-post/${id}`, {}, body)];
}

async function xCommunity(
	this: IExecuteFunctions,
	operation: string,
	index: number,
): Promise<IDataObject[]> {
	const path = communitiesPath(accountId.call(this, index));
	if (operation === 'list') {
		return arrayResponse.call(this, await dopostRequest.call(this, 'GET', path), 'communities');
	}
	if (operation === 'add') {
		const community = this.getNodeParameter('community', index) as string;
		return [await dopostRequest.call(this, 'POST', path, {}, { community })];
	}
	if (operation === 'remove') {
		const lookup = this.getNodeParameter('communityLookup', index, 'name') as string;
		const value = this.getNodeParameter('communityToRemove', index) as string;
		return [
			await dopostRequest.call(
				this,
				'DELETE',
				path,
				{},
				lookup === 'id' ? { communityId: value } : { communityName: value },
			),
		];
	}
	throw new Error('Choose a supported X Community operation');
}

async function mediaOperation(
	this: IExecuteFunctions,
	operation: string,
	index: number,
	workspaceQuery: IDataObject,
): Promise<IDataObject[]> {
	if (operation === 'list') {
		const returnAll = this.getNodeParameter('returnAll', index, false) === true;
		const limit = returnAll ? 100 : Number(this.getNodeParameter('limit', index, 50));
		return listPages.call(this, '/media', 'media', workspaceQuery, returnAll, limit);
	}
	if (operation === 'delete') {
		const id = idPath(this.getNodeParameter('mediaId', index) as string);
		return [await dopostRequest.call(this, 'DELETE', `/media/${id}`)];
	}
	if (operation !== 'upload') throw new Error('Choose a supported media operation');

	const property = this.getNodeParameter('binaryProperty', index, 'data') as string;
	const binary = this.helpers.assertBinaryData(index, property);
	const contents = await this.helpers.getBinaryDataBuffer(index, property);
	const fileName = binary.fileName || 'upload';
	const contentType = binary.mimeType || 'application/octet-stream';
	const purpose = this.getNodeParameter('uploadPurpose', index, 'library') as string;
	const upload = await dopostRequest.call(
		this,
		'POST',
		'/media',
		{},
		{
			...workspaceQuery,
			fileName,
			contentType,
			sizeInBytes: contents.length,
			purpose,
		},
	);
	if (
		typeof upload.id !== 'string' ||
		typeof upload.uploadUrl !== 'string' ||
		typeof upload.publicUrl !== 'string'
	)
		throw new Error('Dopost returned an incomplete upload reservation');
	const uploadId = idPath(upload.id);
	const url = new URL(upload.uploadUrl);
	if (
		url.protocol !== 'https:' ||
		url.port ||
		url.username ||
		url.password ||
		!url.hostname.endsWith('.r2.cloudflarestorage.com')
	)
		throw new Error('Dopost returned an invalid storage upload URL');
	try {
		await this.helpers.httpRequest({
			method: 'PUT',
			url: url.href,
			headers: {
				'Content-Type': typeof upload.contentType === 'string' ? upload.contentType : contentType,
			},
			body: contents,
			disableFollowRedirect: true,
			timeout: 300000,
		});
	} catch {
		throw new NodeOperationError(this.getNode(), 'Upload to Dopost storage failed');
	}
	const confirmed = await dopostRequest.call(this, 'POST', `/media/${uploadId}/finalize`, {}, {});
	if (confirmed.status !== 'READY') throw new Error('Dopost could not verify the uploaded media');
	return [{ ...confirmed, id: upload.id, publicUrl: upload.publicUrl, fileName, purpose }];
}

async function downloadOperation(
	this: IExecuteFunctions,
	operation: string,
	index: number,
): Promise<IDataObject[]> {
	const url = this.getNodeParameter('sourceUrl', index) as string;
	if (operation === 'getOptions') {
		const mode = this.getNodeParameter('downloadMode', index, 'both') as string;
		return [await publicDownloadRequest.call(this, { url, mode })];
	}
	if (operation !== 'prepare') throw new Error('Choose a supported download operation');
	const format = this.getNodeParameter('downloadFormat', index, 'mp4') as string;
	const mp3 = format === 'mp3';
	const preference = Number(this.getNodeParameter('downloadQuality', index, 0));
	const response = await publicDownloadRequest.call(this, { url, mode: mp3 ? 'audio' : 'video' });
	const data = response.data as IDataObject | undefined;
	if (!data) throw new Error('Dopost returned an incomplete download response');
	const formats = arrayResponse.call(this, data, 'formats');
	const candidates = formats.filter((candidate) => candidate.container === format);
	if (!candidates.length) throw new Error(`No ${format.toUpperCase()} format is available`);
	if (preference > 0) {
		const distance = (candidate: IDataObject) => {
			const quality = candidate[mp3 ? 'bitrateKbps' : 'height'];
			return typeof quality === 'number' ? Math.abs(quality - preference) : Infinity;
		};
		candidates.sort((left, right) => distance(left) - distance(right));
	}
	return [
		{
			platform: data.platform,
			sourceUrl: data.sourceUrl,
			title: data.title,
			thumbnailUrl: data.thumbnailUrl,
			authorName: data.authorName,
			durationSeconds: data.durationSeconds,
			format: candidates[0],
			note: 'The download URL is temporary. Open it before expiresAt.',
		},
	];
}

export async function executeAdditionalOperation(
	this: IExecuteFunctions,
	resource: string,
	operation: string,
	index: number,
	workspaceQuery: IDataObject,
): Promise<IDataObject[]> {
	switch (resource) {
		case 'recurringPost':
			return recurringPost.call(this, operation, index, workspaceQuery);
		case 'xCommunity':
			return xCommunity.call(this, operation, index);
		case 'media':
			return mediaOperation.call(this, operation, index, workspaceQuery);
		case 'download':
			return downloadOperation.call(this, operation, index);
		case 'platform':
			if (operation === 'getLimits') {
				const platform = idPath(this.getNodeParameter('platform', index) as string);
				return [await dopostRequest.call(this, 'GET', `/social/limits/${platform}`)];
			}
	}
	throw new Error('Choose a supported resource and operation');
}
