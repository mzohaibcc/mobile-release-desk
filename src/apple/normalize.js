/**
 * Converts App Store Connect API responses (JSON:API format: `data` +
 * `included`) into the plain objects the rest of the app works with.
 * Keeping this in one place means the Jira side never needs to know Apple's
 * field names. Reference: docs/apple-asc-reference.md §2–§3.
 */

/** Finds an included resource by its type and id. */
function findIncluded(included, ref) {
  if (!ref) return null;
  return (included || []).find((r) => r.type === ref.type && r.id === ref.id) || null;
}

/** Human-readable device names for the most common model identifiers. */
const DEVICE_NAMES = {
  'iPhone17,1': 'iPhone 16 Pro', 'iPhone17,2': 'iPhone 16 Pro Max', 'iPhone17,3': 'iPhone 16',
  'iPhone17,4': 'iPhone 16 Plus', 'iPhone17,5': 'iPhone 16e', 'iPhone18,1': 'iPhone 17 Pro',
  'iPhone18,2': 'iPhone 17 Pro Max', 'iPhone18,3': 'iPhone 17', 'iPhone18,4': 'iPhone Air',
  'iPhone16,1': 'iPhone 15 Pro', 'iPhone16,2': 'iPhone 15 Pro Max', 'iPhone15,4': 'iPhone 15',
  'iPhone15,2': 'iPhone 14 Pro', 'iPhone14,7': 'iPhone 14', 'iPhone14,6': 'iPhone SE (3rd gen)',
  'iPad16,3': 'iPad Pro 11" (M4)', 'iPad14,8': 'iPad Air 11" (M2)'
};

export function deviceName(model) {
  return DEVICE_NAMES[model] || model || 'Unknown device';
}

/**
 * Normalises a betaFeedbackScreenshotSubmission / betaFeedbackCrashSubmission
 * response (fetched with `include=build,tester`).
 */
export function normalizeFeedback(response, { kind, crashLog = null } = {}) {
  const resource = response?.data;
  if (!resource) throw new Error('Feedback response has no data');
  const a = resource.attributes || {};
  const build = findIncluded(response.included, resource.relationships?.build?.data);
  const tester = findIncluded(response.included, resource.relationships?.tester?.data);
  const testerName = tester
    ? [tester.attributes?.firstName, tester.attributes?.lastName].filter(Boolean).join(' ')
    : '';

  return {
    id: resource.id,
    kind: kind || (resource.type === 'betaFeedbackCrashSubmissions' ? 'crash' : 'screenshot'),
    createdDate: a.createdDate || null,
    comment: (a.comment || '').trim(),
    // name/email are only written into the Jira issue text; app storage keeps a
    // salted hash instead (see testerKeyFor in pipeline.js).
    tester: {
      id: resource.relationships?.tester?.data?.id || null,
      name: testerName || null,
      email: a.email || tester?.attributes?.email || null
    },
    device: {
      model: a.deviceModel || null,
      name: deviceName(a.deviceModel),
      family: a.deviceFamily || null,
      osVersion: a.osVersion || null,
      platform: a.appPlatform || a.devicePlatform || null,
      locale: a.locale || null,
      timeZone: a.timeZone || null,
      connectionType: a.connectionType || null,
      batteryPercentage: a.batteryPercentage ?? null,
      diskFreeGb: a.diskBytesAvailable != null ? Math.round((a.diskBytesAvailable / 1e9) * 10) / 10 : null,
      screen: a.screenWidthInPoints && a.screenHeightInPoints
        ? `${a.screenWidthInPoints}×${a.screenHeightInPoints} pt` : null,
      appUptimeSeconds: a.appUptimeInMilliseconds != null ? Math.round(a.appUptimeInMilliseconds / 1000) : null,
      pairedAppleWatch: a.pairedAppleWatch || null
    },
    bundleId: a.buildBundleId || null,
    build: {
      id: build?.id || resource.relationships?.build?.data?.id || null,
      number: build?.attributes?.version || null, // CFBundleVersion, e.g. "214"
      uploadedDate: build?.attributes?.uploadedDate || null
    },
    screenshots: (a.screenshots || []).map((s) => ({
      url: s.url, width: s.width, height: s.height, expirationDate: s.expirationDate || null
    })),
    crashLog
  };
}

/**
 * Normalises a build response fetched with
 * `include=preReleaseVersion,app,buildBetaDetail`.
 */
export function normalizeBuild(response) {
  const resource = response?.data;
  if (!resource) throw new Error('Build response has no data');
  const a = resource.attributes || {};
  const rel = resource.relationships || {};
  const preRelease = findIncluded(response.included, rel.preReleaseVersion?.data);
  const app = findIncluded(response.included, rel.app?.data);
  const betaDetail = findIncluded(response.included, rel.buildBetaDetail?.data);
  return {
    id: resource.id,
    number: a.version || null,
    marketingVersion: preRelease?.attributes?.version || null,
    platform: preRelease?.attributes?.platform || null,
    processingState: a.processingState || null,
    uploadedDate: a.uploadedDate || null,
    expirationDate: a.expirationDate || null,
    app: app ? { id: app.id, name: app.attributes?.name || null, bundleId: app.attributes?.bundleId || null } : null,
    externalBetaState: betaDetail?.attributes?.externalBuildState || null,
    internalBetaState: betaDetail?.attributes?.internalBuildState || null
  };
}

/** Normalises an appStoreVersions response fetched with `include=app,build`. */
export function normalizeAppStoreVersion(response) {
  const resource = response?.data;
  if (!resource) throw new Error('App Store version response has no data');
  const a = resource.attributes || {};
  const app = findIncluded(response.included, resource.relationships?.app?.data);
  const build = findIncluded(response.included, resource.relationships?.build?.data);
  return {
    id: resource.id,
    versionString: a.versionString || null,
    platform: a.platform || null,
    state: a.appVersionState || a.appStoreState || null,
    releaseType: a.releaseType || null,
    app: app ? { id: app.id, name: app.attributes?.name || null, bundleId: app.attributes?.bundleId || null } : null,
    buildNumber: build?.attributes?.version || null
  };
}

/** App Store states that mean "Apple said no" and deserve a Jira task. */
export const REJECTED_VERSION_STATES = new Set(['REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY']);
/** App Store states that mean the version is live or about to be. */
export const RELEASED_VERSION_STATES = new Set(['READY_FOR_DISTRIBUTION', 'READY_FOR_SALE', 'PROCESSING_FOR_DISTRIBUTION']);

/** Plain-English labels for the states we show in Jira. */
export const STATE_LABELS = {
  PREPARE_FOR_SUBMISSION: 'Preparing for submission',
  READY_FOR_REVIEW: 'Ready for review',
  WAITING_FOR_REVIEW: 'Waiting for review',
  IN_REVIEW: 'In App Review',
  PENDING_DEVELOPER_RELEASE: 'Approved, waiting for you to release',
  PENDING_APPLE_RELEASE: 'Approved, releasing soon',
  ACCEPTED: 'Accepted',
  PROCESSING_FOR_DISTRIBUTION: 'Processing for the App Store',
  READY_FOR_DISTRIBUTION: 'Live on the App Store',
  READY_FOR_SALE: 'Live on the App Store',
  REJECTED: 'Rejected by App Review',
  METADATA_REJECTED: 'Metadata rejected',
  INVALID_BINARY: 'Invalid binary',
  DEVELOPER_REJECTED: 'Pulled from review',
  REPLACED_WITH_NEW_VERSION: 'Replaced with a new version',
  WAITING_FOR_EXPORT_COMPLIANCE: 'Waiting for export compliance',
  // TestFlight (external beta) states
  WAITING_FOR_BETA_REVIEW: 'Waiting for TestFlight review',
  IN_BETA_REVIEW: 'In TestFlight review',
  BETA_APPROVED: 'TestFlight approved',
  BETA_REJECTED: 'TestFlight review rejected',
  IN_BETA_TESTING: 'In TestFlight testing',
  READY_FOR_BETA_TESTING: 'Ready for TestFlight testing',
  READY_FOR_BETA_SUBMISSION: 'Ready to submit for TestFlight review',
  MISSING_EXPORT_COMPLIANCE: 'Missing export compliance',
  EXPIRED: 'Expired',
  // Build upload states
  AWAITING_UPLOAD: 'Awaiting upload',
  PROCESSING: 'Processing',
  COMPLETE: 'Upload complete',
  FAILED: 'Upload failed',
  VALID: 'Processed'
};

export function stateLabel(state) {
  return STATE_LABELS[state] || (state ? state.replace(/_/g, ' ').toLowerCase() : 'Unknown');
}
