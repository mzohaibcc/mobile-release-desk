/**
 * Backend for the "Mobile Release Desk" page in Jira's Apps menu (jira:globalPage).
 * Any Jira user can open it. It reuses the Rovo actions, so the same
 * permission checks apply: bugs are listed only if the user can see the issue,
 * and release status only if the user can browse the configured project.
 */
import Resolver from '@forge/resolver';
import { store as makeStore, jiraAsUser } from '../platform.js';
import { listTesterBugs, getReleaseStatus } from '../rovo/actions.js';

const resolver = new Resolver();

resolver.define('getOverview', async () => {
  try {
    const [config, bugs, release, perms] = await Promise.all([
      makeStore().getConfig(),
      listTesterBugs({}),
      getReleaseStatus({}),
      jiraAsUser().call('GET', '/rest/api/3/mypermissions?permissions=ADMINISTER')
    ]);
    return {
      ok: true,
      configured: Boolean(config.projectKey),
      projectKey: config.projectKey || null,
      projectName: config.projectName || null,
      isAdmin: Boolean(perms?.permissions?.ADMINISTER?.havePermission),
      bugs: bugs.bugs,
      versions: release.versions
    };
  } catch (error) {
    console.error(error.stack || error.message);
    return { ok: false, error: error.message };
  }
});

export const handler = resolver.getDefinitions();
