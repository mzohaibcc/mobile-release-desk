import { test } from 'node:test';
import assert from 'node:assert/strict';
import { processEvent, NotConfiguredError, ISSUE_PROPERTY } from '../src/pipeline.js';
import { parseWebhookEvent } from '../src/apple/events.js';
import { SampleClient } from '../src/apple/client.js';
import { JiraClient } from '../src/jira/client.js';
import { Store, MemoryKv } from '../src/store.js';
import { sampleWebhookEvents } from '../src/sample/fixtures.js';
import { createFakeJira } from './fake-jira.js';

async function replaySample() {
  const fake = createFakeJira();
  const deps = { jira: new JiraClient(fake.request), store: new Store(new MemoryKv()), client: new SampleClient(), sample: true };
  await deps.store.updateConfig({ projectKey: 'HG' });
  const results = [];
  for (const body of sampleWebhookEvents()) {
    results.push(await processEvent(parseWebhookEvent(JSON.stringify(body)), deps));
  }
  return { fake, deps, results };
}

test('the sample story produces de-duplicated bugs, versions and a rejection task', async () => {
  const { fake, deps, results } = await replaySample();
  for (const r of results) console.log(`  ${r.status.padEnd(9)} ${r.message}`);
  assert.ok(results.every((r) => r.status === 'ok'), 'every sample event is processed');

  const issues = [...fake.state.issues.values()];
  const summaries = issues.map((i) => i.fields.summary);
  const bugs = issues.filter((i) => i.fields.labels.includes('testflight'));
  // 8 feedback items: login reported 3 times (2 screenshots + 1 crash), widget twice, 3 unique others.
  assert.equal(bugs.length, 5, `expected 5 bugs, got: ${summaries.join(' | ')}`);
  const loginBug = bugs.find((i) => /Log in with Apple/i.test(i.fields.summary));
  assert.ok(loginBug, 'login crash bug exists');
  const loginRecord = await deps.store.getBug(loginBug.key);
  assert.equal(loginRecord.reports.length, 3, 'two duplicates merged into the login bug');
  const widgetRecord = (await deps.store.listBugs()).find((b) => /widget/i.test(b.summary));
  assert.deepEqual(widgetRecord.builds, ['214', '215'], 'widget bug seen on both builds');

  // Screenshots were attached as multipart uploads with the no-check header.
  assert.ok(fake.state.attachments.length >= 6);
  assert.ok(fake.state.attachments.every((a) => a.token === 'no-check' && a.filename.endsWith('.png')));

  // Issue properties for JQL.
  assert.equal(fake.state.properties.get(`${loginBug.key}#${ISSUE_PROPERTY}`).reportCount, 3);

  // Jira versions mirror App Store versions; 1.4.0 got rejected.
  assert.deepEqual(fake.state.versions.map((v) => v.name).sort(), ['1.4.0', '1.4.1']);
  const rejection = issues.find((i) => i.fields.summary.startsWith('[App Review]'));
  assert.ok(rejection, 'rejection task created');
  const rejectionText = JSON.stringify(rejection.fields.description);
  assert.match(rejectionText, new RegExp(`Likely cause: .*${loginBug.key}`), 'rejection task points at the login crash');
  assert.match(fake.state.versions.find((v) => v.name === '1.4.0').description, /Rejected/);
});

test('replaying the same webhook twice does nothing the second time', async () => {
  const { deps, fake } = await replaySample();
  const before = fake.state.issues.size;
  const again = await processEvent(parseWebhookEvent(JSON.stringify(sampleWebhookEvents()[2])), deps);
  assert.equal(again.status, 'duplicate');
  assert.equal(fake.state.issues.size, before);
});

test('events are rejected until a project is configured', async () => {
  const fake = createFakeJira();
  const deps = { jira: new JiraClient(fake.request), store: new Store(new MemoryKv()), client: new SampleClient(), sample: true };
  await assert.rejects(processEvent(parseWebhookEvent(JSON.stringify(sampleWebhookEvents()[0])), deps), NotConfiguredError);
});

test('removing sample records leaves real data alone', async () => {
  const { deps } = await replaySample();
  await deps.store.saveBug({ issueKey: 'REAL-1', reports: [], sample: false });
  await deps.store.deleteSampleRecords();
  const bugs = await deps.store.listBugs();
  assert.deepEqual(bugs.map((b) => b.issueKey), ['REAL-1']);
});
