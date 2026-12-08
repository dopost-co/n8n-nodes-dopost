import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	ILoadOptionsFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

type Context = IExecuteFunctions | ILoadOptionsFunctions;

export async function dopostRequest(
	this: Context,
	method: IHttpRequestMethods,
	path: string,
	qs: IDataObject = {},
	body?: IDataObject,
	idempotencyKey?: string,
): Promise<IDataObject> {
	const authentication = this.getNodeParameter('authentication', 0) as string;
	const credential = authentication === 'oAuth2' ? 'dopostOAuth2Api' : 'dopostApi';
	try {
		return (await this.helpers.httpRequestWithAuthentication.call(
			this,
			credential,
			{
				method,
				url: `https://dopost.co/api/v1${path}`,
				qs,
				...(body === undefined ? {} : { body }),
				...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
				json: true,
				// Publishing imports external attachments before returning acceptance.
				timeout:
					method !== 'GET' &&
					(path === '/post/publish' ||
						path.startsWith('/recurring-post') ||
						path.endsWith('/finalize'))
						? 300000
						: 30000,
			},
			authentication === 'oAuth2'
				? { oauth2: { keyToIncludeInAccessTokenHeader: 'x-api-key' } }
				: undefined,
		)) as IDataObject;
	} catch (error) {
		throw new NodeApiError(this.getNode(), error as JsonObject);
	}
}

export function idPath(value: unknown): string {
	if (typeof value !== 'string' || !value || /[\\/]|\.\./.test(value))
		throw new Error('Enter a valid ID without slashes or path segments');
	return encodeURIComponent(value);
}

export function arrayResponse(this: Context, response: IDataObject, field: string): IDataObject[] {
	const values = response[field];
	if (
		!Array.isArray(values) ||
		values.some((value) => !value || typeof value !== 'object' || Array.isArray(value))
	) {
		throw new NodeOperationError(
			this.getNode(),
			`Dopost returned an unexpected '${field}' response`,
		);
	}
	return values as IDataObject[];
}

export function jsonParameter(
	this: IExecuteFunctions,
	name: string,
	index: number,
	shape: 'array' | 'object',
): IDataObject | IDataObject[] {
	const input = this.getNodeParameter(name, index, shape === 'array' ? '[]' : '{}');
	return parseJsonParameter.call(this, input, name, shape);
}

export function parseJsonParameter(
	this: IExecuteFunctions,
	input: unknown,
	name: string,
	shape: 'array' | 'object',
): IDataObject | IDataObject[] {
	let value: unknown;
	try {
		value = typeof input === 'string' ? JSON.parse(input) : input;
	} catch {
		throw new NodeOperationError(this.getNode(), `Enter valid JSON in '${name}'`);
	}
	if (
		!value ||
		(shape === 'array' ? !Array.isArray(value) : typeof value !== 'object' || Array.isArray(value))
	) {
		throw new NodeOperationError(this.getNode(), `'${name}' must be a JSON ${shape}`);
	}
	return value as IDataObject | IDataObject[];
}

export function futureDate(this: IExecuteFunctions, value: string, index: number): string {
	// The API resolves unzoned dates using the workspace; never apply the n8n host timezone.
	if (/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?)?$/.test(value)) {
		const utc = Date.parse(`${value.includes('T') ? value : `${value}T00:00:00`}Z`);
		// Reject dates that are past in every timezone; the API checks the workspace-specific boundary.
		if (Number.isFinite(utc) && utc > Date.now() - 24 * 60 * 60 * 1000) return value;
		throw new NodeOperationError(this.getNode(), 'Choose a future publish date', {
			itemIndex: index,
		});
	}
	const date = new Date(value);
	if (!value || !Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) {
		throw new NodeOperationError(this.getNode(), 'Choose a future publish date', {
			itemIndex: index,
		});
	}
	return date.toISOString();
}

export async function listPages(
	this: IExecuteFunctions,
	path: string,
	field: string,
	qs: IDataObject,
	returnAll: boolean,
	limit: number,
): Promise<IDataObject[]> {
	if (!Number.isInteger(limit) || limit < 1) throw new Error('Limit must be a positive integer');
	const items: IDataObject[] = [];
	const cursors = new Set<string>();
	let cursor: string | undefined;
	do {
		const response = await dopostRequest.call(this, 'GET', path, {
			...qs,
			limit: returnAll ? 100 : Math.min(100, limit - items.length),
			...(cursor ? { cursor } : {}),
		});
		items.push(...arrayResponse.call(this, response, field));
		if (response.hasMore !== true || (!returnAll && items.length >= limit)) break;
		const next = response.nextCursor;
		if (typeof next !== 'string' || !next || cursors.has(next)) {
			throw new NodeOperationError(this.getNode(), 'Dopost returned an invalid pagination cursor');
		}
		cursors.add(next);
		cursor = next;
	} while (cursor !== undefined);
	return returnAll ? items : items.slice(0, limit);
}

export function simplifyPost(post: IDataObject): IDataObject {
	const { id, status, platform, text, media, account, workspace, schedule, postUrl, jobId } = post;
	return {
		id,
		status,
		platform,
		text,
		media,
		account,
		workspace,
		schedule,
		...(postUrl === undefined ? {} : { postUrl }),
		jobId,
	};
}

export async function publicDownloadRequest(
	this: IExecuteFunctions,
	body: IDataObject,
): Promise<IDataObject> {
	try {
		return (await this.helpers.httpRequest({
			method: 'POST',
			url: 'https://dopost.co/api/v1/public/social-media/downloads',
			body,
			json: true,
			disableFollowRedirect: true,
			timeout: 30000,
		})) as IDataObject;
	} catch (error) {
		throw new NodeApiError(this.getNode(), error as JsonObject);
	}
}
