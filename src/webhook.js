/**
 * Web trigger that receives App Store Connect webhook deliveries.
 *
 * The URL is shown on the settings page and registered with Apple. Forge does
 * not authenticate web trigger calls, so every POST must carry Apple's
 * `x-apple-signature` HMAC, computed with the secret we generated when the
 * webhook was created (docs/apple-asc-reference.md §1.6).
 */
import { parseWebhookEvent } from './apple/events.js';
import { verifyAppleSignature } from './apple/auth.js';
import { processEvent, NotConfiguredError } from './pipeline.js';
import { jiraAsApp, store as makeStore, ascClientFromSettings } from './platform.js';

/** Web trigger responses need header values as string arrays. */
const reply = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': ['application/json'] },
  body: JSON.stringify(body)
});

/** Header lookup that ignores case (Forge passes headers as sent). */
function header(request, name) {
  const entry = Object.entries(request.headers || {}).find(([key]) => key.toLowerCase() === name);
  return Array.isArray(entry?.[1]) ? entry[1][0] : entry?.[1];
}

export async function handler(request) {
  const store = makeStore();

  // A GET lets admins check the URL is reachable without involving Apple.
  if (request.method === 'GET') {
    return reply(200, { ok: true, app: 'Mobile Release Desk', expects: 'POST from App Store Connect webhooks' });
  }
  if (request.method !== 'POST') return reply(405, { error: 'Method not allowed' });

  const secret = await store.getWebhookSecret();
  if (!secret) return reply(503, { error: 'Webhook not set up yet. Connect App Store Connect on the settings page.' });
  if (!verifyAppleSignature(request.body || '', header(request, 'x-apple-signature'), secret)) {
    console.warn('Rejected webhook delivery with a missing or invalid x-apple-signature');
    return reply(401, { error: 'Invalid signature' });
  }

  let event;
  try {
    event = parseWebhookEvent(request.body);
  } catch (error) {
    return reply(400, { error: error.message });
  }
  // Ping deliveries and event types we do not use are acknowledged and ignored.
  if (event.kind === 'ignored') return reply(200, { ok: true, ignored: event.type });

  try {
    const client = await ascClientFromSettings(store);
    if (!client) return reply(503, { error: 'App Store Connect API key is not configured' });
    const result = await processEvent(event, { jira: jiraAsApp(), store, client, sample: false });
    console.log(`Processed ${event.type} ${event.eventId}: ${result.message}`);
    return reply(200, { ok: true, ...result });
  } catch (error) {
    if (error instanceof NotConfiguredError) {
      await store.logActivity({ kind: 'error', message: error.message });
      return reply(503, { error: error.message });
    }
    console.error(`Failed to process ${event.type} ${event.eventId}: ${error.stack || error.message}`);
    await store.logActivity({ kind: 'error', message: `Could not process ${event.type}: ${error.message}` });
    // 500 makes the delivery show as failed in App Store Connect so it can be resent.
    return reply(500, { error: 'Processing failed; see the app logs' });
  }
}
