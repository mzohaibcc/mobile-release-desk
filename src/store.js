/**
 * All app data lives in Forge Key-Value Storage (KVS). This class names the
 * keys and shapes the records so the rest of the code never builds key
 * strings by hand. Keys may not contain "/", so we use ":" as a separator.
 *
 * Records:
 *   config                 settings chosen on the admin page
 *   event:<appleEventId>   marks a webhook delivery as processed (idempotency)
 *   fb:<feedbackId>        one tester feedback item and the Jira issue it went to
 *   bug:<issueKey>         a Jira bug we created, with the tokens used for duplicate detection
 *   build:<number>         what we know about a build (version, states, feedback count)
 *   ver:<versionString>    an App Store version, its state history and Jira version id
 *   act:<time>:<rand>      activity log shown on the admin page
 * Secrets (encrypted): asc:keyId, asc:issuerId, asc:privateKey, asc:webhookSecret, tester:salt
 *
 * Privacy: no record stores a tester's name or email. Testers are identified by
 * a salted hash; their names appear only in the Jira issue text.
 */

import { randomBytes } from 'node:crypto';

export class Store {
  constructor(kv) {
    this.kv = kv;
  }

  // ---- Settings -------------------------------------------------------------------
  async getConfig() {
    return (await this.kv.get('config')) || {};
  }

  async updateConfig(patch) {
    const next = { ...(await this.getConfig()), ...patch };
    await this.kv.set('config', next);
    return next;
  }

  async getAscCredentials() {
    const [keyId, issuerId, privateKey] = await Promise.all([
      this.kv.getSecret('asc:keyId'), this.kv.getSecret('asc:issuerId'), this.kv.getSecret('asc:privateKey')
    ]);
    return keyId && privateKey ? { keyId, issuerId: issuerId || '', privateKey } : null;
  }

  async setAscCredentials({ keyId, issuerId, privateKey }) {
    await this.kv.setSecret('asc:keyId', keyId);
    await this.kv.setSecret('asc:privateKey', privateKey);
    if (issuerId) await this.kv.setSecret('asc:issuerId', issuerId);
    else await this.kv.deleteSecret('asc:issuerId');
  }

  async clearAscCredentials() {
    await Promise.all(['asc:keyId', 'asc:issuerId', 'asc:privateKey'].map((k) => this.kv.deleteSecret(k)));
  }

  getWebhookSecret() {
    return this.kv.getSecret('asc:webhookSecret');
  }

  setWebhookSecret(secret) {
    return this.kv.setSecret('asc:webhookSecret', secret);
  }

  /**
   * Random per-install salt for hashing tester identities. Without it, a plain
   * hash of an email could be reversed by hashing guessed addresses.
   */
  async getTesterSalt() {
    let salt = await this.kv.getSecret('tester:salt');
    if (!salt) {
      salt = randomBytes(16).toString('hex');
      await this.kv.setSecret('tester:salt', salt);
    }
    return salt;
  }

  // ---- Idempotency ----------------------------------------------------------------
  async wasEventProcessed(eventId) {
    return Boolean(eventId && (await this.kv.get(`event:${eventId}`)));
  }

  markEventProcessed(eventId, summary, sample = false) {
    return eventId ? this.kv.set(`event:${eventId}`, { at: new Date().toISOString(), summary, sample }) : null;
  }

  // ---- Feedback and bugs ----------------------------------------------------------
  getFeedback(id) {
    return this.kv.get(`fb:${id}`);
  }

  saveFeedback(record) {
    return this.kv.set(`fb:${record.id}`, record);
  }

  getBug(issueKey) {
    return this.kv.get(`bug:${issueKey}`);
  }

  saveBug(record) {
    return this.kv.set(`bug:${record.issueKey}`, record);
  }

  deleteBug(issueKey) {
    return this.kv.delete(`bug:${issueKey}`);
  }

  async listBugs() {
    return (await this.kv.listByPrefix('bug:')).map((r) => r.value);
  }

  async listFeedback() {
    return (await this.kv.listByPrefix('fb:')).map((r) => r.value);
  }

  // ---- Builds and versions ----------------------------------------------------------
  getBuild(number) {
    return this.kv.get(`build:${number}`);
  }

  saveBuild(record) {
    return this.kv.set(`build:${record.number}`, record);
  }

  async listBuilds() {
    return (await this.kv.listByPrefix('build:')).map((r) => r.value);
  }

  getVersion(versionString) {
    return this.kv.get(`ver:${versionString}`);
  }

  saveVersion(record) {
    return this.kv.set(`ver:${record.versionString}`, record);
  }

  async listVersions() {
    return (await this.kv.listByPrefix('ver:')).map((r) => r.value);
  }

  // ---- Activity log ---------------------------------------------------------------
  logActivity(entry) {
    const at = new Date().toISOString();
    const key = `act:${at.replace(/[^0-9]/g, '')}:${Math.random().toString(36).slice(2, 8)}`;
    return this.kv.set(key, { at, ...entry });
  }

  async listActivity(limit = 30) {
    const all = await this.kv.listByPrefix('act:');
    return all.sort((a, b) => (a.key < b.key ? 1 : -1)).slice(0, limit).map((r) => r.value);
  }

  // ---- Cleanup ----------------------------------------------------------------------
  /** Deletes every record whose value is flagged `sample: true`, plus sample events. */
  async deleteSampleRecords() {
    let removed = 0;
    for (const prefix of ['fb:', 'bug:', 'build:', 'ver:', 'act:', 'event:']) {
      for (const { key, value } of await this.kv.listByPrefix(prefix)) {
        if (value?.sample) {
          await this.kv.delete(key);
          removed += 1;
        }
      }
    }
    return removed;
  }
}

/** In-memory key-value store with the same interface, for tests and local runs. */
export class MemoryKv {
  constructor() {
    this.data = new Map();
    this.secrets = new Map();
  }
  async get(k) { return this.data.has(k) ? structuredClone(this.data.get(k)) : undefined; }
  async set(k, v) { this.data.set(k, structuredClone(v)); }
  async delete(k) { this.data.delete(k); }
  async getSecret(k) { return this.secrets.get(k); }
  async setSecret(k, v) { this.secrets.set(k, v); }
  async deleteSecret(k) { this.secrets.delete(k); }
  async listByPrefix(prefix) {
    return [...this.data.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value: structuredClone(value) }));
  }
}
