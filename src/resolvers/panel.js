/**
 * Backend for the "TestFlight reports" issue panel (jira:issuePanel).
 */
import Resolver from '@forge/resolver';
import { store as makeStore, jiraAsUser } from '../platform.js';
import { issueFeedback } from '../views.js';

const resolver = new Resolver();

resolver.define('getIssueFeedback', async ({ context }) => {
  const issueKey = context.extension?.issue?.key;
  if (!issueKey) return { found: false };
  // The panel only renders for users who can see the issue, but check anyway
  // so the data never leaks through a crafted invoke call.
  const issue = await jiraAsUser().getIssue(issueKey, 'summary');
  if (!issue) return { found: false };
  const data = await issueFeedback(makeStore(), issueKey);
  return data ? { found: true, ...data } : { found: false };
});

export const handler = resolver.getDefinitions();
