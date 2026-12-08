import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { Dopost } = require('../dist/nodes/Dopost/Dopost.node.js');
const { DopostApi } = require('../dist/credentials/DopostApi.credentials.js');
const { DopostOAuth2Api } = require('../dist/credentials/DopostOAuth2Api.credentials.js');
const node = new Dopost();

function fixture(parameters, responses = [], { count = 1, continueOnFail = false, binary } = {}) {
	const requests = [];
	const context = {
		getInputData: () => Array.from({ length: count }, () => ({ json: {} })),
		getNode: () => ({
			name: 'Dopost',
			type: '@dopost/n8n-nodes-dopost.dopost',
			typeVersion: 1,
			parameters: {},
			position: [0, 0],
		}),
		continueOnFail: () => continueOnFail,
		getNodeParameter(name, index, fallback, options) {
			const item = Array.isArray(parameters) ? parameters[index] : parameters;
			const defaults = {
				authentication: 'apiKey',
				returnAll: false,
				limit: 50,
				output: 'raw',
				workspaceId: '',
				text: '',
				mediaJson: '[]',
				platformOptionsJson: '{}',
				filters: {},
				analyticsOptions: {},
				additionalFields: {},
			};
			const value = item[name] ?? defaults[name] ?? fallback;
			return options?.extractValue && value && typeof value === 'object' ? value.value : value;
		},
		helpers: {
			assertBinaryData(index, property) {
				assert.equal(index, 0);
				assert.equal(property, 'attachment');
				assert.ok(binary, 'Expected binary input');
				return { fileName: 'photo.png', mimeType: 'image/png' };
			},
			async getBinaryDataBuffer(index, property) {
				assert.equal(index, 0);
				assert.equal(property, 'attachment');
				return binary;
			},
			async httpRequest(request) {
				requests.push({ request });
				const response = responses.shift();
				if (response instanceof Error) throw response;
				assert.ok(response, 'Unexpected extra HTTP request');
				return response;
			},
			async httpRequestWithAuthentication(credential, request, options) {
				requests.push({ credential, request, options });
				assert.match(request.url, /^https:\/\/dopost\.co\/api\/v1\//);
				const response = responses.shift();
				if (response instanceof Error) throw response;
				assert.ok(response, 'Unexpected extra HTTP request');
				return response;
			},
		},
	};
	return { context, requests, execute: () => node.execute.call(context) };
}

test('API key is encrypted, sent as x-api-key, and tested on an authenticated endpoint', () => {
	const credential = new DopostApi();
	assert.equal(credential.properties[0].typeOptions.password, true);
	assert.equal(credential.authenticate.properties.headers['x-api-key'], '={{$credentials.apiKey}}');
	assert.equal(credential.test.request.url, '/api/v1/workspaces');
});

test('OAuth uses n8n dynamic registration and binds token exchange and refresh to the Dopost resource', async () => {
	const credential = new DopostOAuth2Api();
	assert.deepEqual(credential.extends, ['oAuth2Api']);
	const defaults = Object.fromEntries(
		credential.properties.map(({ name, default: value }) => [name, value]),
	);
	assert.equal(defaults.useDynamicClientRegistration, true);
	assert.equal(defaults.serverUrl, 'https://mcp.dopost.co/mcp');
	assert.equal(defaults.resourceUrl, defaults.serverUrl);
	const f = fixture({ resource: 'workspace', operation: 'getMany', authentication: 'oAuth2' }, [
		{ workspaces: [{ id: 'w1' }] },
	]);
	await f.execute();
	assert.equal(f.requests[0].credential, 'dopostOAuth2Api');
	assert.equal(f.requests[0].options.oauth2.keyToIncludeInAccessTokenHeader, 'x-api-key');
});

test('account filters and workspace selection are passed to the API; each account is linked to its input', async () => {
	const f = fixture(
		{
			resource: 'account',
			operation: 'getMany',
			workspaceId: { mode: 'list', value: 'w1' },
			filters: { platform: 'X', query: 'alice' },
			limit: 1,
		},
		[{ accounts: [{ id: 'a1' }, { id: 'a2' }] }],
	);
	assert.deepEqual(await f.execute(), [[{ json: { id: 'a1' }, pairedItem: { item: 0 } }]]);
	assert.deepEqual(f.requests[0].request.qs, { workspaceId: 'w1', platform: 'X', query: 'alice' });
});

test('Get Many posts follows cursors, respects limits above one page, and keeps filters', async () => {
	const f = fixture(
		{ resource: 'post', operation: 'getMany', limit: 101, filters: { status: 'PENDING' } },
		[
			{
				posts: Array.from({ length: 100 }, (_, i) => ({ id: `p${i}` })),
				hasMore: true,
				nextCursor: 'p99',
			},
			{ posts: [{ id: 'p100' }], hasMore: true, nextCursor: 'p100' },
		],
	);
	const [result] = await f.execute();
	assert.equal(result.length, 101);
	assert.deepEqual(
		f.requests.map(({ request }) => request.qs),
		[
			{ status: 'PENDING', limit: 100 },
			{ status: 'PENDING', limit: 1, cursor: 'p99' },
		],
	);
});

test('Return All stops on the final page and ignores a hidden limit', async () => {
	const f = fixture({ resource: 'post', operation: 'getMany', returnAll: true, limit: 0 }, [
		{ posts: [{ id: 'p1' }], hasMore: true, nextCursor: 'p1' },
		{ posts: [{ id: 'p2' }], hasMore: false, nextCursor: null },
	]);
	assert.equal((await f.execute())[0].length, 2);
	assert.equal(f.requests[1].request.qs.cursor, 'p1');
});

test('invalid or repeated cursors fail instead of looping forever', async () => {
	for (const nextCursor of [null, '', 'p1']) {
		const f = fixture({ resource: 'post', operation: 'getMany', returnAll: true }, [
			{ posts: [{ id: 'p1' }], hasMore: true, nextCursor: 'p1' },
			{ posts: [], hasMore: true, nextCursor },
		]);
		await assert.rejects(f.execute(), /pagination cursor/);
		assert.equal(f.requests.length, 2);
	}
});

test('Create schedules using the selected account and returns the asynchronous acceptance unchanged', async () => {
	const publishAt = new Date(Date.now() + 86400000).toISOString();
	const accepted = { postId: 'p1', jobId: 'j1', status: 'scheduled', success: true };
	const f = fixture(
		{
			resource: 'post',
			operation: 'create',
			accountId: { mode: 'id', value: 'a1' },
			text: 'Hello',
			publishingMode: 'schedule',
			publishAt,
			mediaJson: '[{"url":"https://example.com/image.jpg"}]',
			platformOptionsJson: { postType: 'feed' },
			additionalFields: { replyTo: 'remote-post', thread: '[{"text":"Follow-up"}]' },
		},
		[accepted],
	);
	assert.deepEqual((await f.execute())[0][0].json, accepted);
	assert.equal(f.requests[0].request.method, 'POST');
	assert.equal(f.requests[0].request.url, 'https://dopost.co/api/v1/post/publish');
	assert.deepEqual(f.requests[0].request.body, {
		accountId: 'a1',
		text: 'Hello',
		publishAt,
		media: [{ url: 'https://example.com/image.jpg' }],
		platformOptions: { postType: 'feed' },
		replyTo: 'remote-post',
		thread: [{ text: 'Follow-up' }],
	});
});

test('Publish Immediately omits publishAt and supports media-only posts', async () => {
	const f = fixture(
		{
			resource: 'post',
			operation: 'create',
			accountId: 'a1',
			publishingMode: 'immediate',
			publishAt: 'invalid-hidden-date',
			mediaJson: '["https://example.com/image.jpg"]',
		},
		[{ status: 'processing' }],
	);
	await f.execute();
	assert.ok(!Object.hasOwn(f.requests[0].request.body, 'publishAt'));
	assert.deepEqual(f.requests[0].request.body.media, ['https://example.com/image.jpg']);
	assert.equal(f.requests[0].request.timeout, 300000);
});

test('read requests keep the short timeout while publishing allows media import', async () => {
	const f = fixture({ resource: 'post', operation: 'get', postId: 'p1' }, [{ id: 'p1' }]);
	await f.execute();
	assert.equal(f.requests[0].request.timeout, 30000);
});

test('media size and format errors stop publishing without retries or a successful item', async () => {
	for (const status of [413, 415]) {
		const upstream = Object.assign(new Error(`Media rejected (${status})`), {
			statusCode: status,
			response: {
				status,
				data: {
					error: 'Media rejected',
					errorCode: status === 413 ? 'MEDIA_TOO_LARGE' : 'MEDIA_INVALID',
				},
			},
		});
		const f = fixture(
			{
				resource: 'post',
				operation: 'create',
				accountId: 'a1',
				publishingMode: 'immediate',
				mediaJson: '["https://example.com/video.mp4"]',
			},
			[upstream],
		);
		await assert.rejects(f.execute(), (error) => {
			assert.equal(error.context.itemIndex, 0);
			return true;
		});
		assert.equal(f.requests.length, 1);
	}
});

test('invalid publishing input never sends a mutation', async () => {
	const base = {
		resource: 'post',
		operation: 'create',
		accountId: 'a1',
		text: 'Hello',
		publishingMode: 'immediate',
	};
	for (const changes of [
		{ text: ' ' },
		{ mediaJson: 'not-json' },
		{ mediaJson: '{}' },
		{ platformOptionsJson: '[]' },
		{ publishingMode: 'schedule', publishAt: '2000-01-01' },
		{ publishingMode: 'other' },
		{ accountId: '../a1' },
		{ mediaJson: JSON.stringify(Array(11).fill('https://example.com/a.jpg')) },
		{ additionalFields: { thread: '{}' } },
		{ additionalFields: { thread: 'not-json' } },
	]) {
		const f = fixture({ ...base, ...changes });
		await assert.rejects(f.execute());
		assert.equal(f.requests.length, 0);
	}
});

test('Get encodes IDs and simplify returns at most ten fields', async () => {
	const post = {
		id: 'p1',
		status: 'PENDING',
		text: 'Hello',
		createdAt: 'today',
		updatedAt: 'today',
		source: 'api',
		postUrl: null,
	};
	const f = fixture({ resource: 'post', operation: 'get', postId: 'p?#1', output: 'simplified' }, [
		post,
	]);
	const result = (await f.execute())[0][0].json;
	assert.equal(f.requests[0].request.url, 'https://dopost.co/api/v1/post/p%3F%231');
	assert.ok(Object.keys(result).length <= 10);
	assert.ok(!Object.hasOwn(result, 'createdAt'));
});

test('selected output always retains the post ID and only returns requested fields', async () => {
	const f = fixture(
		{
			resource: 'post',
			operation: 'get',
			postId: 'p1',
			output: 'selected',
			selectedFields: ['text'],
		},
		[{ id: 'p1', text: 'Hello', status: 'PENDING', source: 'api' }],
	);
	assert.deepEqual((await f.execute())[0][0].json, { id: 'p1', text: 'Hello' });
});

test('Reschedule uses PATCH and Delete returns the n8n deletion confirmation', async () => {
	const publishAt = new Date(Date.now() + 86400000).toISOString();
	const r = fixture({ resource: 'post', operation: 'reschedule', postId: 'p1', publishAt }, [
		{ id: 'p1', scheduledFor: publishAt },
	]);
	await r.execute();
	assert.equal(r.requests[0].request.method, 'PATCH');
	assert.deepEqual(r.requests[0].request.body, { publishAt });
	const d = fixture({ resource: 'post', operation: 'delete', postId: 'p1' }, [
		{ success: true, deletedPostId: 'p1' },
	]);
	assert.deepEqual((await d.execute())[0][0].json, { deleted: true });
	assert.equal(d.requests[0].request.method, 'DELETE');
	assert.equal(d.requests[0].request.url, 'https://dopost.co/api/v1/post/delete/p1');
});

test('each input item uses its own post parameters and output pairing', async () => {
	const f = fixture(
		[
			{ resource: 'post', operation: 'get', postId: 'p1' },
			{ resource: 'post', operation: 'get', postId: 'p2' },
		],
		[{ id: 'p1' }, { id: 'p2' }],
		{ count: 2 },
	);
	const [result] = await f.execute();
	assert.deepEqual(
		result.map((item) => item.pairedItem),
		[{ item: 0 }, { item: 1 }],
	);
	assert.ok(f.requests[1].request.url.endsWith('/post/p2'));
});

test('Continue On Fail preserves a failed item and processes the next item', async () => {
	const f = fixture(
		[
			{ resource: 'post', operation: 'get', postId: '../bad' },
			{ resource: 'post', operation: 'get', postId: 'p2' },
		],
		[{ id: 'p2' }],
		{ count: 2, continueOnFail: true },
	);
	const [result] = await f.execute();
	assert.match(result[0].json.error, /valid ID/);
	assert.equal(result[1].json.id, 'p2');
	assert.equal(f.requests.length, 1);
});

test('API failure is surfaced with its item index and is not retried by the node', async () => {
	const f = fixture(
		{
			resource: 'post',
			operation: 'create',
			text: 'Hello',
			accountId: 'a1',
			publishingMode: 'immediate',
		},
		[new Error('Rate limit exceeded')],
	);
	await assert.rejects(f.execute(), (error) => {
		assert.equal(error.context.itemIndex, 0);
		return true;
	});
	assert.equal(f.requests.length, 1);
});

test('analytics preserves the complete response and uses the selected workspace', async () => {
	const overview = {
		data: { reach: 100 },
		meta: { lastUpdatedAt: null, availability: 'unavailable' },
	};
	const f = fixture(
		{
			resource: 'analytics',
			operation: 'getOverview',
			workspaceId: 'w1',
			days: 7,
			analyticsOptions: { includeSeries: false, comparison: 'none' },
		},
		[overview],
	);
	assert.deepEqual((await f.execute())[0][0].json, overview);
	assert.deepEqual(f.requests[0].request.qs, {
		workspaceId: 'w1',
		days: 7,
		includeSeries: false,
		comparison: 'none',
	});
});

test('resource lists show names, account platforms, and workspace context', async () => {
	const w = fixture({}, [
		{
			workspaces: [
				{ id: 'w1', name: 'Team' },
				{ id: 'w2', name: 'Personal' },
			],
		},
	]);
	assert.deepEqual(await node.methods.listSearch.searchWorkspaces.call(w.context, 'team'), {
		results: [{ name: 'Team', value: 'w1' }],
	});
	const a = fixture({}, [
		{
			accounts: [
				{ id: 'a1', platform: 'X', platformUsername: 'alice', workspace: { name: 'Team' } },
			],
		},
	]);
	const result = await node.methods.listSearch.searchAccounts.call(a.context, 'alice');
	assert.equal(result.results[0].name, 'alice (X) — Team');
	assert.equal(a.requests[0].request.qs.query, 'alice');
});

test('malformed list responses fail clearly instead of returning empty success', async () => {
	const f = fixture({ resource: 'account', operation: 'getMany' }, [{ accounts: null }]);
	await assert.rejects(f.execute(), /unexpected 'accounts' response/);
});

test('Google Business events can omit text/media and keep workspace-local event dates', async () => {
	const f = fixture(
		{
			resource: 'post',
			operation: 'create',
			accountId: { mode: 'id', value: 'gb' },
			text: '',
			mediaJson: '[]',
			platformOptionsJson: JSON.stringify({
				postType: 'event',
				eventTitle: 'Open day',
				eventStart: '2027-01-23T10:00:00',
				eventEnd: '2027-01-23T12:00:00',
			}),
			publishingMode: 'immediate',
			additionalFields: { timezone: 'Europe/Madrid' },
		},
		[{ postId: 'p1', status: 'processing' }],
	);
	await f.execute();
	assert.equal(f.requests[0].request.body.platformOptions.eventStart, '2027-01-23T10:00:00');
	assert.equal(f.requests[0].request.body.timezone, 'Europe/Madrid');
});

test('Google Business monthly search terms forward account filters and pagination', async () => {
	const f = fixture(
		{
			resource: 'analytics',
			operation: 'getSearchTerms',
			workspaceId: { mode: 'id', value: 'w1' },
			days: 30,
			analyticsOptions: { accountId: 'gb', limit: 5, cursor: 'next' },
		},
		[{ searchTerms: [], nextCursor: null, hasMore: false }],
	);
	await f.execute();
	assert.equal(f.requests[0].request.url, 'https://dopost.co/api/v1/analytics/search-terms');
	assert.equal(f.requests[0].request.qs.cursor, 'next');
	assert.equal(f.requests[0].request.qs.accountId, 'gb');
});

test('Unzoned publishing dates reach the API without using the n8n host timezone', async () => {
	const f = fixture(
		{
			resource: 'post',
			operation: 'create',
			accountId: { mode: 'id', value: 'gb' },
			text: 'Update',
			publishingMode: 'schedule',
			publishAt: '2027-01-23T10:00:00',
		},
		[{ postId: 'p1', status: 'scheduled' }],
	);
	await f.execute();
	assert.equal(f.requests[0].request.body.publishAt, '2027-01-23T10:00:00');
});

test('Create saves a draft without requiring content or sending a hidden date', async () => {
	const accepted = { status: 'draft', postId: 'draft' };
	const f = fixture(
		{
			resource: 'post',
			operation: 'create',
			accountId: 'a1',
			publishingMode: 'draft',
			publishAt: new Date(Date.now() + 86400000).toISOString(),
		},
		[accepted],
	);
	assert.deepEqual((await f.execute())[0][0].json, accepted);
	assert.deepEqual(f.requests[0].request.body, {
		accountId: 'a1',
		draft: true,
		text: '',
		platformOptions: {},
	});
});

test('Create sends one grouped request with shared content and per-account overrides', async () => {
	const accepted = {
		status: 'processing',
		groupId: 'g1',
		posts: [{ postId: 'p1' }, { postId: 'p2' }],
	};
	const posts = [
		{ accountId: 'a1' },
		{
			accountId: 'a2',
			text: 'Override',
			media: [],
			platformOptions: { postType: 'feed' },
		},
	];
	const params = {
		resource: 'post',
		operation: 'create',
		destinations: 'group',
		publishingMode: 'immediate',
		text: 'Shared',
		mediaJson: '["https://example.com/photo.png"]',
		postsJson: JSON.stringify(posts),
	};
	const f = fixture(params, [accepted]);
	assert.deepEqual((await f.execute())[0][0].json, accepted);
	assert.equal(f.requests.length, 1);
	assert.deepEqual(f.requests[0].request.body, {
		text: 'Shared',
		media: ['https://example.com/photo.png'],
		platformOptions: {},
		posts,
	});
	const invalid = fixture({ ...params, postsJson: '[{"accountId":"a1"},{"accountId":"a1"}]' });
	await assert.rejects(invalid.execute(), /different accounts/);
	assert.equal(invalid.requests.length, 0);
});

test('group drafts resolve saved X Community names per account before sending one draft', async () => {
	const f = fixture(
		{
			resource: 'post',
			operation: 'create',
			destinations: 'group',
			publishingMode: 'draft',
			platformOptionsJson: { communityName: 'Design' },
			postsJson: [
				{ accountId: 'a1' },
				{ accountId: 'a2', platformOptions: { communityId: '200' } },
			],
		},
		[{ communities: [{ communityId: '100', name: 'design' }] }, { status: 'draft' }],
	);
	await f.execute();
	assert.match(f.requests[0].request.url, /\/social\/accounts\/a1\/x-communities$/);
	assert.deepEqual(f.requests[1].request.body, {
		text: '',
		draft: true,
		posts: [
			{ accountId: 'a1', platformOptions: { communityId: '100' } },
			{ accountId: 'a2', platformOptions: { communityId: '200' } },
		],
	});
});

test('new analytics operations return full responses and pass the selected scope and dates', async () => {
	const cases = [
		[{ operation: 'getPostPerformance', postId: 'p1' }, 'posts/p1', {}],
		[
			{
				operation: 'getPostPerformanceList',
				days: 7,
				workspaceId: 'w1',
				analyticsOptions: { cursor: 'next', limit: 10, sortBy: 'reach' },
			},
			'posts',
			{ workspaceId: 'w1', days: 7, cursor: 'next', limit: 10, sortBy: 'reach' },
		],
		[
			{
				operation: 'getContentInsights',
				days: 30,
				analyticsOptions: { startDate: '2026-01-01', endDate: '2026-01-07' },
			},
			'insights',
			{ startDate: '2026-01-01', endDate: '2026-01-07' },
		],
		[
			{
				operation: 'getAudience',
				days: 14,
				accountId: 'a1',
				analyticsOptions: { dimension: 'country' },
			},
			'audience',
			{ accountId: 'a1', days: 14, dimension: 'country' },
		],
	];
	for (const [params, path, qs] of cases) {
		const result = { meta: { asOf: 'today' } };
		const f = fixture({ resource: 'analytics', ...params }, [result]);
		assert.deepEqual((await f.execute())[0][0].json, result);
		assert.equal(f.requests[0].request.url, `https://dopost.co/api/v1/analytics/${path}`);
		assert.deepEqual(f.requests[0].request.qs, qs);
	}
});

test('recurring operations preserve cadence and update only the selected fields', async () => {
	const startsAt = new Date(Date.now() + 86400000).toISOString();
	const created = fixture(
		{
			resource: 'recurringPost',
			operation: 'create',
			accountId: 'a1',
			startsAt,
			recurrenceJson: '{"frequency":"WEEKLY","weekdays":[2]}',
			recurringOptions: { text: 'Weekly update', mediaJson: '["https://example.com/photo.png"]' },
		},
		[{ id: 'r1' }],
	);
	await created.execute();
	assert.deepEqual(created.requests[0].request.body, {
		accountId: 'a1',
		startsAt,
		recurrence: { frequency: 'WEEKLY', weekdays: [2] },
		text: 'Weekly update',
		media: ['https://example.com/photo.png'],
	});

	const updated = fixture(
		{
			resource: 'recurringPost',
			operation: 'update',
			recurringPostId: 'r1',
			startsAt,
			recurringOptions: { mediaJson: '[]' },
		},
		[{ id: 'r1' }],
	);
	await updated.execute();
	assert.equal(updated.requests[0].request.method, 'PATCH');
	assert.match(updated.requests[0].request.url, /\/recurring-post\/r1$/);
	assert.deepEqual(updated.requests[0].request.body, { startsAt, recurrence: {}, media: [] });

	const listed = fixture(
		{
			resource: 'recurringPost',
			operation: 'list',
			workspaceId: 'w1',
			recurringStatus: 'PAUSED',
		},
		[{ recurringPosts: [{ id: 'r1' }] }],
	);
	assert.deepEqual((await listed.execute())[0][0].json, { id: 'r1' });
	assert.deepEqual(listed.requests[0].request.qs, { workspaceId: 'w1', status: 'PAUSED' });
});

test('lists and manages saved X Communities and fetches platform limits', async () => {
	const cases = [
		[{ operation: 'list' }, 'GET', undefined, { communities: [{ name: 'Design' }] }],
		[{ operation: 'add', community: '100' }, 'POST', { community: '100' }, { created: true }],
		[
			{ operation: 'remove', communityLookup: 'name', communityToRemove: 'Design' },
			'DELETE',
			{ communityName: 'Design' },
			{ removed: true },
		],
	];
	for (const [params, method, body, response] of cases) {
		const f = fixture({ resource: 'xCommunity', accountId: 'a1', ...params }, [response]);
		const [items] = await f.execute();
		assert.deepEqual(items[0].json, method === 'GET' ? response.communities[0] : response);
		assert.equal(f.requests[0].request.method, method);
		assert.match(f.requests[0].request.url, /\/social\/accounts\/a1\/x-communities$/);
		assert.deepEqual(f.requests[0].request.body, body);
	}
	const limits = fixture({ resource: 'platform', operation: 'getLimits', platform: 'X' }, [
		{ platform: 'X' },
	]);
	await limits.execute();
	assert.match(limits.requests[0].request.url, /\/social\/limits\/X$/);
});

test('media operations paginate the library and delete by media ID', async () => {
	const listed = fixture(
		{
			resource: 'media',
			operation: 'list',
			workspaceId: 'w1',
			returnAll: true,
		},
		[
			{ media: [{ id: 'm1' }], hasMore: true, nextCursor: 'm1' },
			{ media: [{ id: 'm2' }], hasMore: false },
		],
	);
	assert.equal((await listed.execute())[0].length, 2);
	assert.deepEqual(listed.requests[1].request.qs, { workspaceId: 'w1', limit: 100, cursor: 'm1' });
	const deleted = fixture({ resource: 'media', operation: 'delete', mediaId: 'm1' }, [
		{ deleted: true },
	]);
	await deleted.execute();
	assert.equal(deleted.requests[0].request.method, 'DELETE');
	assert.match(deleted.requests[0].request.url, /\/media\/m1$/);
});

test('media upload sends binary without credentials and requires a verified result', async () => {
	const params = {
		resource: 'media',
		operation: 'upload',
		workspaceId: 'w1',
		binaryProperty: 'attachment',
		uploadPurpose: 'post',
	};
	const upload = {
		id: 'm1',
		uploadUrl: 'https://test.r2.cloudflarestorage.com/photo?signature=test',
		publicUrl: 'https://cdn.example.com/photo',
		contentType: 'image/png',
	};
	const binary = Buffer.from('test binary');
	const confirmed = { status: 'READY', sizeInBytes: binary.length, width: 640 };
	const f = fixture(params, [upload, {}, confirmed], { binary });
	const [items] = await f.execute();
	assert.deepEqual(f.requests[0].request.body, {
		workspaceId: 'w1',
		fileName: 'photo.png',
		contentType: 'image/png',
		sizeInBytes: binary.length,
		purpose: 'post',
	});
	assert.equal(f.requests[1].credential, undefined);
	assert.deepEqual(f.requests[1].request, {
		method: 'PUT',
		url: upload.uploadUrl,
		headers: { 'Content-Type': 'image/png' },
		body: binary,
		disableFollowRedirect: true,
		timeout: 300000,
	});
	assert.match(f.requests[2].request.url, /\/media\/m1\/finalize$/);
	assert.equal(items[0].json.publicUrl, upload.publicUrl);
	const unverified = fixture(params, [upload, {}, { status: 'PENDING' }], { binary });
	await assert.rejects(unverified.execute(), /could not verify/);
	const badDestination = fixture(params, [{ ...upload, uploadUrl: 'https://example.com/file' }], {
		binary,
	});
	await assert.rejects(badDestination.execute(), /invalid storage upload URL/);
	assert.equal(badDestination.requests.length, 1);
	const failedUpload = fixture(params, [upload, new Error('Storage unavailable')], { binary });
	await assert.rejects(failedUpload.execute(), /storage failed/);
	assert.equal(failedUpload.requests.length, 2);
});

test('download operations use the public API and select the closest requested format', async () => {
	const sourceUrl = 'https://www.youtube.com/watch?v=source';
	const response = {
		data: {
			platform: 'youtube',
			formats: [
				{ container: 'mp4', height: 480, downloadUrl: 'https://example.com/480' },
				{ container: 'mp4', height: 720, downloadUrl: 'https://example.com/720' },
			],
		},
	};
	const lookup = fixture({ resource: 'download', operation: 'getOptions', sourceUrl }, [response]);
	assert.deepEqual((await lookup.execute())[0][0].json, response);
	assert.deepEqual(lookup.requests[0].request.body, { url: sourceUrl, mode: 'both' });
	assert.equal(lookup.requests[0].credential, undefined);
	const prepared = fixture(
		{
			resource: 'download',
			operation: 'prepare',
			sourceUrl,
			downloadFormat: 'mp4',
			downloadQuality: 700,
		},
		[response],
	);
	assert.equal((await prepared.execute())[0][0].json.format.height, 720);
	assert.deepEqual(prepared.requests[0].request.body, { url: sourceUrl, mode: 'video' });
});

test('automation steps map a group to the selected local post and save a retry-safe draft', async () => {
	const groupId = '72a9ab38-6c69-4793-83d0-01bcde2e93b7';
	const target = { id: 'local-instagram-post' };
	const picker = fixture(
		{
			resource: 'automation',
			operation: 'targets',
			managementAccountId: 'instagram',
			managementGroupId: groupId,
			managementWorkspaceId: 'workspace',
		},
		[{ data: { eligible: true, target, idField: 'scheduledPostIds' } }],
	);
	const [[result]] = await picker.execute();
	assert.equal(
		picker.requests[0].request.url,
		'https://dopost.co/api/v1/automations/accounts/instagram/posts',
	);
	assert.deepEqual(picker.requests[0].request.qs, { workspaceId: 'workspace', groupId });
	assert.deepEqual(result.json.target, target);

	const rule = {
		name: 'Send the guide',
		socialAccountId: 'instagram',
		postScope: 'SPECIFIC',
		scheduledPostIds: [result.json.target.id],
		dmMessage: 'Your guide',
	};
	const save = fixture(
		{
			resource: 'automation',
			operation: 'create',
			managementWorkspaceId: 'workspace',
			managementBodyJson: JSON.stringify(rule),
			managementKey: 'workflow-step-1',
		},
		[{ data: { id: 'draft', status: 'DRAFT' } }],
	);
	assert.deepEqual((await save.execute())[0][0].json, { id: 'draft', status: 'DRAFT' });
	assert.deepEqual(save.requests[0].request.body, { rule });
	assert.equal(save.requests[0].request.headers['Idempotency-Key'], 'workflow-step-1');
});

test('publishing a Bio variant sends separate publication settings and a revision', async () => {
	const updatedAt = '2026-12-07T10:00:00.000Z';
	const publish = fixture(
		{
			resource: 'bio',
			operation: 'publication',
			managementId: 'active-variant',
			managementRevision: updatedAt,
			managementBodyJson: '{"published":true}',
		},
		[{ data: { id: 'active-variant', published: true } }],
	);
	await publish.execute();
	assert.equal(publish.requests[0].request.url, 'https://dopost.co/api/v1/bio/publication');
	assert.equal(publish.requests[0].request.method, 'PATCH');
	assert.deepEqual(publish.requests[0].request.body, {
		activeBioId: 'active-variant',
		revision: updatedAt,
		published: true,
	});
});
