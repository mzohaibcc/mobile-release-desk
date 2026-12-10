/**
 * Rovo actions. The same functions power the Rovo agent in Jira and the
 * rovo:mcp tools that Claude Code, Cursor and other MCP clients can call.
 *
 * Rovo passes the action inputs at the top level of `payload`, and the issue
 * the user is looking at (if any) in `payload.context.jira.issueKey`.
 * Inputs come from an LLM, so every read is checked against the calling
 * user's Jira permissions before returning data.
 */
import { store as makeStore, jiraAsUser } from '../platform.js';
import { issueFeedback, crashLogs, testerBugs, releaseStatus } from '../views.js';

/** Returns the subset of issue keys the current user can see in Jira. */
async function visibleTo(keys) {
  if (!keys.length) return [];
  const issues = await jiraAsUser().search(`key in (${keys.map((k) => `"${k}"`).join(',')})`, ['summary'], 100);
  return issues.map((i) => i.key);
}

/** Picks the issue key from the inputs, or from the issue the user has open. */
function issueKeyFrom(payload) {
  const raw = payload.issueKey || payload.context?.jira?.issueKey || '';
  const match = String(raw).toUpperCase().match(/[A-Z][A-Z0-9_]+-\d+/);
  return match ? match[0] : null;
}

const notFound = (issueKey) => ({
  issueKey,
  found: false,
  message: `${issueKey} has no TestFlight reports from Mobile Release Desk, or you do not have permission to see it.`
});

/** GET: all tester reports merged into one Jira issue. */
export async function getTesterFeedback(payload) {
  const issueKey = issueKeyFrom(payload);
  if (!issueKey) return { found: false, message: 'Tell me which Jira issue, for example HG-12.' };
  if (!(await visibleTo([issueKey])).length) return notFound(issueKey);
  const data = await issueFeedback(makeStore(), issueKey);
  return data ? { found: true, ...data } : notFound(issueKey);
}

/** GET: crash logs for an issue, for debugging in an IDE via MCP. */
export async function getCrashLogs(payload) {
  const issueKey = issueKeyFrom(payload);
  if (!issueKey) return { found: false, message: 'Tell me which Jira issue, for example HG-12.' };
  if (!(await visibleTo([issueKey])).length) return notFound(issueKey);
  const logs = await crashLogs(makeStore(), issueKey);
  if (!logs?.length) return { issueKey, found: false, message: `No crash logs were reported for ${issueKey}.` };
  return { issueKey, found: true, crashLogs: logs };
}

/** GET: tester bugs for a build or version, most reported first. */
export async function listTesterBugs(payload) {
  const build = payload.build ? String(payload.build).replace(/[^0-9.]/g, '') : undefined;
  const version = payload.version ? String(payload.version).replace(/^v/i, '') : undefined;
  const bugs = await testerBugs(makeStore(), visibleTo, { build, version });
  return {
    filter: { build: build || 'any', version: version || 'any' },
    count: bugs.length,
    bugs,
    note: bugs.length ? undefined : 'No tester bugs match. Check the build number or load sample data on the settings page.'
  };
}

/** GET: App Store review and TestFlight status for versions and builds. */
export async function getReleaseStatus(payload) {
  const version = payload.version ? String(payload.version).replace(/^v/i, '') : undefined;
  const versions = await releaseStatus(makeStore(), { version });
  return { count: versions.length, versions };
}
