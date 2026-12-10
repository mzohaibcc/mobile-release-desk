/**
 * Parses App Store Connect webhook deliveries into a small, uniform object.
 *
 * Apple's payloads only say *what changed* and point at the changed resource
 * ("instance"); the details must be fetched with the API afterwards.
 * Reference: docs/apple-asc-reference.md §1.5.
 */

/** Event types this app acts on, keyed by the camelCase `data.type` Apple sends. */
export const EVENT_KINDS = {
  betaFeedbackScreenshotSubmissionCreated: 'feedback-screenshot',
  betaFeedbackCrashSubmissionCreated: 'feedback-crash',
  buildUploadStateUpdated: 'build-upload',
  buildBetaDetailExternalBuildStateUpdated: 'beta-review',
  appStoreVersionAppVersionStateUpdated: 'app-version'
};

/** The upper-case names used when creating a webhook through the API. */
export const SUBSCRIBED_EVENT_TYPES = [
  'BETA_FEEDBACK_SCREENSHOT_SUBMISSION_CREATED',
  'BETA_FEEDBACK_CRASH_SUBMISSION_CREATED',
  'BUILD_UPLOAD_STATE_UPDATED',
  'BUILD_BETA_DETAIL_EXTERNAL_BUILD_STATE_UPDATED',
  'APP_STORE_VERSION_APP_VERSION_STATE_UPDATED'
];

/**
 * @param {string|object} body raw JSON string or already-parsed object
 * @returns {{
 *   eventId: string|null, type: string, kind: string, instanceType: string|null,
 *   instanceId: string|null, newState: string|null, oldState: string|null, timestamp: string|null
 * }}
 * `kind` is 'ignored' for event types we do not handle (including pings).
 */
export function parseWebhookEvent(body) {
  const payload = typeof body === 'string' ? JSON.parse(body) : body;
  const data = payload?.data;
  if (!data || typeof data !== 'object') throw new Error('Not an App Store Connect webhook payload');

  const attributes = data.attributes || {};
  // Most events wrap the instance in `data`; background-asset events do not.
  const instance = data.relationships?.instance?.data ?? data.relationships?.instance ?? null;

  return {
    eventId: data.id ?? null,
    type: data.type ?? 'unknown',
    kind: EVENT_KINDS[data.type] ?? 'ignored',
    instanceType: instance?.type ?? null,
    instanceId: instance?.id ?? null,
    // Different events name their state fields differently (see reference §1.5).
    newState: attributes.newState ?? attributes.newExternalBuildState ?? attributes.newValue ?? null,
    oldState: attributes.oldState ?? attributes.oldExternalBuildState ?? attributes.oldValue ?? null,
    timestamp: attributes.timestamp ?? null
  };
}

/** Builds a webhook body in Apple's format; used by sample mode and tests. */
export function buildWebhookEvent({ type, eventId, instanceType, instanceId, attributes = {} }) {
  return {
    data: {
      type,
      id: eventId,
      version: 1,
      attributes,
      relationships: { instance: { data: { type: instanceType, id: instanceId } } }
    }
  };
}
