# App Store Connect API + Webhooks: implementation reference

Researched 2026-12-09 from official Apple sources only:

- Apple docs, fetched as DocC JSON from `https://developer.apple.com/tutorials/data/documentation/appstoreconnectapi/<path>.json`
- Apple's OpenAPI spec, **version 4.6.1**: https://developer.apple.com/sample-code/app-store-connect/app-store-connect-openapi-specification.zip (file `openapi.oas.json`). All schemas, enums and query parameters below were taken from this file.
- WWDC25 session 324, "Automate your development process with the App Store Connect API": https://developer.apple.com/videos/play/wwdc2025/324/
- WWDC25 session 328, "What's new in App Store Connect": https://developer.apple.com/videos/play/wwdc2025/328/
- App Store Connect Help, "Manage webhooks": https://developer.apple.com/help/app-store-connect/manage-your-team/manage-webhooks

Notation: **UNVERIFIED** means no Apple source states it. **INFERRED** means a reasonable reading of Apple's material that Apple does not state outright.

---

## 0. Base URL and conventions

- Base URL: `https://api.appstoreconnect.apple.com/` (OpenAPI `servers[0].url`). Every path below starts with `/v1/...`.
- The API uses JSON:API style: `data`, `attributes`, `relationships`, `included`, `links`, `meta.paging`.
- Paged list responses look like `{ data:[], included?:[], links:{ self, first?, next? }, meta?:{ paging:{ total?, limit, nextCursor? } } }`. To get the next page, follow `links.next` as given.
- Error body: `{ errors: [{ id?, status, code, title, detail, source?, links?, meta? }] }`.
- Rate limits: every response includes the header `X-Rate-Limit: user-hour-lim:3500;user-hour-rem:500;`. The limit is per API key over a rolling hour. Going over it returns HTTP 429 with error code `RATE_LIMIT_EXCEEDED`, and Apple says actual limits vary. Source: https://developer.apple.com/documentation/appstoreconnectapi/identifying-rate-limits

---

## 1. Webhooks

Sources:
- https://developer.apple.com/documentation/appstoreconnectapi/webhook-notifications
- https://developer.apple.com/documentation/appstoreconnectapi/configuring-webhook-notifications
- https://developer.apple.com/documentation/appstoreconnectapi/webhook-events
- https://developer.apple.com/documentation/appstoreconnectapi/webhookeventtype
- https://developer.apple.com/help/app-store-connect/manage-your-team/manage-webhooks

### 1.1 Limits and roles (Help page)
- Each webhook applies to exactly **one app**. An app can have **up to ten webhooks**. You cannot move an existing webhook to a different app.
- Managing webhooks in the App Store Connect UI requires the Account Holder, Admin or App Manager role. The API docs do not say which API-key role the `/v1/webhooks` endpoints need: **UNVERIFIED** (an Admin or App Manager key is the safe choice).
- Edits take effect immediately. A webhook can be turned off (`enabled:false`) and turned back on later.

### 1.2 Endpoints

| Action | Method and path | Body | Success |
|---|---|---|---|
| Create | `POST /v1/webhooks` | `WebhookCreateRequest` | 201 `WebhookResponse` |
| Read one | `GET /v1/webhooks/{id}` (`fields[webhooks]`, `include=app`) | | 200 |
| List for an app | `GET /v1/apps/{id}/webhooks` (`fields[webhooks]`, `include=app`, `limit` up to 200) | | 200 `WebhooksResponse` |
| Modify | `PATCH /v1/webhooks/{id}` | `WebhookUpdateRequest` | 200 |
| Delete | `DELETE /v1/webhooks/{id}` | | 204 |
| Send a test ping | `POST /v1/webhookPings` | `WebhookPingCreateRequest` | 201 `WebhookPingResponse` |
| List deliveries | `GET /v1/webhooks/{id}/deliveries` (`filter[deliveryState]`=`SUCCEEDED`/`FAILED`/`PENDING`, `filter[createdDateGreaterThanOrEqualTo]`, `filter[createdDateLessThan]`, `include=event`, `fields[webhookEvents]`, `limit` up to 200) | | 200 `WebhookDeliveriesResponse` |
| Redeliver | `POST /v1/webhookDeliveries` | `WebhookDeliveryCreateRequest` | 201 |

Create and ping can return 400, 401, 403, 409, 422 or 429.

### 1.3 `Webhook` resource (type `"webhooks"`)

| Attribute | Type | Create | Update | Read |
|---|---|---|---|---|
| `name` | string | **required** | optional | yes |
| `url` | string (uri) | **required** | optional | yes |
| `secret` | string | **required** | optional | **no**, never returned |
| `eventTypes` | `WebhookEventType[]` | **required** | optional | yes |
| `enabled` | boolean | **required** | optional | yes |

Relationships: `app` (to-one `apps`, **required** on create, cannot be changed), and `deliveries` (links only).

Create request (copied from Apple's article):
```json
{
  "data": {
    "type": "webhooks",
    "attributes": {
      "enabled": true,
      "eventTypes": ["APP_STORE_VERSION_APP_VERSION_STATE_UPDATED"],
      "name": "APP_STORE_VERSION_STATE_APP_NAME",
      "secret": "my_secret_string",
      "url": "https://example.com"
    },
    "relationships": {
      "app": { "data": { "type": "apps", "id": "string" } }
    }
  }
}
```

Update request: `{ "data": { "type": "webhooks", "id": "<id>", "attributes": { /* any of enabled, eventTypes, name, secret, url */ } } }`. The update request has no relationships.

### 1.4 `WebhookEventType`: the full enum (OpenAPI 4.6.1)

| Enum value | Payload `data.type` | `relationships.instance` type | Relevant here |
|---|---|---|---|
| `BETA_FEEDBACK_SCREENSHOT_SUBMISSION_CREATED` | `betaFeedbackScreenshotSubmissionCreated` | `betaFeedbackScreenshotSubmissions` | **yes** |
| `BETA_FEEDBACK_CRASH_SUBMISSION_CREATED` | `betaFeedbackCrashSubmissionCreated` | `betaFeedbackCrashSubmissions` | **yes** |
| `BUILD_UPLOAD_STATE_UPDATED` | `buildUploadStateUpdated` | `buildUploads` (not `builds`) | **yes** |
| `BUILD_BETA_DETAIL_EXTERNAL_BUILD_STATE_UPDATED` | `buildBetaDetailExternalBuildStateUpdated` | `buildBetaDetails` | **yes** (external beta review) |
| `APP_STORE_VERSION_APP_VERSION_STATE_UPDATED` | `appStoreVersionAppVersionStateUpdated` | `appStoreVersions` | **yes** |
| `BACKGROUND_ASSET_VERSION_STATE_UPDATED` | `backgroundAssetVersionStateUpdated` | `backgroundAssetVersions` | no |
| `BACKGROUND_ASSET_VERSION_INTERNAL_BETA_RELEASE_CREATED` | `backgroundAssetVersionInternalBetaReleaseCreated` | `backgroundAssetVersionInternalBetaReleases` | no |
| `BACKGROUND_ASSET_VERSION_EXTERNAL_BETA_RELEASE_STATE_UPDATED` | `backgroundAssetVersionExternalBetaReleaseStateUpdated` | `backgroundAssetVersionExternalBetaReleases` | no |
| `BACKGROUND_ASSET_VERSION_APP_STORE_RELEASE_STATE_UPDATED` | `backgroundAssetVersionAppStoreReleaseStateUpdated` | `backgroundAssetVersionAppStoreReleases` | no |
| `ALTERNATIVE_DISTRIBUTION_PACKAGE_VERSION_CREATED` | `alternativeDistributionPackageVersionCreated` | `alternativeDistributionPackageVersions` | no (alternative marketplaces only) |
| `ALTERNATIVE_DISTRIBUTION_PACKAGE_AVAILABLE_UPDATED` | `alternativeDistributionPackageAvailableUpdated` | `alternativeDistributionPackages` | no |
| `ALTERNATIVE_DISTRIBUTION_TERRITORY_AVAILABILITY_UPDATED` | `alternativeDistributionTerritoryAvailabilityUpdated` | (none; only `marketplaceApp`) | no |

There is **no** separate "ping" event-type enum value. Pings are covered in 1.7.

### 1.5 Delivered payloads (copied from Apple's "Understanding webhook events")

Common envelope for the event types this app uses:
`{ data: { type: <camelCase event>, id: <event UUID>, version: 1, attributes: {...}, relationships: { instance: { data: { type, id }, links?: { self } } } } }`

- None of these payloads includes an app ID or bundle ID. Each webhook belongs to one app, so you have to record the webhook-to-app mapping yourself. A practical way is a per-app URL or query parameter (that is a design suggestion, not something Apple prescribes).
- `data.id` is the event ID. Use it for idempotency, because redeliveries carry the same event ID (Help page: "Resending ... will create a new delivery record with the same event ID").
- The number of fractional-second digits in `timestamp` varies (for example `.16Z`, `.745Z`, `.541411Z`). Parse it with `new Date()`.

**BETA_FEEDBACK_SCREENSHOT_SUBMISSION_CREATED**
```json
{
  "data": {
    "type": "betaFeedbackScreenshotSubmissionCreated",
    "id": "4a9eacca-e53f-4006-85db-aa18c515663a",
    "version": 1,
    "attributes": { "timestamp": "2025-05-08T01:29:36.16Z" },
    "relationships": {
      "instance": {
        "data": { "type": "betaFeedbackScreenshotSubmissions", "id": "AD8JvKbr0BK0Cj9OnM6WO6I" },
        "links": { "self": "https://api.appstoreconnect.apple.com/v1/betaFeedbackScreenshotSubmissions/AD8JvKbr0BK0Cj9OnM6WO6I" }
      }
    }
  }
}
```

**BETA_FEEDBACK_CRASH_SUBMISSION_CREATED**
```json
{
  "data": {
    "type": "betaFeedbackCrashSubmissionCreated",
    "id": "a4319bc8-ed16-460b-8de6-ba9734b55631",
    "version": 1,
    "attributes": { "timestamp": "2025-05-16T20:53:20.729Z" },
    "relationships": {
      "instance": {
        "data": { "type": "betaFeedbackCrashSubmissions", "id": "AK7UjG-qL5QxXf3gIOGjbpQ" },
        "links": { "self": "https://api.appstoreconnect.apple.com/v1/betaFeedbackCrashSubmissions/AK7UjG-qL5QxXf3gIOGjbpQ" }
      }
    }
  }
}
```
The feedback payload is deliberately minimal (WWDC25 session 324: "The webhook notification contains minimal information"). Fetch the details with the Feedback API (section 2).

**BUILD_UPLOAD_STATE_UPDATED**
```json
{
  "data": {
    "type": "buildUploadStateUpdated",
    "id": "7c813492-9516-4c79-903e-224effdd57ac",
    "version": 1,
    "attributes": { "newState": "COMPLETE" },
    "relationships": {
      "instance": { "data": { "type": "buildUploads", "id": "ad7e6298-2570-4ca6-b3cc-f81788e40bdc" } }
    }
  }
}
```
- `newState` takes `BuildUploadState` values: `AWAITING_UPLOAD`, `PROCESSING`, `FAILED`, `COMPLETE`.
- Apple's example has no `oldState` and no `timestamp`. Whether either ever appears is **UNVERIFIED**, so treat both as optional.
- The instance is a **buildUpload**. To get the build, call `GET /v1/buildUploads/{id}?include=build` and read `relationships.build`.
- Whether this event also fires for builds uploaded with Xcode or Transporter (not only through the Build Upload API) is **UNVERIFIED**. The Help page says only "The status of a build upload changes."

**BUILD_BETA_DETAIL_EXTERNAL_BUILD_STATE_UPDATED** (beta review)
```json
{
  "data": {
    "type": "buildBetaDetailExternalBuildStateUpdated",
    "id": "4a9eacca-e53f-4006-85db-aa18c515663a",
    "version": 1,
    "attributes": {
      "newExternalBuildState": "BETA_APPROVED",
      "oldExternalBuildState": "IN_BETA_REVIEW",
      "timestamp": "2025-04-16T05:00:52.745Z"
    },
    "relationships": {
      "instance": { "data": { "type": "buildBetaDetails", "id": "ad7e6298-2570-4ca6-b3cc-f81788e40bdc" } }
    }
  }
}
```
- The values come from `ExternalBetaState` (section 3.3).
- To get the build, call `GET /v1/buildBetaDetails/{id}/build`, or `GET /v1/buildBetaDetails/{id}?include=build`.

**APP_STORE_VERSION_APP_VERSION_STATE_UPDATED**
```json
{
  "data": {
    "type": "appStoreVersionAppVersionStateUpdated",
    "id": "7c813492-9516-4c79-903e-224effdd57ac",
    "version": 1,
    "attributes": {
      "newValue": "READY_FOR_REVIEW",
      "oldValue": "PREPARE_FOR_SUBMISSION",
      "timestamp": "2025-04-16T05:00:52.745Z"
    },
    "relationships": {
      "instance": { "data": { "type": "appStoreVersions", "id": "ad7e6298-2570-4ca6-b3cc-f81788e40bdc" } }
    }
  }
}
```
- Note the field names: this event uses `newValue`/`oldValue`, not `newState`. Then call `GET /v1/appStoreVersions/{id}`.
- That the values are from the `AppVersionState` enum (not the deprecated `AppStoreVersionState`) is **INFERRED** from the event name. Apple does not state it.

Background-asset events differ in shape. Their examples have no `version` field, and `relationships.instance` is `{ id, type, links }` **without** a `data` wrapper (Apple calls this out explicitly). A robust parser should accept both shapes:
`const inst = rel.instance?.data ?? rel.instance;`

### 1.6 Signature verification
Sources: the "Set up notification authentication" section of https://developer.apple.com/documentation/appstoreconnectapi/configuring-webhook-notifications, and WWDC25 session 324.

- Header: `x-apple-signature` (shown in the WWDC session as `X-Apple-SIGNATURE`; HTTP header names are case-insensitive).
- Format: `hmacsha256=<lowercase hex>`.
- Algorithm: HMAC-SHA256, keyed with your webhook `secret`, over the **raw request body**, encoded as a hex digest.
- Apple's test vector: secret `This is my secret`, body `Hello, World!` gives `7f062172b01cb00b53ca068614674a3d982a34062a0f5d37687d5e3377e54657`, so the header is `x-apple-signature:hmacsha256=7f06...4657`. I reproduced this vector with Node 23 `crypto`.

```js
import crypto from 'node:crypto';
export function verifyAppleSignature(rawBody /* string|Buffer, exact bytes */, headerValue, secret) {
  if (!headerValue) return false;
  const [scheme, sig] = String(headerValue).split('=', 2);
  if (scheme !== 'hmacsha256' || !sig) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(sig, 'hex'), b = Buffer.from(expected, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```
Compute the HMAC over the body bytes exactly as received, before any JSON parse or re-serialization.

### 1.7 Ping, deliveries, retries, timeouts
- **Ping:** `POST /v1/webhookPings` sends a test delivery to your URL:
  ```json
  { "data": { "type": "webhookPings", "relationships": { "webhook": { "data": { "type": "webhooks", "id": "string" } } } } }
  ```
  In the delivery log, the event has `ping: true`, and the UI lists it under the "Ping" event trigger. Test deliveries cannot be resent. **UNVERIFIED:** the exact JSON body your endpoint receives for a ping. Apple documents no example, so the handler should accept unknown `data.type` values, verify the signature, and return 2xx.
- **Delivery records** (`webhookDeliveries`) have these attributes: `createdDate`, `deliveryState` (`SUCCEEDED` | `FAILED` | `PENDING`), `errorMessage`, `redelivery` (bool), `sentDate`, `request.url`, `response.httpStatusCode`, `response.body`. They also have the relationship `event` to `webhookEvents`. A `webhookEvents` record has `eventType`, `payload` (a **string**: the JSON body that was sent), `ping` (bool) and `createdDate`. The UI shows up to 20 deliveries from the last week.
- **Redelivery:** call `POST /v1/webhookDeliveries` with
  ```json
  { "data": { "type": "webhookDeliveries", "relationships": { "template": { "data": { "type": "webhookDeliveries", "id": "<original delivery id>" } } } } }
  ```
  Only deliveries in the Failed or Success state can be resent. A redelivery creates a new delivery record with the same event ID, and each delivery record can be resent only once (you can then resend the new record).
- **Automatic retries:** Apple does not document any (**UNVERIFIED**). Apple documents only manual resend. To catch missed events, reconcile with `GET /v1/webhooks/{id}/deliveries?filter[deliveryState]=FAILED` and/or poll (section 5).
- **Status code Apple treats as success:** not documented (**UNVERIFIED**). Return a 2xx status quickly.
- **Timeout, source IP ranges, and other request headers (such as Content-Type):** not documented anywhere I found (**UNVERIFIED**).

---

## 2. TestFlight Feedback API

Sources:
- https://developer.apple.com/documentation/appstoreconnectapi/beta-feedback-screenshot-submissions
- https://developer.apple.com/documentation/appstoreconnectapi/beta-feedback-crash-submissions
- OpenAPI 4.6.1

**Roles:** the key needs `ADMIN`, `APP MANAGER` or `DEVELOPER`. Both Team and Individual keys work.

### 2.1 Endpoints

| Purpose | Method and path |
|---|---|
| List screenshot feedback for an app | `GET /v1/apps/{id}/betaFeedbackScreenshotSubmissions` |
| List screenshot feedback IDs only | `GET /v1/apps/{id}/relationships/betaFeedbackScreenshotSubmissions` |
| Read one screenshot submission | `GET /v1/betaFeedbackScreenshotSubmissions/{id}` |
| Delete a screenshot submission | `DELETE /v1/betaFeedbackScreenshotSubmissions/{id}` (204) |
| List crash feedback for an app | `GET /v1/apps/{id}/betaFeedbackCrashSubmissions` |
| List crash feedback IDs only | `GET /v1/apps/{id}/relationships/betaFeedbackCrashSubmissions` |
| Read one crash submission | `GET /v1/betaFeedbackCrashSubmissions/{id}` |
| Delete a crash submission | `DELETE /v1/betaFeedbackCrashSubmissions/{id}` (204) |
| **Crash log** | `GET /v1/betaFeedbackCrashSubmissions/{id}/crashLog` (`fields[betaCrashLogs]=logText`), which returns `BetaCrashLogResponse` |
| Crash log ID only | `GET /v1/betaFeedbackCrashSubmissions/{id}/relationships/crashLog` |
| Crash log by ID | `GET /v1/betaCrashLogs/{id}` |

**Query parameters on the list endpoints** (both kinds):
- `filter[deviceModel]`, `filter[osVersion]`
- `filter[appPlatform]` and `filter[devicePlatform]` (`IOS`|`MAC_OS`|`TV_OS`|`VISION_OS`)
- `filter[build]`, `filter[build.preReleaseVersion]`, `filter[tester]`
- `sort=createdDate|-createdDate`
- `fields[...]`
- `include=build,tester`
- `limit` (up to 200)

There is **no created-date filter**.

**Query parameters on the single-read endpoints:** `fields[betaFeedback…Submissions]`, `fields[builds]`, `fields[betaTesters]`, `include=build,tester`.

### 2.2 Attributes: identical on both resources unless noted (exact names from OpenAPI)

| Attribute | Type | Notes |
|---|---|---|
| `createdDate` | date-time | |
| `comment` | string | tester's text |
| `email` | string | tester email |
| `deviceModel` | string | |
| `osVersion` | string | |
| `locale` | string | |
| `timeZone` | string | |
| `architecture` | string | |
| `connectionType` | enum `DeviceConnectionType` | `WIFI`, `MOBILE_DATA`, `WIRE`, `UNKNOWN`, `NONE` |
| `pairedAppleWatch` | string | |
| `appUptimeInMilliseconds` | int64 | |
| `diskBytesAvailable` | int64 | |
| `diskBytesTotal` | int64 | |
| `batteryPercentage` | integer | |
| `screenWidthInPoints` | integer | (**not** `screenWidth`) |
| `screenHeightInPoints` | integer | (**not** `screenHeight`) |
| `appPlatform` | enum `Platform` | `IOS`, `MAC_OS`, `TV_OS`, `VISION_OS` |
| `devicePlatform` | enum `Platform` | same values |
| `deviceFamily` | enum `DeviceFamily` | `IPHONE`, `IPAD`, `APPLE_TV`, `APPLE_WATCH`, `MAC`, `VISION` |
| `buildBundleId` | string | bundle ID of the build |
| `screenshots` | `BetaFeedbackScreenshotImage[]` | **screenshot submissions only** |

`BetaFeedbackScreenshotImage` fields: `url` (string), `width` (int), `height` (int), `expirationDate` (date-time).
- Download the images with separate calls (WWDC25 session 324). Copy them into Jira before `expirationDate`.
- Whether the image URL needs the API bearer token or is pre-signed is **UNVERIFIED**.

**Relationships:**
- `build`: to-one `builds`.
- `tester`: to-one `betaTesters`.
- Crash submissions also have `crashLog` (links only).

`BetaCrashLog` (type `betaCrashLogs`) has one attribute, `logText` (string). WWDC says the log is downloadable "when the crash log is available", so expect a 404 until it is. Both the 404 behaviour and the log format are **UNVERIFIED** in their details.

Recommended single call when a feedback webhook arrives:
```
GET /v1/betaFeedbackScreenshotSubmissions/{id}?include=build,tester&fields[builds]=version,uploadedDate,processingState,preReleaseVersion,app&fields[betaTesters]=firstName,lastName,email
```
In the response, `included` is an array of `builds` and `betaTesters` objects, discriminated by `type`.

`BetaTester` attributes: `firstName`, `lastName`, `email`, `inviteType`, `state`, `appDevices[]` (each with `model`, `platform`, `osVersion`, `appBuildVersion`).

---

## 3. Builds, versions, app info (OpenAPI 4.6.1)

### 3.1 `GET /v1/builds/{id}`, type `builds`
**Attributes:**
- `version` (string; this is CFBundleVersion, the build number)
- `uploadedDate`, `expirationDate` (date-time)
- `expired` (bool)
- `minOsVersion`, `lsMinimumSystemVersion`, `computedMinMacOsVersion`, `computedMinVisionOsVersion`
- `iconAssetToken` (`ImageAsset`)
- `processingState`: `PROCESSING` | `FAILED` | `INVALID` | `VALID`
- `buildAudienceType`: `INTERNAL_ONLY` | `APP_STORE_ELIGIBLE`
- `usesNonExemptEncryption` (bool)

**To-one relationships:** `preReleaseVersion`, `app`, `buildBetaDetail`, `appStoreVersion`, `betaAppReviewSubmission`, `appEncryptionDeclaration`, `buildUpload`.

**To-many relationships:** `individualTesters`, `betaGroups`, `betaBuildLocalizations`, `icons`, `buildBundles`.

**`include`** accepts `preReleaseVersion, individualTesters, betaGroups, betaBuildLocalizations, appEncryptionDeclaration, betaAppReviewSubmission, app, buildBetaDetail, appStoreVersion, icons, buildBundles, buildUpload`.

One call that gets the marketing version, app name and bundle ID:
```
GET /v1/builds/{id}?include=preReleaseVersion,app,buildBetaDetail&fields[preReleaseVersions]=version,platform&fields[apps]=name,bundleId&fields[buildBetaDetails]=internalBuildState,externalBuildState
```
- `preReleaseVersions` (`PrereleaseVersion` schema) has the attributes `version` (the marketing version, for example "1.2") and `platform`.

**`GET /v1/builds` list filters:**
- `filter[app]`, `filter[version]`, `filter[processingState]`, `filter[expired]`
- `filter[preReleaseVersion.version]`, `filter[preReleaseVersion.platform]`, `filter[betaAppReviewSubmission.betaReviewState]`, `filter[buildAudienceType]`, `filter[id]`
- `sort=±uploadedDate|±version|±preReleaseVersion`

### 3.2 `buildUploads` (the instance in `BUILD_UPLOAD_STATE_UPDATED`)
`GET /v1/buildUploads/{id}` with `include=build,assetFile,assetDescriptionFile,assetSpiFile`.

**Attributes:**
- `cfBundleShortVersionString`, `cfBundleVersion`
- `createdDate`, `uploadedDate`
- `platform`
- `state: { state: BuildUploadState, errors: StateDetail[], warnings: StateDetail[], infos: StateDetail[] }`, where `StateDetail = { code, description }`

**Relationships:** `build` (to-one `builds`).

List for an app: `GET /v1/apps/{id}/buildUploads`.

### 3.3 `buildBetaDetails` (the instance in the beta-state event)
**Attributes:** `autoNotifyEnabled`, `internalBuildState` (`InternalBetaState`), `externalBuildState` (`ExternalBetaState`). **Relationship:** `build`.

- `ExternalBetaState`: `PROCESSING`, `PROCESSING_EXCEPTION`, `MISSING_EXPORT_COMPLIANCE`, `READY_FOR_BETA_TESTING`, `IN_BETA_TESTING`, `EXPIRED`, `READY_FOR_BETA_SUBMISSION`, `IN_EXPORT_COMPLIANCE_REVIEW`, `WAITING_FOR_BETA_REVIEW`, `IN_BETA_REVIEW`, `BETA_REJECTED`, `BETA_APPROVED`, `NOT_APPLICABLE`
- `InternalBetaState`: `PROCESSING`, `PROCESSING_EXCEPTION`, `MISSING_EXPORT_COMPLIANCE`, `READY_FOR_BETA_TESTING`, `IN_BETA_TESTING`, `EXPIRED`, `IN_EXPORT_COMPLIANCE_REVIEW`

`betaAppReviewSubmissions` has `betaReviewState` (`WAITING_FOR_REVIEW` | `IN_REVIEW` | `REJECTED` | `APPROVED`) and `submittedDate`. Reach it through the build relationship `betaAppReviewSubmission`.

### 3.4 `appStoreVersions`
**Attributes:**
- `platform`, `versionString`
- `appStoreState` (**deprecated** in OpenAPI; enum `AppStoreVersionState`)
- `appVersionState` (enum `AppVersionState`)
- `copyright`, `reviewType` (`APP_STORE`|`NOTARIZATION`), `releaseType` (`MANUAL`|`AFTER_APPROVAL`|`SCHEDULED`)
- `earliestReleaseDate`, `downloadable`, `createdDate`
- `usesIdfa` (deprecated)

**Relationships include** `app` and `build`.

**`AppVersionState`** (use this one): `ACCEPTED`, `DEVELOPER_REJECTED`, `IN_REVIEW`, `INVALID_BINARY`, `METADATA_REJECTED`, `PENDING_APPLE_RELEASE`, `PENDING_DEVELOPER_RELEASE`, `PREPARE_FOR_SUBMISSION`, `PROCESSING_FOR_DISTRIBUTION`, `READY_FOR_DISTRIBUTION`, `READY_FOR_REVIEW`, `REJECTED`, `REPLACED_WITH_NEW_VERSION`, `WAITING_FOR_EXPORT_COMPLIANCE`, `WAITING_FOR_REVIEW`

**`AppStoreVersionState`** (deprecated): `ACCEPTED`, `DEVELOPER_REMOVED_FROM_SALE`, `DEVELOPER_REJECTED`, `IN_REVIEW`, `INVALID_BINARY`, `METADATA_REJECTED`, `PENDING_APPLE_RELEASE`, `PENDING_CONTRACT`, `PENDING_DEVELOPER_RELEASE`, `PREPARE_FOR_SUBMISSION`, `PREORDER_READY_FOR_SALE`, `PROCESSING_FOR_APP_STORE`, `READY_FOR_REVIEW`, `READY_FOR_SALE`, `REJECTED`, `REMOVED_FROM_SALE`, `WAITING_FOR_EXPORT_COMPLIANCE`, `WAITING_FOR_REVIEW`, `REPLACED_WITH_NEW_VERSION`, `NOT_APPLICABLE`

Calls:
- Read one: `GET /v1/appStoreVersions/{id}?include=app,build`
- List for an app: `GET /v1/apps/{id}/appStoreVersions?filter[appVersionState]=...&filter[platform]=IOS` (`limit` up to 200)

### 3.5 App name and bundle ID
- `GET /v1/apps/{id}?fields[apps]=name,bundleId,sku,primaryLocale` returns the `apps` attributes, which include `name`, `bundleId`, `sku` and `primaryLocale`.
- To look an app up by bundle ID: `GET /v1/apps?filter[bundleId]=com.example.app` (other filters: `filter[name]`, `filter[sku]`, `filter[id]`).
- From a feedback item: `attributes.buildBundleId` is there directly. For the app name, include `build`, then use `build.relationships.app`, or ask for `fields[apps]` when you include `app` on the builds call.

---

## 4. Authentication (JWT ES256)

Sources:
- https://developer.apple.com/documentation/appstoreconnectapi/generating-tokens-for-api-requests
- https://developer.apple.com/documentation/appstoreconnectapi/creating-api-keys-for-app-store-connect-api

**Header:** `{ "alg": "ES256", "kid": "<Key ID>", "typ": "JWT" }`

**Team-key claims:**

| Claim | Value |
|---|---|
| `iss` | Issuer ID (UUID, shown under Users and Access → Integrations) |
| `iat` | creation time, Unix epoch seconds |
| `exp` | expiry, Unix epoch seconds |
| `aud` | `"appstoreconnect-v1"` |
| `scope` | optional; an array of strings such as `"GET /v1/apps?filter[platform]=IOS"` |

**Individual-key claims:** use `sub: "user"` instead of `iss`. Everything else is the same.

**Token lifetime and scope rules:**
- Lifetime is `exp - iat`. It must be **20 minutes or less** for most requests. Up to 6 months is allowed only for scoped, GET-only tokens on certain Xcode Cloud and Metrics resources, none of which this app uses.
- A token with a `scope` is rejected unless one of the scope entries matches the request. The scope check ignores `limit`, `cursor` and `sort`.
- Reuse a token until it expires; Apple recommends this.

**Request header:** `Authorization: Bearer <jwt>`.

**The key:**
- The `.p8` private key can be downloaded **once**; Apple keeps no copy.
- Team keys require an Admin to generate them and can access all apps. Individual keys inherit the user's access.
- The `.p8` is a PKCS#8 PEM EC P-256 key. **INFERRED** from ES256; Node's `createPrivateKey` loads it directly.

Node (no dependencies). I tested this pattern with Node 23 and a generated P-256 PKCS#8 key: it produces a 64-byte raw R||S signature that verifies.
```js
import crypto from 'node:crypto';
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
export function ascToken({ keyId, issuerId, p8Pem, ttlSec = 1140 /* <20 min */, scope }) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'ES256', kid: keyId, typ: 'JWT' };
  const payload = { iss: issuerId, iat: now, exp: now + ttlSec, aud: 'appstoreconnect-v1', ...(scope ? { scope } : {}) };
  const input = `${b64u(header)}.${b64u(payload)}`;
  const sig = crypto.sign('sha256', Buffer.from(input),
    { key: crypto.createPrivateKey(p8Pem), dsaEncoding: 'ieee-p1363' }); // JWS needs raw R||S, not DER
  return `${input}.${sig.toString('base64url')}`;
}
```

---

## 5. What does NOT exist, and the alternatives

- **Text-only feedback event:** there isn't one. Only screenshot and crash submission events exist. Whether text-only TestFlight feedback arrives as a screenshot submission with an empty `screenshots` array is **UNVERIFIED**.
- **Internal beta state change event:** none. Only `BUILD_BETA_DETAIL_EXTERNAL_BUILD_STATE_UPDATED` exists. Poll `buildBetaDetails.internalBuildState` instead.
- **Event on `builds.processingState`:** none directly. The nearest is `BUILD_UPLOAD_STATE_UPDATED`, which fires on the `buildUploads` resource. Then resolve the build and read `processingState`.
- **Event for `betaAppReviewSubmissions.betaReviewState`:** none. Beta review is reflected in the external build state event (`WAITING_FOR_BETA_REVIEW` → `IN_BETA_REVIEW` → `BETA_APPROVED`/`BETA_REJECTED`).
- **Webhooks for customer reviews, testers or groups, or review submissions:** none in `WebhookEventType` 4.6.1.
- **App ID in feedback, build or version event payloads:** not included. Map the webhook to its app yourself.
- **Date filter on the feedback list endpoints:** none. To poll, call `GET /v1/apps/{appId}/betaFeedbackScreenshotSubmissions?sort=-createdDate&limit=200` (and the same for crash submissions), stop paging at the first ID you have already seen, and stay within the `X-Rate-Limit` budget. Apple explicitly endorses this polling path: "Make an active GET request to look up new beta feedback ... submissions."
- **Documented automatic webhook retries, timeout, or source IP allowlist:** none. Use the deliveries endpoint with `filter[deliveryState]=FAILED` and redelivery to reconcile.
- **A way to read back the webhook `secret`:** none. It is write-only (absent from the `Webhook` read schema), so store it yourself when you set it.

## 6. Verification summary
- **Verified against Apple's OpenAPI 4.6.1:**
  - Every schema, attribute name, enum value, path and query parameter in sections 1.2–1.4 and 2–3.
- **Verified against Apple's docs and WWDC25:**
  - Payload examples, the signature header and format, the HMAC test vector (I recomputed it locally), ping and redelivery bodies, and the JWT header and claims.
  - Help-page limits: 1 app per webhook, 10 webhooks per app, and the roles required in the UI.
- **UNVERIFIED or not documented:**
  - Body of a ping delivery.
  - Automatic retries, timeout, source IPs, and the success status code.
  - `oldState` and `timestamp` on build-upload events, and whether those events fire for non-API uploads.
  - Whether the version-state event uses the `AppVersionState` enum (INFERRED).
  - The API-key role needed for `/v1/webhooks`.
  - Authentication for screenshot URLs, and the crash-log format and availability timing.
  - How text-only feedback is represented.
