/**
 * Read models shared by the issue panel, the Rovo agent actions and the MCP
 * tools, so all three surfaces always show the same facts.
 * Every function receives `visible(issueKeys)`, which returns the subset of
 * issue keys the current user is allowed to see in Jira.
 */
import { stateLabel } from './apple/normalize.js';

/** Everything known about one Jira issue's tester reports. */
export async function issueFeedback(store, issueKey) {
  const bug = await store.getBug(issueKey);
  if (!bug) return null;
  const reports = (await Promise.all(bug.reports.map((id) => store.getFeedback(id)))).filter(Boolean)
    .sort((a, b) => String(a.createdDate).localeCompare(String(b.createdDate)));
  const builds = (await Promise.all(bug.builds.map((n) => store.getBuild(n)))).filter(Boolean);
  return {
    issueKey,
    summary: bug.summary,
    app: bug.appName,
    appVersion: bug.appVersion,
    reportCount: reports.length,
    testerCount: bug.testers.length,
    builds: builds.map((b) => ({ number: b.number, version: b.marketingVersion, testflight: stateLabel(b.externalBetaState) })),
    devices: bug.devices,
    osVersions: bug.osVersions || [],
    firstReportAt: bug.firstReportAt,
    lastReportAt: bug.lastReportAt,
    reports: reports.map((f) => ({
      id: f.id,
      kind: f.kind,
      comment: f.comment,
      tester: bug.testers.includes(f.tester?.key) ? `Tester ${bug.testers.indexOf(f.tester.key) + 1}` : 'Tester',
      device: f.device.name,
      os: f.device.osVersion,
      build: f.build.number,
      submitted: f.createdDate,
      battery: f.device.batteryPercentage,
      connection: f.device.connectionType,
      screenshots: f.screenshots.length,
      merged: f.merged,
      matchScore: f.matchScore,
      hasCrashLog: Boolean(f.crashLog)
    }))
  };
}

/** Crash logs attached to an issue's reports (for MCP clients fixing the bug). */
export async function crashLogs(store, issueKey) {
  const bug = await store.getBug(issueKey);
  if (!bug) return null;
  const reports = (await Promise.all(bug.reports.map((id) => store.getFeedback(id)))).filter((f) => f?.crashLog);
  return reports.map((f) => ({ build: f.build.number, device: f.device.name, os: f.device.osVersion, submitted: f.createdDate, log: f.crashLog }));
}

/** Tester bugs, optionally for one build number or marketing version, most reported first. */
export async function testerBugs(store, visible, { build, version } = {}) {
  let bugs = await store.listBugs();
  if (build) bugs = bugs.filter((b) => b.builds.includes(String(build)));
  if (version) bugs = bugs.filter((b) => b.appVersion === String(version));
  const allowed = new Set(await visible(bugs.map((b) => b.issueKey)));
  return bugs
    .filter((b) => allowed.has(b.issueKey))
    .sort((a, b) => b.reports.length - a.reports.length || String(b.lastReportAt).localeCompare(String(a.lastReportAt)))
    .map((b) => ({
      issueKey: b.issueKey, summary: b.summary,
      // A bug that any tester's crash log points at counts as a crash, whatever the first report was.
      kind: (b.crashSignatures || []).length ? 'crash' : b.kind,
      reports: b.reports.length, testers: b.testers.length,
      builds: b.builds, devices: b.devices, lastReportAt: b.lastReportAt
    }));
}

/** App Store and TestFlight status for every version (or one), with its builds. */
export async function releaseStatus(store, { version } = {}) {
  let versions = await store.listVersions();
  if (version) versions = versions.filter((v) => v.versionString === String(version));
  const builds = await store.listBuilds();
  const bugs = await store.listBugs();
  return versions
    .sort((a, b) => b.versionString.localeCompare(a.versionString, undefined, { numeric: true }))
    .map((v) => {
      const versionBuilds = builds.filter((b) => b.marketingVersion === v.versionString)
        .sort((a, b) => Number(b.number) - Number(a.number));
      return {
        version: v.versionString,
        app: v.appName || versionBuilds[0]?.appName || null,
        appStore: v.state ? stateLabel(v.state) : 'Not submitted',
        appStoreHistory: (v.history || []).map((h) => `${h.at?.slice(0, 10)}: ${stateLabel(h.state)}`),
        rejectionTask: v.rejectionTaskKey || null,
        builds: versionBuilds.map((b) => ({
          number: b.number,
          testflight: stateLabel(b.externalBetaState),
          upload: b.uploadState ? stateLabel(b.uploadState) : null,
          testerBugs: (b.bugKeys || []).length
        })),
        openTesterBugs: bugs.filter((b) => b.appVersion === v.versionString).length
      };
    });
}
