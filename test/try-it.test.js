import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { deliver } from '../src/webhook.js';
import { buildWebhookEvent } from '../src/apple/events.js';
import { signLikeApple } from '../src/apple/auth.js';
import { SampleClient } from '../src/apple/client.js';
import { JiraClient } from '../src/jira/client.js';
import { Store, MemoryKv } from '../src/store.js';
import { processEvent } from '../src/pipeline.js';
import { parseWebhookEvent } from '../src/apple/events.js';
import { sampleWebhookEvents, tryItFeedback } from '../src/sample/fixtures.js';
import { createFakeJira } from './fake-jira.js';

/** Loads the sample story, then returns a function that sends a typed report like the settings page does. */
async function setup() {
  const fake = createFakeJira();
  const jira = new JiraClient(fake.request);
  const store = new Store(new MemoryKv());
  await store.updateConfig({ projectKey: 'HG' });
  for (const body of sampleWebhookEvents()) {
    await processEvent(parseWebhookEvent(JSON.stringify(body)), { jira, store, client: new SampleClient(), sample: true });
  }
  let n = 0;
  const send = async (input, { tamper = false } = {}) => {
    const id = `SAMPLE-TRY-${++n}`;
    const feedback = tryItFeedback({ id, at: '2026-12-12T10:00:00Z', device: 'i15', build: '214', ...input });
    const crash = feedback.type === 'crash';
    const body = JSON.stringify(buildWebhookEvent({
      type: crash ? 'betaFeedbackCrashSubmissionCreated' : 'betaFeedbackScreenshotSubmissionCreated',
      eventId: crypto.randomUUID(),
      instanceType: crash ? 'betaFeedbackCrashSubmissions' : 'betaFeedbackScreenshotSubmissions',
      instanceId: id
    }));
    const secret = 'one-off-secret';
    const signature = signLikeApple(tamper ? `${body} ` : body, secret);
    const res = await deliver({ method: 'POST', headers: { 'X-Apple-Signature': signature }, body },
      { store, secret, jira, getClient: async () => new SampleClient({ extraFeedback: feedback }), sample: true });
    return { status: res.statusCode, body: JSON.parse(res.body), saved: await store.getFeedback(id) };
  };
  return { fake, store, send };
}

test('a typed report about the login crash merges into the existing bug', async () => {
  const { send, store } = await setup();
  const { status, body, saved } = await send({ comment: 'Tapping Sign in with Apple crashes the app straight away' });
  assert.equal(status, 200);
  assert.equal(saved.merged, true);
  const bug = await store.getBug(body.issueKey);
  assert.match(bug.summary, /Log in with Apple/);
  assert.equal(bug.reports.length, 4);
});

test('a typed report about something new becomes a new bug', async () => {
  const { send, fake } = await setup();
  const before = fake.state.issues.size;
  const { status, saved } = await send({ comment: 'Reminder notifications arrive an hour late after the clocks change' });
  assert.equal(status, 200);
  assert.equal(saved.merged, false);
  assert.equal(fake.state.issues.size, before + 1);
});

test('a crash with no comment groups by where it crashed', async () => {
  const { send, store } = await setup();
  const first = await send({ comment: '', crashAt: 'stats' });
  assert.equal(first.saved.merged, false);
  assert.match((await store.getBug(first.body.issueKey)).summary, /App crashed in StatsChartView\.swift:212/);
  const second = await send({ comment: '', crashAt: 'stats', device: 'se3' });
  assert.equal(second.saved.merged, true);
  assert.equal(second.body.issueKey, first.body.issueKey);
  const login = await send({ comment: '', crashAt: 'auth' });
  assert.equal(login.saved.merged, true, 'same line as the sample login crash');
});

test('a delivery with a wrong signature is rejected before anything runs', async () => {
  const { send } = await setup();
  const { status, saved } = await send({ comment: 'Login with Apple crashes' }, { tamper: true });
  assert.equal(status, 401);
  assert.equal(saved, undefined);
});

test('a report matching a bug deleted in Jira files a new bug instead of failing', async () => {
  const { send, fake, store } = await setup();
  const login = (await store.listBugs()).find((b) => /Log in with Apple/.test(b.summary));
  fake.state.issues.delete(login.issueKey);
  const { status, body, saved } = await send({ comment: 'Sign in with Apple crashes the app every time' });
  assert.equal(status, 200);
  assert.equal(saved.merged, false);
  assert.notEqual(body.issueKey, login.issueKey);
  assert.equal(await store.getBug(login.issueKey), undefined);
});
