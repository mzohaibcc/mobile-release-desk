/**
 * The only file that imports Forge runtime packages for data access.
 * Everything else receives these objects as parameters, which keeps the
 * business logic testable with plain Node (see test/).
 */
import api, { assumeTrustedRoute, fetch } from '@forge/api';
import { kvs, WhereConditions } from '@forge/kvs';
import { JiraClient } from './jira/client.js';
import { Store } from './store.js';
import { AscApiClient, SampleClient } from './apple/client.js';

/**
 * Jira as the app itself. Used in web triggers (no user is present) and for
 * writes the app performs on behalf of the integration.
 * Paths passed in are built from encodeURIComponent'd parts in JiraClient.
 */
export const jiraAsApp = () => new JiraClient((path, init) => api.asApp().requestJira(assumeTrustedRoute(path), init));

/** Jira as the user who clicked a button or chatted with Rovo; respects their permissions. */
export const jiraAsUser = () => new JiraClient((path, init) => api.asUser().requestJira(assumeTrustedRoute(path), init));

/** Adapter exposing the small key-value API our Store expects. */
const kvsAdapter = {
  get: (key) => kvs.get(key),
  set: (key, value) => kvs.set(key, value),
  delete: (key) => kvs.delete(key),
  getSecret: (key) => kvs.getSecret(key),
  setSecret: (key, value) => kvs.setSecret(key, value),
  deleteSecret: (key) => kvs.deleteSecret(key),
  async listByPrefix(prefix) {
    const out = [];
    let cursor;
    do {
      let query = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(20);
      if (cursor) query = query.cursor(cursor);
      const { results, nextCursor } = await query.getMany();
      out.push(...results);
      cursor = nextCursor;
    } while (cursor);
    return out;
  }
};

export const store = () => new Store(kvsAdapter);

/** Returns the client for real App Store Connect data, or null when not configured. */
export async function ascClientFromSettings(storeInstance) {
  const creds = await storeInstance.getAscCredentials();
  if (!creds) return null;
  return new AscApiClient(creds, fetch);
}

export const sampleClient = () => new SampleClient();
