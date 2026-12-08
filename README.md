# Dopost for n8n

Manage your social accounts, schedule and publish posts, and read analytics
from your n8n workflows. This community node connects to the Dopost API.

See the [n8n integration guide](https://dopost.co/docs/api/n8n) for connection
steps and a publishing workflow, or read it in
[Spanish](https://dopost.co/es/docs/api/n8n).

Requires n8n **2.42.4 or newer** and a Dopost Creator, Pro, Growth or Agency account with API
access. A connected social account is required for publishing. Build and
development tooling use Node.js 24 or newer.

## Installation

On self-hosted n8n, go to **Settings → Community Nodes → Install** and enter
`@dopost/n8n-nodes-dopost`. The package is available on
[npm](https://www.npmjs.com/package/@dopost/n8n-nodes-dopost). Installation
through the n8n Cloud node panel requires n8n verification.

See [installing community nodes](https://docs.n8n.io/integrations/community-nodes/installation-and-management/gui-installation).

## Credentials

### OAuth2 (recommended)

Select **Dopost OAuth2 API**, then connect your account. n8n discovers the
Dopost authorization server, registers its own public client, uses S256 PKCE,
and stores and refreshes tokens. Sign in to Dopost and review the permissions
on the consent screen. You do not need to create a client secret.

Use an HTTPS n8n callback URL, or HTTP on localhost for local development.
OAuth requires n8n 2.42.4 or newer, including its dynamic registration and
resource-aware token refresh support. The existing Dopost OAuth resource is
`https://mcp.dopost.co/mcp`; authenticated operations use the Dopost REST API.

### API key

Create a key in Dopost's API settings and paste it into **Dopost API**. Enable
`social:accounts` for discovery and credential testing, plus the scopes for
the operations you need:

| Operation                           | Scope              |
| ----------------------------------- | ------------------ |
| List accounts or workspaces         | `social:accounts`  |
| Create, publish, or schedule a post | `posts:create`     |
| Get or list posts                   | `posts:read`       |
| Reschedule a post                   | `posts:reschedule` |
| Delete a post                       | `posts:delete`     |
| Get analytics overview              | `analytics:read`   |

API keys are scoped to their workspace. OAuth access follows the workspaces
and permissions granted in Dopost. n8n encrypts credentials; never put keys
or access tokens into workflow parameters.

## Operations

- **Account → Get Many:** list active social accounts, optionally filtered by
  workspace, platform, or username search.
- **Workspace → Get Many:** list accessible workspaces.
- **Post → Create** publishes immediately, schedules a future post, or saves a draft.
  Choose one account or a group of up to 20 accounts in the same workspace.
  Group items can override shared text, media, platform options, replies, and threads.
- **Post → Get / Get Many:** check publishing status or list posts, with
  cursor pagination and an optional status filter.
- **Post → Reschedule:** change the publication date of a pending post.
- **Post → Delete:** delete a draft or pending post and cancel its schedule.
  This does not remove an already published post from a social network.
- **Analytics** offers overview, Google Business search terms, post performance,
  content insights, and audience breakdowns. Select a workspace for workspace-level
  queries when you have access to more than one.
- **Recurring Post** creates, lists, and updates automatic publishing series.
- **X Community** lists, adds, and removes saved Communities for an X account.
  In **Post → Create**, pass a saved `communityName` or a `communityId` in Platform Options.
- **Platform → Get Limits** returns the publishing limits for a platform.
- **Media** uploads input binary data, lists uploaded files, and deletes files by ID.
  Choose **Media Library** or **Post Attachment** when uploading.
- **Download** lists available formats or prepares a temporary MP4 or MP3 URL
  for public YouTube, Instagram, and TikTok media. No Dopost credentials are required.

Accounts and workspaces can be selected from a searchable list or entered
by ID. List operations return one n8n item per result and preserve input item
links. Analytics returns the API result with its metrics, metadata, and pagination when available.
For post queries, choose simplified output, the complete response, or selected
fields (always including the post ID). The node can also be used as an AI tool.

## Example workflow

1. Add a **Manual Trigger** and a **dopost** node.
2. Select **Account → Get Many** and connect your Dopost credential.
3. Run it and choose the intended account in another dopost node using
   **Post → Create**.
4. Set **Publishing Mode** to **Schedule**, choose a future date, and enter
   the text. Running this step creates a real scheduled post.
5. Use the returned `postId` with **Post → Get** to check the result.

Media accepts URLs or objects, for example:

```json
[{ "url": "https://example.com/image.jpg", "type": "image/jpeg", "alt": "An image description" }]
```

Thread accepts additional posts, for example:

```json
[{ "text": "Second post in the thread" }]
```

Threads are supported by X, Threads, and Mastodon; replies by X and Threads.
Platform-specific fields and media limits still apply. See the
[Dopost API documentation](https://dopost.co/docs/api).

## Limitations and errors

Creation returns `processing` for immediate posts, `scheduled` for future
posts, or `draft` for saved drafts. Publication is confirmed when the post reaches
`PUBLISHED`. Check **Post → Get** using the individual `postId`.
Re-running Create can create duplicate posts.

External post attachments must use public HTTPS URLs. Dopost imports them into
its storage before accepting the post for publishing or scheduling, outside
the Media library quota. Paid-plan post
attachments allow up to 500 MB, subject to smaller platform limits. Size and
format are checked from the actual bytes. An HTTP `413` indicates oversized
media. An HTTP `415` indicates an invalid or unsupported file. Publication,
recurring post writes, and media uploads can take up to five minutes per request.
The node surfaces API errors and leaves retries to the workflow.

To upload a local file, read it into an n8n binary field in a preceding node.
**Media → Upload** requests a temporary storage URL, uploads the binary file,
and returns its public URL after Dopost verifies the upload. Analytics
availability and history depend on the plan and social platform.

The API rate limit is 60 requests per minute per credential. Large paginated
queries may reach that limit. For 429 errors, wait before retrying. For 401,
reconnect OAuth or replace the key; for 403, check permissions and API plan
access. Automatic workflow retries on publishing operations can create duplicates.

## Development

```bash
npm ci
npm run lint
npm test
npm run dev
```

The package was scaffolded with the official `@n8n/node-cli` tool. It uses
programmatic execution to normalize per-item publishing payloads, paginate
post cursors, and send OAuth tokens in Dopost's `x-api-key` header through
n8n's authenticated HTTP helper, including after token refresh.

With the pinned CLI version, `npm run dev` starts n8n through `npx` and watches
the node source. The first run needs network access to install n8n; keep the
terminal open and use the editor URL printed when startup finishes. Use
`npm run dev -- --external-n8n` to watch builds without starting n8n; an existing
instance must be configured separately to load those builds.
Offline tests do not make requests to Dopost or publish posts.

## License

[MIT](LICENSE). Use of the Dopost service is subject to its
[terms](https://dopost.co/terms) and [privacy policy](https://dopost.co/privacy).

## Google Business and workspace dates

Connect verified locations in dopost first and use the returned accountId.
Unzoned dates use the workspace timezone; explicit Z/offset dates retain their
instant. Publishing supports standard updates, events, offers and gallery media.
Events/offers may omit text/media; PROFILE/COVER require photos and gallery video
must be MP4. Recurring supports standard updates only. See the
[Google Business API guide](https://dopost.co/docs/api/google-business).

Overview exposes GOOGLE_BUSINESS daily Search/Maps and action metrics. Monthly
search terms preserve location identity and privacy thresholds and support
pagination. They use the existing analytics:read scope and do not call Google.

Use Analytics → Get Google Business Search Terms. Platform Options JSON accepts the examples in the guide; use the raw post output for Google options/errors.

## Automation and Bio page

- **Automation** offers templates, eligible accounts and posts, rule details, run outcomes, draft creation and editing, activation and pause. Map the group ID and matching account ID from **Post → Create** into **Automation → Find Post Targets** and check `eligible`. Pass the returned `target.id` to the rule's `scheduledPostIds`. The group ID itself is not a post target.
- **Bio Page** offers variants, design options, analytics, content edits, gallery imports, and publication. Select the public URL in the dashboard first.
- For edits and status changes, pass the latest `updatedAt` returned by a read as **Revision**. Use a stable **Idempotency Key** if n8n should be able to retry draft or variant creation.
- Enable `automations:read` and optionally `automations:write`, or `bio:read` and optionally `bio:write`. Reconnect OAuth if the scopes are missing and select the optional management permissions on the consent screen when offered. A scoped API key is also supported.
