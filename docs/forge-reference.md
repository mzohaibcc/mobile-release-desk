# Forge implementation reference (Jira, UI Kit, Node 24)

Verified 2026-12-09 against developer.atlassian.com and the published packages:
`@forge/api` 8.6.0, `@forge/kvs` 2.1.4, `@forge/resolver` 2.0.2, `@forge/bridge` 7.5.0,
`@forge/react` 12.6.1 (Image types come from `@atlaskit/forge-react-types` 2.20.0), `@forge/manifest` 13.10.0
(its JSON schema `out/schema/manifest-schema.json` is the source the CLI lints against), Forge CLI 16.1.0.
Anything marked **UNVERIFIED** isn't confirmed by official docs.

Note: in this repo `@forge/api` and `@forge/kvs` are not in `node_modules` yet, so run `npm i @forge/api @forge/kvs`.

Runtime: `app.runtime.name: nodejs24.x` is valid. The schema accepts `nodejs20.x | nodejs22.x | nodejs24.x | nodejs26.x`.

---

## 1. Web trigger (`webtrigger`)

Sources: [module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/web-trigger/),
[runtime: request/response](https://developer.atlassian.com/platform/forge/runtime-reference/web-trigger/),
[URL API](https://developer.atlassian.com/platform/forge/runtime-reference/web-trigger-api/)

### Manifest

```yaml
modules:
  webtrigger:
    - key: asc-webhook            # ^[a-zA-Z0-9_-]+$
      function: ascWebhookFn
      urlFormat: v2               # v1 (default) | v2. Use v2 for new triggers (installation-based domain)
      response:
        type: dynamic             # static | dynamic. Dynamic is the default if response is omitted
  function:
    - key: ascWebhookFn
      handler: webhook.handler
```

- `response.type: static` requires `outputs: [{ key, statusCode, contentType?, body? }]` (at most 20, body at most 1024 chars). The function then returns `{ outputKey: 'status-ok' }`.
- `response.type: dynamic` means your function returns the full response. Docs: "only `static` web triggers are eligible for the Runs on Atlassian program." Adding the app's first dynamic trigger is a **major version** change.
- Security: **the docs say web trigger URLs are unauthenticated by Forge**, so you must verify requests yourself (shared secret header, HMAC, and so on). `asUser()` does not work in web triggers, because they carry no user context.
- **UNVERIFIED / undocumented:** the 13.10.0 manifest schema also accepts `request: { authentication: hmacSharedSecret | none }`, and `webTrigger.getUrl` accepts `{ secretKeyConfig: { key, noExpiry? } }`. Neither appears in the docs, so don't rely on them.

### Handler

```js
// src/webhook.js
export const handler = async (request, context) => {
  // request: { method, path, userPath, body (string), headers: {name: string[]}, queryParameters: {name: string[]} }
  // context: { installContext: 'ari:...' , ... }
  const secret = request.headers['x-mrd-secret']?.[0];   // header names as sent; values are arrays
  if (secret !== process.env.WEBHOOK_SECRET) {
    return { statusCode: 401, headers: { 'Content-Type': ['text/plain'] }, body: 'unauthorized' };
  }
  const data = JSON.parse(request.body || '{}');
  // ...
  return {
    statusCode: 200,                                       // required
    headers: { 'Content-Type': ['application/json'] },     // values MUST be string arrays
    body: JSON.stringify({ ok: true }),                    // string
    // statusText?: string
  };
};
```

`method` is one of `'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH'` (type `WebTriggerMethod`). If the returned object doesn't match this shape, Forge sends a 500. Header-name casing isn't normalized in the documented example, so look headers up case-insensitively.

### Get the URL from app code (verified in `@forge/api` 8.6.0)

```js
import { webTrigger } from '@forge/api';
const url = await webTrigger.getUrl('asc-webhook');          // (moduleKey, forceCreate?: boolean | {forceCreate?, secretKeyConfig?})
const all = await webTrigger.queryUrls('asc-webhook');       // [{ moduleKey, url }]
await webTrigger.deleteUrl(url);
```

The URL is stable per module key, app, site, product, and environment. Call `getUrl` inside an installation context (a resolver or trigger), not at module load. The CLI alternative is `forge webtrigger create`.

Egress: receiving calls needs **no** egress permission, and `getUrl` calls Atlassian's internal GraphQL, which needs no permission either. A `dynamic` response type, however, counts as egress for Runs on Atlassian.

---

## 2. Forge KVS (`@forge/kvs`)

Sources: [KVS](https://developer.atlassian.com/platform/forge/storage-reference/kvs/),
[query](https://developer.atlassian.com/platform/forge/storage-reference/kvs-api-query/),
[secrets](https://developer.atlassian.com/platform/forge/storage-reference/kvs-api-secret/),
[limits](https://developer.atlassian.com/platform/forge/limits-kvs-ce/)

**Scope required:** `storage:app` (stated explicitly in the docs).

```js
import { kvs, WhereConditions } from '@forge/kvs';

await kvs.set('app#123', { name: 'Foo' });                           // set(key, value, options?)
await kvs.set('lock#123', true, { ttl: { value: 10, unit: 'MINUTES' }, keyPolicy: 'FAIL_IF_EXISTS' });
const v = await kvs.get('app#123');                                  // value | undefined (strongly consistent)
await kvs.delete('app#123');

// Prefix query + cursor pagination (eventually consistent)
async function listByPrefix(prefix) {
  const out = []; let cursor;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
    if (cursor) q = q.cursor(cursor);
    const { results, nextCursor } = await q.getMany();   // results: [{ key, value }]
    out.push(...results); cursor = nextCursor;
  } while (cursor);
  return out;
}

// Secrets (encrypted, not queryable)
await kvs.setSecret('asc:privateKey', pem);
const pem2 = await kvs.getSecret('asc:privateKey');
await kvs.deleteSecret('asc:privateKey');
```

- The only key condition is `beginsWith`, applied once per query. `startsWith` belongs to legacy storage, not this package. The default page size is 10. The docs text says the maximum is 100, but a code comment on the same page says 20, so treat 20 as the safe maximum. Don't persist cursors.
- Other methods (from the types): `batchGet/batchSet/batchDelete`, `transact()`, `entity(name)` (Custom Entity Store), and `getOne()`.
- Limits: keys up to **500** chars and must match `/^(?!\s+$)[a-zA-Z0-9:._\s-#]+$/`, so **no `/`**. Use `#` or `:` as separators. Values are any JSON except `null`, up to **240 KiB** (limits page), but the secret page says **128 KiB** for set and setSecret, so design for 128 KiB or less. Object depth is at most 31.

---

## 3. Jira REST from the backend

Sources: [requestJira and route](https://developer.atlassian.com/platform/forge/apis-reference/fetch-api-product.requestjira/),
scopes taken from Jira's OpenAPI spec `https://dac-static.atlassian.com/cloud/jira/platform/swagger-v3.v3.json`
([REST v3 docs](https://developer.atlassian.com/cloud/jira/platform/rest/v3/intro/))

```js
import api, { route } from '@forge/api';

const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=${'summary,status'}`);
if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
const issue = await res.json();

// POST with JSON
await api.asUser().requestJira(route`/rest/api/3/issue`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
  body: JSON.stringify({ fields: { project: { key: 'MOB' }, issuetype: { id: '10001' }, summary: 'Crash in 2.3' } }),
});
```

- `route` is required. It encodes interpolations and blocks path traversal. `URLSearchParams` and nested `route` values may be interpolated. The escape hatch is `assumeTrustedRoute(str)`.
- `asApp()` acts as the app user. `asUser()` acts as the current user and only works in user-invoked contexts (UI resolvers, Rovo actions), not in web or scheduled triggers. `asUser(accountId)` requires `allowImpersonation: true` on the scope (map form, see section 6).
- `RequestInit.body` type is `ArrayBuffer | string | URLSearchParams` (from the `@forge/api` types).

| Operation | Endpoint | Classic scope | Granular scopes (Beta) |
|---|---|---|---|
| Create issue | `POST /rest/api/3/issue` | `write:jira-work` | write:issue:jira, write:comment:jira, write:comment.property:jira, write:attachment:jira, read:issue:jira |
| Edit issue | `PUT /rest/api/3/issue/{key}` | `write:jira-work` | write:issue:jira |
| JQL search (new) | `POST /rest/api/3/search/jql` (or GET) | `read:jira-work` | read:issue-details:jira, read:field.default-value:jira, read:field.option:jira, read:field:jira, read:group:jira |
| Get issue | `GET /rest/api/3/issue/{key}` | `read:jira-work` | read:issue-meta:jira, read:issue-security-level:jira, read:issue.vote:jira, read:issue.changelog:jira, read:avatar:jira, read:issue:jira, read:status:jira, read:user:jira, read:field-configuration:jira |
| Add comment | `POST /rest/api/3/issue/{key}/comment` | `write:jira-work` | read:comment:jira, read:comment.property:jira, read:group:jira, read:project:jira, read:project-role:jira, read:user:jira, write:comment:jira, read:avatar:jira |
| Create version | `POST /rest/api/3/version` | `manage:jira-project` | write:project-version:jira, read:project-version:jira |
| Update version | `PUT /rest/api/3/version/{id}` | `manage:jira-project` | write:project-version:jira, read:project-version:jira |
| List project versions | `GET /rest/api/3/project/{key}/versions` | `read:jira-work` | read:project-version:jira |
| Project issue types | `GET /rest/api/3/issue/createmeta/{projectIdOrKey}/issuetypes` | `read:jira-work` | read:issue-meta:jira, read:avatar:jira, read:field-configuration:jira |
| (alt) Issue types for project | `GET /rest/api/3/issuetype/project?projectId=` (flagged experimental) | `read:jira-work` | read:issue-type:jira, … |
| Set issue property | `PUT /rest/api/3/issue/{key}/properties/{prop}` | `write:jira-work` | write:issue.property:jira |
| Get issue property | `GET /rest/api/3/issue/{key}/properties/{prop}` | `read:jira-work` | read:issue.property:jira |
| Add attachment | `POST /rest/api/3/issue/{key}/attachments` | `write:jira-work` | read:user:jira, write:attachment:jira, read:attachment:jira, read:avatar:jira |

**Classic set for this app:** `read:jira-work`, `write:jira-work`, `manage:jira-project`, `storage:app`.
Creating or updating versions as `asUser()` also requires the user to be a project admin, because the endpoint is `PROJECT_ADMIN` level.

### Search with `/search/jql` (token pagination)

```js
let nextPageToken; const issues = [];
do {
  const r = await api.asApp().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ jql, fields: ['summary', 'status'], maxResults: 100, ...(nextPageToken && { nextPageToken }) }),
  });
  const j = await r.json();            // { issues, nextPageToken?, isLast }
  issues.push(...j.issues); nextPageToken = j.nextPageToken;
} while (nextPageToken);
```

The body accepts `jql, fields, fieldsByKeys, expand (comma string), properties, maxResults (default 50), nextPageToken, reconcileIssues, includeArchivedProjects`.
Results are eventually consistent. Pass `reconcileIssues: [ids]` to get read-after-write.

### Issue entity properties and JQL

A property value must be JSON, at most 32 KB (32768 bytes), and the key at most 255 bytes ([guide](https://developer.atlassian.com/cloud/jira/platform/jira-entity-properties/)).
To make a property searchable in JQL, you **must** index it with `jira:entityProperty` ([module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-entity-property/)):

```yaml
modules:
  jira:entityProperty:
    - key: mrd-release-index
      entityType: issue                 # issue | project | user (default issue)
      propertyKey: mrd-release
      values:                           # max 100 values across all entityProperty modules
        - path: buildNumber             # dot-path into the JSON
          type: string                  # number | string | text | user | date
          searchAlias: mrdBuild         # optional JQL alias ^[a-zA-Z0-9._-]+$
```

The JQL looks like `issue.property[mrd-release].buildNumber = "123"` (or `mrdBuild = "123"` via the alias). For `text` use `~`, and for `number` or `date` use ranges.

### Attachments from the backend: probably possible, not officially documented (UNVERIFIED)

The endpoint requires `multipart/form-data`, the part name **`file`**, and the header **`X-Atlassian-Token: no-check`**.
No Forge doc covers this. Community threads report errors when passing `FormData` or streams through `requestJira`
([example](https://community.developer.atlassian.com/t/forge-upload-attachment-to-jira-issue-producing-400-status-code/96885)).
The approach that fits the typed `body` best is to build the multipart body yourself:

```js
const boundary = `----mrd${Date.now().toString(16)}`;
const buf = Buffer.concat([
  Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`),
  Buffer.from(bytes),
  Buffer.from(`\r\n--${boundary}--\r\n`),
]);
await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/attachments`, {
  method: 'POST',
  headers: { 'X-Atlassian-Token': 'no-check', 'Content-Type': `multipart/form-data; boundary=${boundary}`, Accept: 'application/json' },
  body: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),   // ArrayBuffer
});
```

Test this on a dev site before relying on it.

---

## 4. UI Kit: `jira:adminPage`, `jira:issuePanel`, resolver, bridge, Image

Sources: [adminPage](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-admin-page/),
[issuePanel](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-panel/),
[resolver](https://developer.atlassian.com/platform/forge/runtime-reference/custom-ui-resolver/),
[invoke](https://developer.atlassian.com/platform/forge/apis-reference/ui-api-bridge/invoke/),
[useProductContext](https://developer.atlassian.com/platform/forge/ui-kit/hooks/use-product-context/),
[Image](https://developer.atlassian.com/platform/forge/ui-kit/components/image/)

```yaml
modules:
  jira:adminPage:
    - key: mrd-admin
      resource: admin-ui
      render: native              # required for UI Kit
      resolver:
        function: resolver        # or { endpoint: ... } for Forge Remote
      title: Mobile Release Desk  # required
      # icon: optional; useAsConfig: true / useAsGetStarted: true create a Manage Apps button
      # (only one plain entry + one config/get-started entry allowed; pages/sections are Custom UI only)
  jira:issuePanel:
    - key: mrd-issue-panel
      resource: panel-ui
      render: native
      resolver:
        function: resolver
      title: Release status       # required
      icon: https://example.com/icon.svg   # required (absolute URL or resource-relative path)
      # allowMultiple, viewportSize (small|medium|large|xlarge), displayConditions: optional
  function:
    - key: resolver
      handler: resolver.handler
resources:
  - key: admin-ui
    path: src/frontend/admin.jsx
  - key: panel-ui
    path: src/frontend/panel.jsx
```

The issue panel only appears in the new issue view, and its button is shown only to users who can edit the issue.

Backend resolver:

```js
// src/resolver.js
import Resolver from '@forge/resolver';
const resolver = new Resolver();
resolver.define('getStatus', async ({ payload, context }) => {
  // context.extension.issue.key on issue panels; context.accountId = current user
  const issueKey = context.extension?.issue?.key ?? payload.issueKey;
  return { issueKey };                       // must be JSON-serializable
});
export const handler = resolver.getDefinitions();
```

Frontend (UI Kit):

```jsx
import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Text, Image, useProductContext } from '@forge/react';
import { invoke, view } from '@forge/bridge';

const App = () => {
  const context = useProductContext();               // undefined while loading
  const issueKey = context?.extension?.issue?.key;   // also: issue.id, issue.type, project.key, project.id
  const [data, setData] = useState();
  useEffect(() => { if (issueKey) invoke('getStatus', { issueKey }).then(setData); }, [issueKey]);
  // Alternative: const ctx = await view.getContext();
  return (<>
    <Text>{issueKey}</Text>
    <Image src="https://is1-ssl.mzstatic.com/image/thumb/.../300x650bb.png" alt="Screenshot" width={150} />
  </>);
};
ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
```

- `invoke(functionKey, payload?)` returns `Promise<result>`.
- `Image` props (from the types): `src` (required, remote URL or local import), `alt` (required in docs, optional in types), `size` (`xsmall|small|medium|large|xlarge`, default `xlarge`), and `width` and `height` (number = px, or `"50%"` / `"50px"` strings, which override `size`).
- **External image URLs work only if they're listed in `permissions.external.images`** (see section 6).

---

## 5. Rovo: `action`, `rovo:agent`, `rovo:mcp`, `app.rovo`

Sources: [action](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/),
[rovo:agent](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent/),
[rovo:mcp](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/),
[app.rovo](https://developer.atlassian.com/platform/forge/manifest-reference/#rovo),
[rovo:skill](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-skill/),
[MCP Jira tutorial](https://developer.atlassian.com/platform/forge/read-jira-issues-with-a-rovo-mcp-tool/)

### `action`

```yaml
modules:
  action:
    - key: get-release-status          # ^[a-zA-Z0-9_-]+$ ; keep < 64 chars if exposed via rovo:mcp
      name: Get release status
      function: getReleaseStatus       # or endpoint: (Forge Remote)
      actionVerb: GET                  # GET | CREATE | UPDATE | DELETE | TRIGGER
      description: >                   # required, max 255 chars (schema); the LLM uses it to choose
        Returns App Store review/release status for a Jira release version.
      inputs:                          # map, max 10 inputs (schema)
        versionName:
          title: Version name          # required
          type: string                 # string | integer | number | boolean
          required: true               # docs mark it mandatory
          description: The Jira fix version, e.g. 2.3.0   # required
  function:
    - key: getReleaseStatus
      handler: rovo.getReleaseStatus
```

- Automation-triggered agents won't call actions whose verb is CREATE, UPDATE, DELETE, or TRIGGER.
- Actions can handle at most 5 MB of data.
- The schema also allows `outputs` and `outputContext`, plus a `presentation`/`config` variant. You don't need them.

Handler:

```js
// src/rovo.js
import api, { route } from '@forge/api';
export async function getReleaseStatus(payload, context) {
  // payload = { versionName: '2.3.0', context: { cloudId, moduleKey, jira?: { url, resourceType, issueKey, issueId, issueType, issueTypeId, projectKey, projectId } } }
  // context.accountId = invoking user. Inputs come from the LLM, so never trust them for authorization.
  const issueKey = payload.context?.jira?.issueKey;   // present only when invoked from an issue view
  const r = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary`);
  return `Version ${payload.versionName}: ...`;        // any string or JSON object
}
```

### `rovo:agent` (schema: `additionalProperties: false`)

```yaml
modules:
  rovo:agent:
    - key: release-agent
      name: Release Desk Agent          # required, max 30 chars
      description: Answers release questions   # optional, max 255
      icon: resource:agent-res;icon.svg  # optional
      prompt: resource:agent-res;prompts/agent.txt   # required; inline string or resource path
      conversationStarters:             # optional, each max 85 chars, unique
        - What's the review status of 2.3.0?
      actions: [get-release-status]     # optional, action keys
      skills: [triage-crash]            # optional, rovo:skill keys (Preview)
      followUpPrompt: Suggest next release steps   # SINGULAR "followUpPrompt" (not followUpPrompts)
resources:
  - key: agent-res
    path: resource/agent
```

### `rovo:mcp` (Preview; one per app; `additionalProperties: false`)

```yaml
modules:
  rovo:mcp:
    - key: release-mcp
      name: Release Desk MCP            # required, max 30 chars
      tools:                            # required, 1–50 action keys, each < 64 chars, unique
        - get-release-status
```

- There is **no `description` field**, so the schema rejects one. Tools reference `action` module keys.
- External clients connect to `https://mcp.atlassian.com/forge/<appId-uuid>` over OAuth 2.1, after an admin enables it under Admin > Apps > Sites > Connected apps.
- Tools run with the invoking user's permissions, so use `asUser()` in handlers, as the official tutorial does.

### `app.rovo` (required from **5 January 2027** for apps with `rovo:mcp` or `rovo:skill`)

From the manifest reference: "Starting January 5, 2027, apps that define a `rovo:mcp` module must also define `app.rovo` metadata… to prevent future deployments from being blocked." The skill page has the same rule and adds that skill names must be 55 characters or fewer.

| Field | Type | Required | Constraint |
|---|---|---|---|
| `tag` | string | yes | at most 8 chars; prefixed to skill names (`<tag>-<skill>`) |
| `description` | string | yes | at most 100 chars |
| `keywords` | string[] | yes | **combined** length at most 50 chars |

```yaml
app:
  id: ari:cloud:ecosystem::app/<uuid>
  runtime:
    name: nodejs24.x
  rovo:
    tag: mrd
    description: App Store Connect release tracking and crash triage for Jira
    keywords:
      - app-store
      - releases
      - testflight
```

MCP tools may be grouped under a discovery tool named something like `discover_mrd_app_store_releases_testflight`.
**Caveat:** `@forge/manifest` 13.10.0 and 13.11.0-next.3 do **not** yet define `app.rovo` in their schema. It is documented but may not lint locally yet, so check `forge lint` with CLI 16.1.0 (UNVERIFIED either way).

---

## 6. `permissions`

Sources: [permissions](https://developer.atlassian.com/platform/forge/manifest-reference/permissions/),
[egress](https://developer.atlassian.com/platform/forge/runtime-egress-permissions/),
[Runs on Atlassian](https://developer.atlassian.com/platform/forge/runs-on-atlassian/),
Apple [image assets](https://developer.apple.com/documentation/appstoreconnectapi/uploading-and-managing-image-assets)

```yaml
permissions:
  scopes:
    - storage:app
    - read:jira-work
    - write:jira-work
    - manage:jira-project
  external:
    fetch:
      backend:
        - api.appstoreconnect.apple.com          # bare domain or https URL; all paths allowed
    images:
      - address: "*.mzstatic.com"                # Apple image CDN (templateUrl host, e.g. is1.mzstatic.com)
```

- **Scopes:** list form as above, or map form for offline impersonation: `write:jira-work: { allowImpersonation: true }`. Use `scopes: []` if you need none. Changing scopes requires `forge install --upgrade`.
- **Domain formats:** `https://host`, `host`, `*.example.com` (all nested subdomains, **not** the parent; add the parent separately if needed), or `*`. Validation regex: `^(\*\.)?[.a-zA-Z0-9_\-\/:~#%]+$`. Entries can be strings or `{ address, category?: analytics, inScopeEUD? }`, and `fetch.backend` and `fetch.client` also accept `{ remote: <key> }`.
- **Apple CDN:** Apple's example `templateUrl` is `https://is1.mzstatic.com/image/thumb/.../{w}x{h}bb.{f}`. Fill in `{w}`, `{h}`, and `{f}` (for example `300x650bb.png`). Host numbers and `-ssl` variants differ, so use `*.mzstatic.com`. Apple's same page calls the old `appScreenshots` upload flow "deprecated" in favor of the App Asset Library.
- **Runs on Atlassian:** an app is eligible only if it egresses nothing except analytics without in-scope end-user data. `fetch.backend: api.appstoreconnect.apple.com` (not analytics) plus a `dynamic` web trigger make this app **ineligible**. That's expected for this design. Docs say any `external.*` permission "may" make an app ineligible, so check with `forge eligibility`.

---

## 7. Scheduled trigger (`scheduledTrigger`)

Source: [module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/scheduled-trigger/)

```yaml
modules:
  scheduledTrigger:
    - key: asc-poll
      function: ascPollFn
      interval: hour          # fiveMinute | hour | day | week (only these four)
      filter:                 # optional
        appIsLicensed: true   # required if filter present
  function:
    - key: ascPollFn
      handler: poll.run
      timeoutSeconds: 300     # optional, 1–900 (default 55s for scheduled triggers)
```

```js
export const run = async ({ context }) => { /* no user context: use asApp(); return value ignored; errors not retried */ };
```

An app can declare at most 5 scheduled triggers. The first run comes about 5 minutes after deploy. Runs are spread across installations within the interval, and duplicates are possible, so make the handler idempotent (for example, a KVS lock with `keyPolicy: 'FAIL_IF_EXISTS'` and a TTL). Any change to the scheduledTrigger modules resets all schedules.
