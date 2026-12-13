/**
 * Two interchangeable App Store Connect clients with the same methods:
 *
 *  - AscApiClient  talks to https://api.appstoreconnect.apple.com with a JWT.
 *  - SampleClient  answers from the bundled sample fixtures.
 *
 * The event pipeline (src/pipeline.js) only ever calls these methods, so
 * sample data and real data travel through exactly the same code.
 * Reference: docs/apple-asc-reference.md.
 */
import { createAscToken } from './auth.js';
import {
  sampleFeedbackResponse, feedbackResponseFor, sampleCrashLog, sampleBuildResponse, sampleAppStoreVersionResponse,
  sampleBuildUploadResponse, sampleBuildBetaDetailResponse, SAMPLE_REJECTION, SAMPLE_APP
} from '../sample/fixtures.js';
import { SAMPLE_SCREENSHOTS } from '../sample/screenshots.js';

const BASE = 'https://api.appstoreconnect.apple.com';

export class AscApiClient {
  /**
   * @param {object} creds    { keyId, issuerId, privateKey }
   * @param {Function} fetchFn fetch implementation (Forge's `fetch` from @forge/api in production)
   */
  constructor(creds, fetchFn) {
    this.creds = creds;
    this.fetch = fetchFn;
    this.token = null;
    this.tokenExpiresAt = 0;
  }

  /** Reuses the JWT until shortly before it expires, as Apple recommends. */
  authHeader() {
    const now = Date.now();
    if (!this.token || now > this.tokenExpiresAt - 60_000) {
      this.token = createAscToken(this.creds);
      this.tokenExpiresAt = now + 19 * 60_000;
    }
    return `Bearer ${this.token}`;
  }

  async get(path) {
    const res = await this.fetch(`${BASE}${path}`, { headers: { Authorization: this.authHeader(), Accept: 'application/json' } });
    if (res.status === 404) return null;
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`App Store Connect ${res.status} on GET ${path}: ${text.slice(0, 300)}`);
    }
    return res.json();
  }

  async post(path, body) {
    const res = await this.fetch(`${BASE}${path}`, {
      method: 'POST',
      headers: { Authorization: this.authHeader(), Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`App Store Connect ${res.status} on POST ${path}: ${text.slice(0, 300)}`);
    }
    return res.status === 204 ? null : res.json();
  }

  // ---- Reads used by the pipeline -------------------------------------------------

  getFeedback(kind, id) {
    const resource = kind === 'crash' ? 'betaFeedbackCrashSubmissions' : 'betaFeedbackScreenshotSubmissions';
    return this.get(`/v1/${resource}/${encodeURIComponent(id)}?include=build,tester&fields[builds]=version,uploadedDate&fields[betaTesters]=firstName,lastName,email`);
  }

  async getCrashLog(id) {
    const res = await this.get(`/v1/betaFeedbackCrashSubmissions/${encodeURIComponent(id)}/crashLog`);
    return res?.data?.attributes?.logText ?? null;
  }

  getBuild(buildId) {
    return this.get(`/v1/builds/${encodeURIComponent(buildId)}?include=preReleaseVersion,app,buildBetaDetail&fields[preReleaseVersions]=version,platform&fields[apps]=name,bundleId&fields[buildBetaDetails]=internalBuildState,externalBuildState`);
  }

  /** Resolves a buildUploads id (from BUILD_UPLOAD_STATE_UPDATED) to its build id. */
  async getBuildIdForUpload(uploadId) {
    const res = await this.get(`/v1/buildUploads/${encodeURIComponent(uploadId)}?include=build`);
    return res?.data?.relationships?.build?.data?.id ?? null;
  }

  /** Resolves a buildBetaDetails id (from the beta-review event) to its build id. */
  async getBuildIdForBetaDetail(detailId) {
    const res = await this.get(`/v1/buildBetaDetails/${encodeURIComponent(detailId)}?include=build`);
    return res?.data?.relationships?.build?.data?.id ?? null;
  }

  getAppStoreVersion(versionId) {
    return this.get(`/v1/appStoreVersions/${encodeURIComponent(versionId)}?include=app,build`);
  }

  /** Apple's API does not expose App Review's rejection message, so real data returns null. */
  async getRejectionDetails() {
    return null;
  }

  /** Downloads a screenshot so it can be attached to Jira before Apple's URL expires. */
  async downloadScreenshot(url) {
    // Screenshot URLs are pre-signed in the payloads we have seen; send the token only to Apple's API host.
    const headers = url.startsWith(BASE) ? { Authorization: this.authHeader() } : {};
    const res = await this.fetch(url, { headers });
    if (!res.ok) throw new Error(`Screenshot download failed with ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }

  // ---- Setup helpers used by the settings page --------------------------------

  /** Lists the apps this key can see (also verifies the credentials work). */
  async listApps() {
    const res = await this.get('/v1/apps?fields[apps]=name,bundleId&limit=200');
    return (res?.data || []).map((a) => ({ id: a.id, name: a.attributes.name, bundleId: a.attributes.bundleId }));
  }

  /** Registers our web trigger URL as an App Store Connect webhook for one app. */
  createWebhook({ appId, url, secret, eventTypes, name = 'Mobile Release Desk (Jira)' }) {
    return this.post('/v1/webhooks', {
      data: {
        type: 'webhooks',
        attributes: { name, url, secret, eventTypes, enabled: true },
        relationships: { app: { data: { type: 'apps', id: appId } } }
      }
    });
  }
}

/** Answers every call from bundled fixtures; no network access at all. */
export class SampleClient {
  /** @param {object} [options.extraFeedback] one "Try it yourself" report (see tryItFeedback) */
  constructor({ extraFeedback = null } = {}) {
    this.extraFeedback = extraFeedback;
  }

  async getFeedback(kind, id) {
    const screenshotUrl = (name) => `sample://${name}`;
    if (this.extraFeedback?.id === id) return feedbackResponseFor(this.extraFeedback, screenshotUrl);
    return sampleFeedbackResponse(id, screenshotUrl);
  }

  async getCrashLog(id) {
    return sampleCrashLog(id, this.extraFeedback)?.data?.attributes?.logText ?? null;
  }

  async getBuild(buildId) {
    return sampleBuildResponse(buildId);
  }

  async getBuildIdForUpload(uploadId) {
    return sampleBuildUploadResponse(uploadId)?.data?.relationships?.build?.data?.id ?? null;
  }

  async getBuildIdForBetaDetail(detailId) {
    return sampleBuildBetaDetailResponse(detailId)?.data?.relationships?.build?.data?.id ?? null;
  }

  async getAppStoreVersion(versionId, state) {
    return sampleAppStoreVersionResponse(versionId, state);
  }

  async getRejectionDetails(versionId) {
    return SAMPLE_REJECTION[versionId] ?? null;
  }

  async downloadScreenshot(url) {
    const name = url.replace('sample://', '');
    const b64 = SAMPLE_SCREENSHOTS[name];
    if (!b64) throw new Error(`No sample screenshot named ${name}`);
    return Buffer.from(b64, 'base64');
  }

  async listApps() {
    return [{ id: SAMPLE_APP.id, name: SAMPLE_APP.attributes.name, bundleId: SAMPLE_APP.attributes.bundleId }];
  }
}
