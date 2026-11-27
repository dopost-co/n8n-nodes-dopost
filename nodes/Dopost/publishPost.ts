import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { accountId, resolvePublishOptions } from './additionalOperations';
import {
	dopostRequest,
	futureDate,
	idPath,
	jsonParameter,
	parseJsonParameter,
} from './GenericFunctions';

export async function publishPost(this: IExecuteFunctions, index: number): Promise<IDataObject> {
	const mode = this.getNodeParameter('publishingMode', index) as string;
	const grouped = this.getNodeParameter('destinations', index, 'single') === 'group';
	const text = this.getNodeParameter('text', index, '') as string;
	const media = jsonParameter.call(this, 'mediaJson', index, 'array');
	const platformOptions = jsonParameter.call(
		this,
		'platformOptionsJson',
		index,
		'object',
	) as IDataObject;
	const additional = this.getNodeParameter('additionalFields', index, {}) as IDataObject;

	if (!Array.isArray(media) || media.length > 10)
		throw new Error('A post can contain at most 10 media items');

	const body: IDataObject = {
		text,
		...(media.length ? { media } : {}),
		platformOptions,
	};
	if (additional.timezone) body.timezone = additional.timezone;
	if (additional.replyTo) body.replyTo = additional.replyTo;
	if (additional.thread) {
		const thread = parseJsonParameter.call(this, additional.thread, 'Thread', 'array');
		if (Array.isArray(thread) && thread.length) body.thread = thread;
	}
	if (mode === 'draft') body.draft = true;
	else if (mode === 'schedule') {
		body.publishAt = futureDate.call(
			this,
			this.getNodeParameter('publishAt', index) as string,
			index,
		);
	} else if (mode !== 'immediate') throw new Error('Choose a valid publishing mode');

	if (grouped) {
		const posts = jsonParameter.call(this, 'postsJson', index, 'array') as IDataObject[];
		if (!posts.length || posts.length > 20)
			throw new Error(
				'Provide between 1 and 20 posts for different accounts in the same workspace',
			);
		const accounts = new Set<string>();
		for (const post of posts) {
			if (!post || typeof post !== 'object' || Array.isArray(post))
				throw new Error('Each group post must be an object with an accountId');
			const id = idPath(post.accountId);
			if (accounts.has(id)) throw new Error('Group posts must use different accounts');
			accounts.add(id);
		}

		const destinations: IDataObject[] = [];
		for (const post of posts) {
			const options =
				post.platformOptions === undefined
					? platformOptions
					: (parseJsonParameter.call(
							this,
							post.platformOptions,
							'Group Platform Options',
							'object',
						) as IDataObject);
			if (post.platformOptions !== undefined || options.communityName !== undefined) {
				destinations.push({
					...post,
					platformOptions: await resolvePublishOptions.call(
						this,
						post.accountId as string,
						options,
					),
				});
			} else destinations.push(post);
		}
		// A community name resolves separately for each destination, never as a shared API option.
		if (platformOptions.communityName !== undefined) delete body.platformOptions;
		body.posts = destinations;
	} else {
		const id = accountId.call(this, index);
		const googleEvent =
			['event', 'offer'].includes(String(platformOptions.postType)) &&
			platformOptions.eventTitle &&
			platformOptions.eventStart &&
			platformOptions.eventEnd;
		if (mode !== 'draft' && !googleEvent && !text.trim() && !media.length)
			throw new Error('Provide post text or media');
		body.accountId = id;
		body.platformOptions = await resolvePublishOptions.call(this, id, platformOptions);
	}
	return dopostRequest.call(this, 'POST', '/post/publish', {}, body);
}
