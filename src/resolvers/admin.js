/**
 * Backend for the Mobile Release Desk settings page (jira:adminPage).
 * The page itself is only visible to Jira admins; every call that changes
 * something also re-checks that the caller has the ADMINISTER permission.
 */
import Resolver from '@forge/resolver';
import { webTrigger, fetch } from '@forge/api';
import crypto from 'node:crypto';
import { jiraAsApp, jiraAsUser, store as makeStore, ascClientFromSettings, sampleClient } from '../platform.js';
import { AscApiClient, SampleClient } from '../apple/client.js';
import { SUBSCRIBED_EVENT_TYPES, parseWebhookEvent, buildWebhookEvent } from '../apple/events.js';
import { signLikeApple } from '../apple/auth.js';
import { processEvent, SAMPLE_LABEL } from '../pipeline.js';
import { deliver } from '../webhook.js';
import { sampleWebhookEvents, tryItFeedback, TRY_DEVICES, TRY_CRASH_LOCATIONS } from '../sample/fixtures.js';

const resolver = new Resolver();
const WEBHOOK_KEY = 'asc-webhook';

/** Throws unless the current user is a Jira administrator. */
async function requireAdmin() {
  const res = await jiraAsUser().call('GET', '/rest/api/3/mypermissions?permissions=ADMINISTER');
  if (!res?.permissions?.ADMINISTER?.havePermission) {
    throw new Error('Only Jira administrators can change Mobile Release Desk settings.');
  }
}

/** Wraps a handler so the UI always receives { ok, ... } or { ok: false, error }. */
const safe = (fn) => async (req) => {
  try {
    return { ok: true, ...(await fn(req)) };
  } catch (error) {
    console.error(error.stack || error.message);
    return { ok: false, error: error.message };
  }
};

resolver.define('getSettings', safe(async () => {
  const store = makeStore();
  const [config, creds, secret, bugs, feedback, versions, builds, activity, projects] = await Promise.all([
    store.getConfig(), store.getAscCredentials(), store.getWebhookSecret(), store.listBugs(), store.listFeedback(),
    store.listVersions(), store.listBuilds(), store.listActivity(25), jiraAsUser().listProjects()
  ]);
  return {
    config,
    projects,
    ascConfigured: Boolean(creds),
    ascKeyId: creds?.keyId || null,
    webhookReady: Boolean(secret),
    webhookUrl: await webTrigger.getUrl(WEBHOOK_KEY),
    stats: {
      bugs: bugs.length,
      reports: feedback.length,
      merged: feedback.filter((f) => f.merged).length,
      builds: builds.length,
      versions: versions.length,
      sampleLoaded: bugs.some((b) => b.sample)
    },
    sampleEventCount: sampleWebhookEvents().length,
    tryOptions: { devices: TRY_DEVICES, crashLocations: TRY_CRASH_LOCATIONS.map(({ value, label }) => ({ value, label })) },
    activity
  };
}));

resolver.define('saveProject', safe(async ({ payload }) => {
  await requireAdmin();
  const project = await jiraAsUser().getProject(payload.projectKey);
  if (!project) throw new Error(`Project ${payload.projectKey} not found`);
  // Tester bugs need a Bug or Task type. Product Discovery ("Idea" only) and
  // similar projects would silently get the wrong kind of work item.
  const usable = project.issueTypes.some((t) => !t.subtask && ['bug', 'task'].includes(t.name.toLowerCase()));
  if (!usable) throw new Error(`${project.name} has no Bug or Task work type. Choose a software or business project.`);
  const config = await makeStore().updateConfig({ projectKey: project.key, projectName: project.name });
  return { config };
}));

/** Saves the App Store Connect API key after proving it works by listing apps. */
resolver.define('saveAscCredentials', safe(async ({ payload }) => {
  await requireAdmin();
  const creds = { keyId: (payload.keyId || '').trim(), issuerId: (payload.issuerId || '').trim(), privateKey: payload.privateKey || '' };
  if (!creds.keyId || !creds.privateKey.includes('PRIVATE KEY')) throw new Error('Enter the Key ID and paste the full contents of the .p8 file.');
  const apps = await new AscApiClient(creds, fetch).listApps();
  const store = makeStore();
  await store.setAscCredentials(creds);
  return { apps };
}));

resolver.define('listAscApps', safe(async () => {
  const client = await ascClientFromSettings(makeStore());
  if (!client) throw new Error('Connect an App Store Connect API key first.');
  return { apps: await client.listApps() };
}));

resolver.define('clearAscCredentials', safe(async () => {
  await requireAdmin();
  await makeStore().clearAscCredentials();
  return {};
}));

/**
 * Creates the App Store Connect webhook for the chosen app, pointing at our
 * web trigger, with a freshly generated shared secret.
 */
resolver.define('connectApp', safe(async ({ payload }) => {
  await requireAdmin();
  const store = makeStore();
  const client = await ascClientFromSettings(store);
  if (!client) throw new Error('Connect an App Store Connect API key first.');
  const secret = crypto.randomBytes(32).toString('hex');
  const url = await webTrigger.getUrl(WEBHOOK_KEY);
  const webhook = await client.createWebhook({ appId: payload.appId, url, secret, eventTypes: SUBSCRIBED_EVENT_TYPES });
  await store.setWebhookSecret(secret);
  const config = await store.updateConfig({ ascAppId: payload.appId, ascAppName: payload.appName, ascWebhookId: webhook?.data?.id || null });
  await store.logActivity({ kind: 'setup', message: `Connected ${payload.appName || payload.appId}: App Store Connect will now send TestFlight and App Review events here.` });
  return { config };
}));

/**
 * Replays ONE sample webhook through the real pipeline. The settings page
 * calls this once per event and shows progress, keeping each call well under
 * the 25-second resolver limit.
 */
resolver.define('loadSampleStep', safe(async ({ payload }) => {
  await requireAdmin();
  const events = sampleWebhookEvents();
  const index = Number(payload.index);
  if (!(index >= 0 && index < events.length)) throw new Error('No such sample event');
  const event = parseWebhookEvent(JSON.stringify(events[index]));
  const result = await processEvent(event, { jira: jiraAsApp(), store: makeStore(), client: sampleClient(), sample: true });
  return { index, total: events.length, eventType: event.type, result };
}));

/**
 * "Try it yourself": turns a report typed on the settings page into an Apple
 * webhook delivery for the sample app, signs it, and hands it to the same
 * deliver() the web trigger uses. Verification, parsing, duplicate matching
 * and Jira writes all run for real; only the Apple API answers come from the
 * sample client.
 */
resolver.define('tryReport', safe(async ({ payload }) => {
  await requireAdmin();
  const comment = String(payload.comment || '').trim().slice(0, 1000);
  if (!comment && !payload.crashAt) throw new Error('Type what the tester saw, or choose a crash location.');
  const id = `SAMPLE-TRY-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const at = new Date().toISOString();
  const feedback = tryItFeedback({ id, comment, device: payload.device, build: payload.build, crashAt: payload.crashAt, at });
  const crash = feedback.type === 'crash';
  const body = JSON.stringify(buildWebhookEvent({
    type: crash ? 'betaFeedbackCrashSubmissionCreated' : 'betaFeedbackScreenshotSubmissionCreated',
    eventId: crypto.randomUUID(),
    instanceType: crash ? 'betaFeedbackCrashSubmissions' : 'betaFeedbackScreenshotSubmissions',
    instanceId: id,
    attributes: { timestamp: at }
  }));
  const secret = crypto.randomBytes(32).toString('hex');
  const response = await deliver(
    { method: 'POST', headers: { 'x-apple-signature': signLikeApple(body, secret) }, body },
    { store: makeStore(), secret, jira: jiraAsApp(), getClient: async () => new SampleClient({ extraFeedback: feedback }), sample: true }
  );
  const result = JSON.parse(response.body);
  if (response.statusCode !== 200) throw new Error(result.error || `Delivery failed with ${response.statusCode}`);
  const saved = await makeStore().getFeedback(id);
  return { result, merged: Boolean(saved?.merged), matchScore: saved?.matchScore ?? null, crashSignature: saved?.crashSignature ?? null };
}));

/** Deletes every Jira issue and version the sample created, then the stored records. */
resolver.define('removeSampleData', safe(async () => {
  await requireAdmin();
  const jira = jiraAsApp();
  const store = makeStore();
  const issues = await jira.search(`labels = "${SAMPLE_LABEL}" ORDER BY created DESC`, ['summary'], 100);
  let deletedIssues = 0;
  const failures = [];
  for (const issue of issues) {
    try {
      await jira.deleteIssue(issue.key);
      deletedIssues += 1;
    } catch (error) {
      failures.push(`${issue.key}: ${error.status || error.message}`);
    }
  }
  let deletedVersions = 0;
  for (const version of await store.listVersions()) {
    if (version.sample && version.jiraVersionId) {
      try {
        await jira.deleteVersion(version.jiraVersionId);
        deletedVersions += 1;
      } catch (error) {
        failures.push(`version ${version.versionString}: ${error.status || error.message}`);
      }
    }
  }
  const records = await store.deleteSampleRecords();
  return { deletedIssues, deletedVersions, records, failures };
}));

export const handler = resolver.getDefinitions();
