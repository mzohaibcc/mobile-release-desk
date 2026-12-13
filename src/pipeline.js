/**
 * The event pipeline: turns one App Store Connect webhook event into Jira work.
 *
 *   TestFlight feedback      -> new Jira bug, or a "+1" comment on a matching bug
 *   Build uploaded            -> build record + Jira version for its marketing version
 *   TestFlight review result  -> build record; a rejection becomes a Jira task
 *   App Store version state   -> Jira version description/release; a rejection
 *                                becomes a Jira task that points at the likely cause
 *
 * Real deliveries and sample data both call `processEvent`; only the Apple
 * client differs (AscApiClient vs SampleClient).
 */
import { createHash } from 'node:crypto';
import { tokenize, findDuplicate, crashSignature } from './core/similarity.js';
import { normalizeFeedback, normalizeBuild, normalizeAppStoreVersion, stateLabel, REJECTED_VERSION_STATES, RELEASED_VERSION_STATES } from './apple/normalize.js';
import { JiraClient } from './jira/client.js';
import * as adf from './jira/adf.js';

export const ISSUE_PROPERTY = 'mrd-feedback';
export const SAMPLE_LABEL = 'mrd-sample';

/** Error thrown when the admin has not chosen a Jira project yet. */
export class NotConfiguredError extends Error {}

/**
 * @param {object} event  output of parseWebhookEvent()
 * @param {object} deps   { jira: JiraClient (as app), store: Store, client: Apple client, sample: boolean }
 * @returns {Promise<{status: string, message: string, issueKey?: string}>}
 */
export async function processEvent(event, deps) {
  const { store, sample = false } = deps;
  if (event.kind === 'ignored') {
    return { status: 'ignored', message: `Ignored event type ${event.type}` };
  }
  if (await store.wasEventProcessed(event.eventId)) {
    return { status: 'duplicate', message: `Event ${event.eventId} was already processed` };
  }

  const config = await store.getConfig();
  if (!config.projectKey) throw new NotConfiguredError('Choose a Jira project on the Mobile Release Desk settings page first.');
  const project = await deps.jira.getProject(config.projectKey);
  if (!project) throw new NotConfiguredError(`Jira project ${config.projectKey} was not found or the app cannot see it.`);
  const ctx = { ...deps, project, sample };

  let result;
  switch (event.kind) {
    case 'feedback-screenshot':
    case 'feedback-crash':
      result = await handleFeedback(event, ctx);
      break;
    case 'build-upload':
      result = await handleBuildUpload(event, ctx);
      break;
    case 'beta-review':
      result = await handleBetaReview(event, ctx);
      break;
    case 'app-version':
      result = await handleAppVersion(event, ctx);
      break;
    default:
      result = { status: 'ignored', message: `No handler for ${event.kind}` };
  }

  await store.markEventProcessed(event.eventId, result.message, sample);
  await store.logActivity({ kind: event.kind, message: result.message, issueKey: result.issueKey || null, sample });
  return result;
}

// ---------------------------------------------------------------------------
// Builds
// ---------------------------------------------------------------------------

/** Loads (and caches) what we know about a build: number, marketing version, app. */
async function loadBuild(buildId, { store, client, sample }, patch = {}) {
  const response = await client.getBuild(buildId);
  if (!response) return null;
  const build = normalizeBuild(response);
  const existing = (await store.getBuild(build.number)) || { feedbackIds: [], bugKeys: [], history: [] };
  const record = {
    ...existing,
    id: build.id,
    number: build.number,
    marketingVersion: build.marketingVersion,
    appName: build.app?.name || existing.appName || null,
    bundleId: build.app?.bundleId || existing.bundleId || null,
    processingState: build.processingState,
    externalBetaState: build.externalBetaState,
    uploadedDate: build.uploadedDate,
    sample,
    ...patch
  };
  await store.saveBuild(record);
  return record;
}

const buildLabel = (build) => (build?.marketingVersion ? `${build.marketingVersion} (${build.number})` : `build ${build?.number ?? '?'}`);

async function handleBuildUpload(event, ctx) {
  const buildId = await ctx.client.getBuildIdForUpload(event.instanceId);
  if (!buildId) return { status: 'skipped', message: `Build upload ${event.instanceId} not found in App Store Connect` };
  const existing = await loadBuild(buildId, ctx);
  const build = await recordBuildState(existing, 'upload', event.newState, ctx);
  // Make sure the marketing version exists in Jira so bugs can be tied to it.
  if (build.marketingVersion) {
    await ensureJiraVersion(build.marketingVersion, ctx, `Builds uploaded via App Store Connect. Latest: build ${build.number}.`);
  }
  return { status: 'ok', message: `${build.appName || 'App'} ${buildLabel(build)}: ${stateLabel(event.newState)}` };
}

async function handleBetaReview(event, ctx) {
  const buildId = await ctx.client.getBuildIdForBetaDetail(event.instanceId);
  if (!buildId) return { status: 'skipped', message: `TestFlight build ${event.instanceId} not found` };
  const loaded = await loadBuild(buildId, ctx, { externalBetaState: event.newState });
  const build = await recordBuildState(loaded, 'testflight', event.newState, ctx);

  if (event.newState === 'BETA_REJECTED') {
    const issueType = JiraClient.pickIssueType(ctx.project, ['Task', 'Bug']);
    const created = await ctx.jira.createIssue({
      projectId: ctx.project.id,
      issueTypeId: issueType.id,
      summary: `[TestFlight] Beta review rejected for ${buildLabel(build)}`,
      description: adf.doc(
        adf.panel('error', adf.paragraph(adf.strong('Apple rejected this build in TestFlight beta review.'))),
        adf.paragraph(adf.text('Open App Store Connect → TestFlight to read the reviewer notes, fix the issue and resubmit.')),
        adf.bulletList([adf.field('App', build.appName), adf.field('Build', buildLabel(build))])
      ),
      labels: labelsFor(ctx, ['testflight', 'beta-review', `build-${build.number}`])
    });
    return { status: 'ok', issueKey: created.key, message: `TestFlight review rejected ${buildLabel(build)} → created ${created.key}` };
  }
  return { status: 'ok', message: `${build.appName || 'App'} ${buildLabel(build)}: ${stateLabel(event.newState)}` };
}

async function recordBuildState(build, field, state, { store }) {
  const history = [...(build.history || []), { field, state, at: new Date().toISOString() }].slice(-20);
  const next = { ...build, history, ...(field === 'upload' ? { uploadState: state } : {}) };
  await store.saveBuild(next);
  return next;
}

// ---------------------------------------------------------------------------
// Jira versions mirror App Store versions
// ---------------------------------------------------------------------------

async function ensureJiraVersion(versionString, ctx, description) {
  const existing = await ctx.store.getVersion(versionString);
  if (existing?.jiraVersionId) return existing;
  try {
    const jiraVersion = await ctx.jira.ensureVersion(ctx.project, versionString, description);
    const record = { ...(existing || { versionString, history: [] }), jiraVersionId: jiraVersion.id, sample: ctx.sample };
    await ctx.store.saveVersion(record);
    return record;
  } catch (error) {
    // Version management needs project-admin rights; keep working without it.
    console.warn(`Could not create Jira version ${versionString}: ${error.message}`);
    const record = { ...(existing || { versionString, history: [] }), sample: ctx.sample };
    await ctx.store.saveVersion(record);
    return record;
  }
}

async function handleAppVersion(event, ctx) {
  const response = await ctx.client.getAppStoreVersion(event.instanceId, event.newState);
  if (!response) return { status: 'skipped', message: `App Store version ${event.instanceId} not found` };
  const version = normalizeAppStoreVersion(response);
  // The webhook carries the state at the moment of the change; prefer it over a later read.
  const state = event.newState || version.state;
  const record = await ensureJiraVersion(version.versionString, ctx, `App Store: ${stateLabel(state)}`);
  const history = [...(record.history || []), { state, at: event.timestamp || new Date().toISOString() }].slice(-30);
  const next = { ...record, appStoreVersionId: version.id, state, history, buildNumber: version.buildNumber, appName: version.app?.name || record.appName || null, sample: ctx.sample };

  if (next.jiraVersionId) {
    const fields = { description: `App Store: ${stateLabel(state)}${version.buildNumber ? ` · build ${version.buildNumber}` : ''}` };
    if (RELEASED_VERSION_STATES.has(state)) {
      fields.released = true;
      fields.releaseDate = new Date().toISOString().slice(0, 10);
    }
    try {
      await ctx.jira.updateVersion(next.jiraVersionId, fields);
    } catch (error) {
      console.warn(`Could not update Jira version: ${error.message}`);
    }
  }

  let issueKey;
  let message = `${next.appName || 'App'} ${version.versionString}: ${stateLabel(state)}`;
  if (REJECTED_VERSION_STATES.has(state)) {
    issueKey = await createRejectionTask(version, state, next, ctx);
    next.rejectionTaskKey = issueKey;
    message += ` → created ${issueKey}`;
  }
  await ctx.store.saveVersion(next);
  return { status: 'ok', issueKey, message };
}

/**
 * Creates a task for an App Review rejection and ranks the open tester bugs
 * from the same build by how closely they match Apple's rejection message.
 */
async function createRejectionTask(version, state, record, ctx) {
  const rejection = await ctx.client.getRejectionDetails(version.id);
  const bugs = (await ctx.store.listBugs()).filter((b) => !version.buildNumber || (b.builds || []).includes(version.buildNumber));
  const ranked = rejection?.message
    ? bugs.map((b) => ({ bug: b, match: findDuplicate(tokenize(rejection.message), [{ issueKey: b.issueKey, tokens: b.tokens }], { threshold: 0.1, minJaccard: 0 }) }))
      .filter((r) => r.match).sort((a, b) => b.match.score - a.match.score)
    : [];
  const likely = ranked[0]?.bug || null;

  const issueType = JiraClient.pickIssueType(ctx.project, ['Task', 'Bug']);
  const content = [
    adf.panel('error', adf.paragraph(adf.strong(`App Review: ${stateLabel(state)}`), adf.text(` for version ${version.versionString}${version.buildNumber ? ` (build ${version.buildNumber})` : ''}.`))),
    rejection?.guideline ? adf.paragraph(adf.strong(rejection.guideline)) : null,
    rejection?.message ? adf.blockquote(rejection.message) : adf.paragraph(adf.text('Open App Store Connect → App Review to read Apple\'s message in the Resolution Center.')),
    likely ? adf.panel('note', adf.paragraph(adf.strong('Likely cause: '), adf.text(`${likely.issueKey}, "${likely.summary}". Testers reported it ${likely.reports.length} time(s); it shares the words "${ranked[0].match.shared.join('", "')}" with Apple's message.`))) : null,
    bugs.length ? adf.heading(3, `Open tester bugs on this build (${bugs.length})`) : null,
    bugs.length ? adf.bulletList(bugs.map((b) => [adf.text(`${b.issueKey}: ${b.summary} (${b.reports.length} report${b.reports.length === 1 ? '' : 's'})`)])) : null
  ];
  const created = await ctx.jira.createIssue({
    projectId: ctx.project.id,
    issueTypeId: issueType.id,
    summary: `[App Review] ${version.versionString} ${stateLabel(state).toLowerCase()}${rejection?.guideline ? `: ${rejection.guideline}` : ''}`,
    description: adf.doc(...content),
    labels: labelsFor(ctx, ['app-review', 'rejected', `v${version.versionString}`])
  });
  if (record.jiraVersionId) {
    await ctx.jira.tryUpdateFields(created.key, { fixVersions: [{ add: { id: record.jiraVersionId } }] });
  }
  return created.key;
}

// ---------------------------------------------------------------------------
// TestFlight feedback
// ---------------------------------------------------------------------------

const labelsFor = (ctx, labels) => (ctx.sample ? [...labels, SAMPLE_LABEL] : labels);

/** Short, readable Jira summary from a tester comment. */
export function summaryFor(feedback) {
  const prefix = feedback.kind === 'crash' ? '[Crash]' : '[TestFlight]';
  // Testers often open with praise ("Love the new animation!") before the problem,
  // so prefer the first sentence that sounds like a problem.
  const sentences = (feedback.comment || '').split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  const PROBLEM = /\b(crash|crashes|crashed|freez|stuck|broken|bug|error|fail|not|n't|nothing|never|wrong|cut off|invisible|missing|slow|can't|cannot|won't|doesn't|unable)\w*/i;
  const chosen = (sentences.find((s) => PROBLEM.test(s)) || sentences[0] || '')
    .replace(/^[A-Za-z ]{2,20}:\s+/, '')   // "Small thing: the button..." -> "the button..."
    .replace(/[.!]+$/, '');
  const sentence = chosen ? chosen[0].toUpperCase() + chosen.slice(1) : '';
  const crashed = feedback.crashSignature ? `App crashed in ${feedback.crashSignature}` : `App crashed on ${feedback.device.name}`;
  const body = sentence || (feedback.kind === 'crash' ? crashed : `Feedback from ${feedback.device.name}`);
  return `${prefix} ${body.length > 120 ? `${body.slice(0, 117)}...` : body}`;
}

/** ADF blocks describing one tester report (used in descriptions and +1 comments). */
function reportBlocks(feedback, build, { heading = null } = {}) {
  const d = feedback.device;
  return [
    heading ? adf.heading(3, heading) : null,
    adf.blockquote(feedback.comment || '(the tester left no comment)'),
    adf.bulletList([
      adf.field('App', build?.appName ? `${build.appName} ${buildLabel(build)}` : buildLabel(build)),
      adf.field('Device', [d.name, d.osVersion ? `${d.platform === 'IOS' || !d.platform ? 'iOS' : d.platform} ${d.osVersion}` : null].filter(Boolean).join(', ')),
      adf.field('Tester', [feedback.tester.name, feedback.tester.email && `<${feedback.tester.email}>`].filter(Boolean).join(' ')),
      adf.field('Submitted', feedback.createdDate ? new Date(feedback.createdDate).toUTCString() : null),
      adf.field('Conditions', [
        d.batteryPercentage != null ? `battery ${d.batteryPercentage}%` : null,
        d.connectionType ? d.connectionType.replace('_', ' ').toLowerCase() : null,
        d.diskFreeGb != null ? `${d.diskFreeGb} GB free` : null,
        d.appUptimeSeconds != null ? `app open ${d.appUptimeSeconds}s` : null,
        d.locale
      ].filter(Boolean).join(' · '))
    ]),
    feedback.crashLog ? adf.heading(4, 'Crash log') : null,
    feedback.crashLog ? adf.codeBlock(feedback.crashLog.slice(0, 6000)) : null
  ];
}

/** Attaches every screenshot from the report; failures are logged, not fatal. */
async function attachScreenshots(issueKey, feedback, ctx) {
  const attached = [];
  for (const [i, shot] of feedback.screenshots.entries()) {
    try {
      const bytes = await ctx.client.downloadScreenshot(shot.url);
      const name = `testflight-${feedback.build.number || 'build'}-${feedback.id.slice(-6)}${feedback.screenshots.length > 1 ? `-${i + 1}` : ''}.png`;
      await ctx.jira.addAttachment(issueKey, name, bytes, 'image/png');
      attached.push(name);
    } catch (error) {
      console.warn(`Screenshot for ${feedback.id} not attached: ${error.message}`);
    }
  }
  return attached;
}

/** Issue property indexed by the jira:entityProperty module, so JQL can find tester bugs. */
function issuePropertyFor(bug) {
  return {
    kind: bug.kind,
    buildNumber: bug.builds[bug.builds.length - 1] || '',
    builds: bug.builds.join(' '),
    appVersion: bug.appVersion || '',
    reportCount: bug.reports.length,
    testerCount: bug.testers.length,
    lastReportAt: bug.lastReportAt
  };
}

/**
 * Pseudonymous tester id: a salted SHA-256 of Apple's tester id (or email or
 * name when Apple sends no id), cut to 16 hex characters. Enough to count
 * unique testers; useless for finding out who they are.
 */
async function testerKeyFor(tester, store) {
  const identity = tester.id || (tester.email && tester.email.toLowerCase()) || tester.name;
  if (!identity) return null;
  const salt = await store.getTesterSalt();
  return createHash('sha256').update(`${salt}:${identity}`).digest('hex').slice(0, 16);
}

async function handleFeedback(event, ctx) {
  const kind = event.kind === 'feedback-crash' ? 'crash' : 'screenshot';
  const existing = await ctx.store.getFeedback(event.instanceId);
  if (existing?.issueKey) {
    return { status: 'duplicate', issueKey: existing.issueKey, message: `Feedback ${event.instanceId} already filed as ${existing.issueKey}` };
  }

  const response = await ctx.client.getFeedback(kind, event.instanceId);
  if (!response) return { status: 'skipped', message: `Feedback ${event.instanceId} no longer exists in App Store Connect` };
  const crashLog = kind === 'crash' ? await ctx.client.getCrashLog(event.instanceId) : null;
  const feedback = normalizeFeedback(response, { kind, crashLog });
  feedback.crashSignature = crashSignature(feedback.crashLog);
  const testerKey = await testerKeyFor(feedback.tester, ctx.store);
  const build = feedback.build.id ? (await ctx.store.getBuild(feedback.build.number)) || (await loadBuild(feedback.build.id, ctx)) : null;

  const tokens = tokenize(feedback.comment);
  const candidates = (await ctx.store.listBugs()).filter((b) => !feedback.bundleId || !b.bundleId || b.bundleId === feedback.bundleId);
  // Crash reports and screenshot feedback can describe the same bug, so all kinds are compared.
  let match = findDuplicate(tokens, candidates, { crashSignature: feedback.crashSignature });
  // The matching bug may have been deleted in Jira since: forget it and file a new one.
  const issue = match ? await ctx.jira.getIssue(match.issueKey, 'status') : null;
  if (match && !issue) {
    await ctx.store.deleteBug(match.issueKey);
    match = null;
  }

  let issueKey;
  let message;
  if (match) {
    issueKey = match.issueKey;
    const bug = candidates.find((b) => b.issueKey === issueKey);
    const isDone = issue?.fields?.status?.statusCategory?.key === 'done';
    const newBuild = feedback.build.number && !bug.builds.includes(feedback.build.number);
    const reportNumber = bug.reports.length + 1;

    await ctx.jira.addComment(issueKey, adf.doc(
      adf.panel(isDone ? 'warning' : 'info', adf.paragraph(
        adf.strong(isDone ? 'Possible regression: ' : `Report #${reportNumber}: `),
        adf.text(isDone
          ? `this bug is marked done, but a tester reported it again on ${buildLabel(build)}.`
          : `another tester hit this${newBuild ? ` on a new build, ${buildLabel(build)}` : ''}. ${match.crashSignature
            ? `Same crash location: ${match.crashSignature}.`
            : `Matched on "${match.shared.join('", "')}" (similarity ${match.score}).`}`)
      )),
      ...reportBlocks(feedback, build)
    ));
    await attachScreenshots(issueKey, feedback, ctx);

    const updated = {
      ...bug,
      reports: [...bug.reports, feedback.id],
      builds: newBuild ? [...bug.builds, feedback.build.number] : bug.builds,
      testers: [...new Set([...bug.testers, testerKey].filter(Boolean))],
      devices: [...new Set([...bug.devices, feedback.device.name])],
      osVersions: [...new Set([...(bug.osVersions || []), feedback.device.osVersion].filter(Boolean))],
      crashSignatures: [...new Set([...(bug.crashSignatures || []), feedback.crashSignature].filter(Boolean))],
      lastReportAt: feedback.createdDate,
      sample: ctx.sample
    };
    await ctx.store.saveBug(updated);
    await ctx.jira.setProperty(issueKey, ISSUE_PROPERTY, issuePropertyFor(updated));
    if (newBuild) await ctx.jira.tryUpdateFields(issueKey, { labels: [{ add: `build-${feedback.build.number}` }] });
    message = `Merged ${kind} feedback from another tester into ${issueKey} (now ${updated.reports.length} reports)`;
  } else {
    const issueType = JiraClient.pickIssueType(ctx.project, ['Bug', 'Task']);
    const summary = summaryFor(feedback);
    const created = await ctx.jira.createIssue({
      projectId: ctx.project.id,
      issueTypeId: issueType.id,
      summary,
      description: adf.doc(
        adf.panel(kind === 'crash' ? 'error' : 'info', adf.paragraph(
          adf.strong(kind === 'crash' ? 'Crash reported from TestFlight' : 'Feedback from a TestFlight tester'),
          adf.text('. Filed automatically by Mobile Release Desk. Similar reports from other testers are added below as comments.')
        )),
        ...reportBlocks(feedback, build)
      ),
      labels: labelsFor(ctx, ['testflight', kind === 'crash' ? 'crash' : 'tester-feedback', `build-${feedback.build.number || 'unknown'}`])
    });
    issueKey = created.key;
    await attachScreenshots(issueKey, feedback, ctx);

    // Tie the bug to the Jira version that mirrors the build's marketing version.
    if (build?.marketingVersion) {
      const version = await ensureJiraVersion(build.marketingVersion, ctx, 'Created by Mobile Release Desk');
      if (version.jiraVersionId) await ctx.jira.tryUpdateFields(issueKey, { versions: [{ add: { id: version.jiraVersionId } }] });
    }

    const bug = {
      issueKey,
      summary,
      kind,
      tokens,
      bundleId: feedback.bundleId,
      appName: build?.appName || null,
      appVersion: build?.marketingVersion || null,
      builds: feedback.build.number ? [feedback.build.number] : [],
      reports: [feedback.id],
      testers: [testerKey].filter(Boolean),
      devices: [feedback.device.name],
      osVersions: [feedback.device.osVersion].filter(Boolean),
      crashSignatures: [feedback.crashSignature].filter(Boolean),
      firstReportAt: feedback.createdDate,
      lastReportAt: feedback.createdDate,
      sample: ctx.sample
    };
    await ctx.store.saveBug(bug);
    await ctx.jira.setProperty(issueKey, ISSUE_PROPERTY, issuePropertyFor(bug));
    message = `Filed ${kind} feedback as ${issueKey}: ${summary}`;
  }

  // Keep the feedback itself (minus large crash logs) for the issue panel and Rovo.
  await ctx.store.saveFeedback({
    ...feedback,
    tester: { key: testerKey },
    crashLog: feedback.crashLog ? feedback.crashLog.slice(0, 4000) : null,
    screenshots: feedback.screenshots.map((s) => ({ width: s.width, height: s.height })),
    issueKey,
    merged: Boolean(match),
    matchScore: match?.score ?? null,
    sample: ctx.sample
  });
  if (build) {
    await ctx.store.saveBuild({
      ...build,
      feedbackIds: [...new Set([...(build.feedbackIds || []), feedback.id])],
      bugKeys: [...new Set([...(build.bugKeys || []), issueKey])]
    });
  }
  return { status: 'ok', issueKey, message };
}
