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

/**
 * Returns the subset of issue keys the current user can see in Jira.
 * Uses bulk fetch rather than a `key in (...)` search: JQL fails the whole
 * query when one key was deleted, while bulk fetch reports it separately.
 */
async function visibleTo(keys) {
  const jira = jiraAsUser();
  const visible = new Set();
  for (let i = 0; i < keys.length; i += 100) {
    const chunk = keys.slice(i, i + 100);
    const res = await jira.call('POST', '/rest/api/3/issue/bulkfetch', { issueIdsOrKeys: chunk, fields: ['summary'] });
    for (const issue of res?.issues || []) visible.add(issue.key);
  }
  return keys.filter((k) => visible.has(k));
}

/** True when the current user can browse the project Mobile Release Desk files into. */
async function canBrowseProject(projectKey) {
  if (!projectKey) return true;
  const res = await jiraAsUser().call('GET', `/rest/api/3/mypermissions?projectKey=${encodeURIComponent(projectKey)}&permissions=BROWSE_PROJECTS`, undefined, { allow404: true });
  return Boolean(res?.permissions?.BROWSE_PROJECTS?.havePermission);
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
  const store = makeStore();
  const { projectKey } = await store.getConfig();
  if (!(await canBrowseProject(projectKey))) {
    return { count: 0, versions: [], message: 'You do not have permission to see the Jira project Mobile Release Desk files into.' };
  }
  const versions = await releaseStatus(store, { version });
  return { count: versions.length, versions };
}
