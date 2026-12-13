/**
 * Sample data for judges and first-time users who have no App Store Connect
 * account connected.
 *
 * Everything here is shaped *exactly* like Apple's API responses and webhook
 * deliveries (see docs/apple-asc-reference.md). Sample mode feeds these
 * through the same webhook handler and normaliser as real data, so what you
 * see in Jira is what the real integration produces.
 *
 * The app, testers and feedback are fictional.
 */

export const SAMPLE_APP = { type: 'apps', id: 'SAMPLE-APP-1', attributes: { name: 'Habit Garden', bundleId: 'com.example.habitgarden' } };

const preRelease = (id, version) => ({ type: 'preReleaseVersions', id, attributes: { version, platform: 'IOS' } });
const PRE_140 = preRelease('SAMPLE-PRV-140', '1.4.0');
const PRE_141 = preRelease('SAMPLE-PRV-141', '1.4.1');

/** Builds, keyed by build id. */
export const SAMPLE_BUILDS = {
  'SAMPLE-BUILD-214': { version: '214', pre: PRE_140, uploadedDate: '2026-12-01T16:20:00Z', external: 'IN_BETA_TESTING' },
  'SAMPLE-BUILD-215': { version: '215', pre: PRE_141, uploadedDate: '2026-12-05T09:05:00Z', external: 'IN_BETA_TESTING' }
};

const testers = {
  T1: { firstName: 'Amira', lastName: 'Khan', email: 'amira.tester@example.com' },
  T2: { firstName: 'Leo', lastName: 'Park', email: 'leo.tester@example.com' },
  T3: { firstName: 'Sofia', lastName: 'Rossi', email: 'sofia.tester@example.com' },
  T4: { firstName: 'Jamal', lastName: 'Reed', email: 'jamal.tester@example.com' },
  T5: { firstName: 'Mei', lastName: 'Chen', email: 'mei.tester@example.com' }
};

/** Device profiles used by the sample feedback. */
const devices = {
  pro16: { deviceModel: 'iPhone17,1', deviceFamily: 'IPHONE', osVersion: '26.2', screenWidthInPoints: 402, screenHeightInPoints: 874 },
  air: { deviceModel: 'iPhone18,4', deviceFamily: 'IPHONE', osVersion: '26.2', screenWidthInPoints: 420, screenHeightInPoints: 912 },
  se3: { deviceModel: 'iPhone14,6', deviceFamily: 'IPHONE', osVersion: '18.7', screenWidthInPoints: 375, screenHeightInPoints: 667 },
  i15: { deviceModel: 'iPhone15,4', deviceFamily: 'IPHONE', osVersion: '26.1', screenWidthInPoints: 393, screenHeightInPoints: 852 },
  ipad: { deviceModel: 'iPad14,8', deviceFamily: 'IPAD', osVersion: '26.2', screenWidthInPoints: 820, screenHeightInPoints: 1180 }
};

/**
 * Tester feedback. `screenshot` names refer to images in sample/screenshots.js.
 * Several reports describe the same bug in different words so the
 * duplicate detection has something to do.
 */
const FEEDBACK = [
  { id: 'SAMPLE-FB-01', type: 'screenshot', build: 'SAMPLE-BUILD-214', tester: 'T1', device: 'pro16', at: '2026-12-02T08:14:00Z',
    comment: 'App crashes when I tap Log in with Apple. Screen goes white then it closes.', screenshot: 'login', battery: 81, connection: 'WIFI' },
  { id: 'SAMPLE-FB-02', type: 'screenshot', build: 'SAMPLE-BUILD-214', tester: 'T2', device: 'se3', at: '2026-12-02T09:40:00Z',
    comment: 'Streak counter text is cut off on my small phone, I can only see "Day 1..."', screenshot: 'streak', battery: 34, connection: 'MOBILE_DATA' },
  { id: 'SAMPLE-FB-03', type: 'crash', build: 'SAMPLE-BUILD-214', tester: 'T3', device: 'i15', at: '2026-12-02T11:02:00Z',
    comment: 'crashed right after tapping log in with apple', battery: 66, connection: 'WIFI',
    crashLog: 'Exception Type:  EXC_CRASH (SIGABRT)\nTermination Reason: SIGNAL 6 Abort trap: 6\n\nThread 0 Crashed:\n0  libsystem_kernel.dylib  __pthread_kill + 8\n1  HabitGarden  AuthCoordinator.handleAppleCredential(_:) + 412 (AuthCoordinator.swift:88)\n2  HabitGarden  closure #1 in SignInView.body.getter + 96 (SignInView.swift:41)\n3  AuthenticationServices  -[ASAuthorizationController _notifyDelegateOfAuthorization:] + 120' },
  { id: 'SAMPLE-FB-04', type: 'screenshot', build: 'SAMPLE-BUILD-214', tester: 'T4', device: 'air', at: '2026-12-02T15:30:00Z',
    comment: 'Home screen widget never updates, still shows yesterday\'s habits even after I complete them.', screenshot: 'widget', battery: 92, connection: 'WIFI' },
  { id: 'SAMPLE-FB-05', type: 'screenshot', build: 'SAMPLE-BUILD-214', tester: 'T5', device: 'pro16', at: '2026-12-03T07:55:00Z',
    comment: 'Log in with Apple crashes the app for me too', screenshot: 'login', battery: 57, connection: 'MOBILE_DATA' },
  { id: 'SAMPLE-FB-06', type: 'screenshot', build: 'SAMPLE-BUILD-214', tester: 'T2', device: 'ipad', at: '2026-12-03T18:12:00Z',
    comment: 'In dark mode the habit names are almost invisible on the settings screen.', screenshot: 'darkmode', battery: 48, connection: 'WIFI' },
  { id: 'SAMPLE-FB-07', type: 'screenshot', build: 'SAMPLE-BUILD-215', tester: 'T1', device: 'pro16', at: '2026-12-06T10:20:00Z',
    comment: 'Widget still not updating after completing a habit in build 215.', screenshot: 'widget', battery: 77, connection: 'WIFI' },
  { id: 'SAMPLE-FB-08', type: 'screenshot', build: 'SAMPLE-BUILD-215', tester: 'T3', device: 'i15', at: '2026-12-06T13:45:00Z',
    comment: 'Love the new garden animation! Small thing: the Restore Purchases button does nothing.', screenshot: 'paywall', battery: 25, connection: 'WIFI' }
];

/** Webhook-style id for each feedback item's event. */
const eventId = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Returns the Apple API response for one feedback submission (include=build,tester). */
export function sampleFeedbackResponse(feedbackId, screenshotUrlFor) {
  const fb = FEEDBACK.find((f) => f.id === feedbackId);
  return fb ? feedbackResponseFor(fb, screenshotUrlFor) : null;
}

/** Apple's response for any feedback item in the FEEDBACK format, including "Try it yourself" reports. */
export function feedbackResponseFor(fb, screenshotUrlFor) {
  const tester = fb.testerInfo || testers[fb.tester];
  const build = SAMPLE_BUILDS[fb.build];
  const type = fb.type === 'crash' ? 'betaFeedbackCrashSubmissions' : 'betaFeedbackScreenshotSubmissions';
  const attributes = {
    createdDate: fb.at,
    comment: fb.comment,
    email: tester.email,
    ...devices[fb.device],
    appPlatform: 'IOS',
    devicePlatform: 'IOS',
    locale: 'en-US',
    timeZone: 'America/Los_Angeles',
    architecture: 'arm64e',
    connectionType: fb.connection,
    batteryPercentage: fb.battery,
    appUptimeInMilliseconds: 95_000,
    diskBytesAvailable: 41_200_000_000,
    diskBytesTotal: 256_000_000_000,
    buildBundleId: SAMPLE_APP.attributes.bundleId
  };
  if (fb.type === 'screenshot') {
    attributes.screenshots = fb.screenshot
      ? [{ url: screenshotUrlFor ? screenshotUrlFor(fb.screenshot) : `sample://${fb.screenshot}`, width: 1206, height: 2622, expirationDate: '2099-01-01T00:00:00Z' }]
      : [];
  }
  return {
    data: {
      type, id: fb.id, attributes,
      relationships: { build: { data: { type: 'builds', id: fb.build } }, tester: { data: { type: 'betaTesters', id: fb.tester } } }
    },
    included: [
      { type: 'builds', id: fb.build, attributes: { version: build.version, uploadedDate: build.uploadedDate } },
      { type: 'betaTesters', id: fb.tester, attributes: tester }
    ]
  };
}

/** Returns the crash log Apple's `/crashLog` endpoint would return. */
export function sampleCrashLog(feedbackId, extra = null) {
  const fb = extra?.id === feedbackId ? extra : FEEDBACK.find((f) => f.id === feedbackId);
  return fb?.crashLog ? { data: { type: 'betaCrashLogs', id: `${feedbackId}-LOG`, attributes: { logText: fb.crashLog } } } : null;
}

/** Returns the Apple API response for a build (include=preReleaseVersion,app,buildBetaDetail). */
export function sampleBuildResponse(buildId) {
  const build = SAMPLE_BUILDS[buildId];
  if (!build) return null;
  return {
    data: {
      type: 'builds', id: buildId,
      attributes: { version: build.version, uploadedDate: build.uploadedDate, processingState: 'VALID' },
      relationships: {
        preReleaseVersion: { data: { type: 'preReleaseVersions', id: build.pre.id } },
        app: { data: { type: 'apps', id: SAMPLE_APP.id } },
        buildBetaDetail: { data: { type: 'buildBetaDetails', id: `${buildId}-BETA` } }
      }
    },
    included: [build.pre, SAMPLE_APP, { type: 'buildBetaDetails', id: `${buildId}-BETA`, attributes: { externalBuildState: build.external } }]
  };
}

/** App Store versions and the state they are in after the sample story. */
const VERSIONS = {
  'SAMPLE-ASV-140': { versionString: '1.4.0', build: 'SAMPLE-BUILD-214' },
  'SAMPLE-ASV-141': { versionString: '1.4.1', build: 'SAMPLE-BUILD-215' }
};

export function sampleAppStoreVersionResponse(versionId, state) {
  const v = VERSIONS[versionId];
  if (!v) return null;
  return {
    data: {
      type: 'appStoreVersions', id: versionId,
      attributes: { versionString: v.versionString, platform: 'IOS', appVersionState: state, releaseType: 'MANUAL' },
      relationships: { app: { data: { type: 'apps', id: SAMPLE_APP.id } }, build: { data: { type: 'builds', id: v.build } } }
    },
    included: [SAMPLE_APP, { type: 'builds', id: v.build, attributes: { version: SAMPLE_BUILDS[v.build].version } }]
  };
}

/** Returns the buildUploads response (include=build) for a build-upload event. */
export function sampleBuildUploadResponse(uploadId) {
  const buildId = uploadId.replace('-UPLOAD', '');
  const build = SAMPLE_BUILDS[buildId];
  if (!build) return null;
  return {
    data: {
      type: 'buildUploads', id: uploadId,
      attributes: { cfBundleShortVersionString: build.pre.attributes.version, cfBundleVersion: build.version, platform: 'IOS', state: { state: 'COMPLETE', errors: [], warnings: [], infos: [] } },
      relationships: { build: { data: { type: 'builds', id: buildId } } }
    },
    included: [{ type: 'builds', id: buildId, attributes: { version: build.version } }]
  };
}

/** Returns the buildBetaDetails response (include=build) for a beta-review event. */
export function sampleBuildBetaDetailResponse(detailId) {
  const buildId = detailId.replace('-BETA', '');
  const build = SAMPLE_BUILDS[buildId];
  if (!build) return null;
  return {
    data: { type: 'buildBetaDetails', id: detailId, attributes: { externalBuildState: build.external }, relationships: { build: { data: { type: 'builds', id: buildId } } } },
    included: [{ type: 'builds', id: buildId, attributes: { version: build.version } }]
  };
}

/** App Review rejection details shown in the sample (Apple sends these via Resolution Center). */
export const SAMPLE_REJECTION = {
  'SAMPLE-ASV-140': {
    guideline: 'Guideline 2.1 - Performance - App Completeness',
    message: 'We were unable to sign in with Apple on iPhone running iOS 26.2. The app crashed after we tapped "Sign in with Apple". Please resolve this issue and resubmit.'
  }
};

/**
 * The sample "story", as the ordered list of webhook deliveries Apple would
 * send. `attributes` matches Apple's payload for each event type.
 */
export function sampleWebhookEvents() {
  let n = 0;
  const ev = (type, instanceType, instanceId, attributes) => ({
    data: { type, id: eventId(++n), version: 1, attributes, relationships: { instance: { data: { type: instanceType, id: instanceId } } } }
  });
  return [
    ev('buildUploadStateUpdated', 'buildUploads', 'SAMPLE-BUILD-214-UPLOAD', { newState: 'COMPLETE' }),
    ev('buildBetaDetailExternalBuildStateUpdated', 'buildBetaDetails', 'SAMPLE-BUILD-214-BETA', { newExternalBuildState: 'BETA_APPROVED', oldExternalBuildState: 'IN_BETA_REVIEW', timestamp: '2026-12-01T20:00:00Z' }),
    ...FEEDBACK.filter((f) => f.build === 'SAMPLE-BUILD-214').map((f) => ev(
      f.type === 'crash' ? 'betaFeedbackCrashSubmissionCreated' : 'betaFeedbackScreenshotSubmissionCreated',
      f.type === 'crash' ? 'betaFeedbackCrashSubmissions' : 'betaFeedbackScreenshotSubmissions',
      f.id, { timestamp: f.at })),
    ev('appStoreVersionAppVersionStateUpdated', 'appStoreVersions', 'SAMPLE-ASV-140', { newValue: 'WAITING_FOR_REVIEW', oldValue: 'READY_FOR_REVIEW', timestamp: '2026-12-03T12:00:00Z' }),
    ev('appStoreVersionAppVersionStateUpdated', 'appStoreVersions', 'SAMPLE-ASV-140', { newValue: 'REJECTED', oldValue: 'IN_REVIEW', timestamp: '2026-12-04T09:30:00Z' }),
    ev('buildUploadStateUpdated', 'buildUploads', 'SAMPLE-BUILD-215-UPLOAD', { newState: 'COMPLETE' }),
    ...FEEDBACK.filter((f) => f.build === 'SAMPLE-BUILD-215').map((f) => ev(
      'betaFeedbackScreenshotSubmissionCreated', 'betaFeedbackScreenshotSubmissions', f.id, { timestamp: f.at })),
    ev('appStoreVersionAppVersionStateUpdated', 'appStoreVersions', 'SAMPLE-ASV-141', { newValue: 'WAITING_FOR_REVIEW', oldValue: 'READY_FOR_REVIEW', timestamp: '2026-12-07T12:00:00Z' })
  ];
}

// ---- "Try it yourself": a report the user writes, sent through the real pipeline ----

/** Devices a "Try it yourself" report can come from (keys of `devices`). */
export const TRY_DEVICES = [
  { value: 'pro16', label: 'iPhone 16 Pro, iOS 26.2' },
  { value: 'air', label: 'iPhone Air, iOS 26.2' },
  { value: 'i15', label: 'iPhone 15, iOS 26.1' },
  { value: 'se3', label: 'iPhone SE (3rd gen), iOS 18.7' },
  { value: 'ipad', label: 'iPad Air 11" (M2), iOS 26.2' }
];

/** Where a simulated crash happened. The first matches the sample login crash. */
export const TRY_CRASH_LOCATIONS = [
  { value: 'auth', label: 'AuthCoordinator.swift:88 (same place as the login crash)', frame: 'AuthCoordinator.handleAppleCredential(_:) + 412 (AuthCoordinator.swift:88)' },
  { value: 'stats', label: 'StatsChartView.swift:212 (somewhere new)', frame: 'StatsChartView.monthlyBuckets(for:) + 188 (StatsChartView.swift:212)' }
];

/**
 * A feedback item for a report typed on the settings page. It belongs to the
 * sample app (build 214 or 215), so "Remove sample data" cleans it up too.
 */
export function tryItFeedback({ id, comment, device, build, crashAt, at }) {
  const crash = TRY_CRASH_LOCATIONS.find((c) => c.value === crashAt);
  return {
    id,
    type: crash ? 'crash' : 'screenshot',
    build: build === '215' ? 'SAMPLE-BUILD-215' : 'SAMPLE-BUILD-214',
    tester: `${id}-TESTER`,
    testerInfo: { firstName: 'Simulated', lastName: 'Tester', email: null },
    device: devices[device] ? device : 'pro16',
    at,
    comment,
    battery: 64,
    connection: 'WIFI',
    crashLog: crash
      ? `Exception Type:  EXC_BREAKPOINT (SIGTRAP)\nTermination Reason: SIGNAL 5 Trace/BPT trap: 5\n\nThread 0 Crashed:\n0  libswiftCore.dylib  _assertionFailure(_:_:file:line:flags:) + 1388\n1  HabitGarden  ${crash.frame}\n2  SwiftUICore  ViewGraph.updateOutputs(async:) + 220`
      : undefined
  };
}
