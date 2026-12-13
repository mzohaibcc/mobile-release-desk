/**
 * Jira Cloud REST helpers used by the pipeline, the settings page and the
 * Rovo actions. The class receives a `request(route, init)` function so the
 * same code runs as the app (`api.asApp().requestJira`) in web triggers and
 * as the current user (`api.asUser().requestJira`) where permissions matter.
 * Reference: docs/forge-reference.md §3.
 */

export class JiraClient {
  /**
   * @param {Function} request (path: string, init?: object) => Promise<Response>
   *   `path` is already a safe, encoded path (platform.js builds it from encodeURIComponent'd parts).
   */
  constructor(request) {
    this.request = request;
  }

  async call(method, path, body, { allow404 = false, headers = {} } = {}) {
    const init = { method, headers: { Accept: 'application/json', ...headers } };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const res = await this.request(path, init);
    if (allow404 && res.status === 404) return null;
    if (!res.ok) {
      const detail = await res.text();
      const error = new Error(`Jira ${res.status} on ${method} ${path}: ${detail.slice(0, 400)}`);
      error.status = res.status;
      error.detail = detail;
      throw error;
    }
    if (res.status === 204) return null;
    const textBody = await res.text();
    return textBody ? JSON.parse(textBody) : null;
  }

  // ---- Projects -----------------------------------------------------------------

  /**
   * Lists software/business projects the caller can see (for the settings dropdown).
   * `typeKey` leaves out Jira Product Discovery and service desk projects: their
   * only issue types are "Idea" or request types, so tester bugs would land as
   * the wrong kind of work item.
   */
  async listProjects() {
    const res = await this.call('GET', '/rest/api/3/project/search?maxResults=100&orderBy=name&typeKey=software,business');
    return (res?.values || []).map((p) => ({ id: p.id, key: p.key, name: p.name, style: p.style }));
  }

  /** Returns { id, key, name, issueTypes: [{id, name, subtask, hierarchyLevel}] }. */
  async getProject(projectKey) {
    const p = await this.call('GET', `/rest/api/3/project/${encodeURIComponent(projectKey)}`, undefined, { allow404: true });
    if (!p) return null;
    return {
      id: p.id, key: p.key, name: p.name,
      issueTypes: (p.issueTypes || []).map((t) => ({ id: t.id, name: t.name, subtask: t.subtask, hierarchyLevel: t.hierarchyLevel }))
    };
  }

  /** Picks the first issue type whose name matches a preference, else any standard type. */
  static pickIssueType(project, preferences) {
    const standard = project.issueTypes.filter((t) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
    for (const name of preferences) {
      const match = standard.find((t) => t.name.toLowerCase() === name.toLowerCase());
      if (match) return match;
    }
    return standard[0] || null;
  }

  // ---- Issues -------------------------------------------------------------------

  /**
   * Creates an issue. Some projects hide the Labels field on the create
   * screen, so when Jira rejects the labels we retry without them.
   */
  async createIssue({ projectId, issueTypeId, summary, description, labels = [] }) {
    const fields = {
      project: { id: projectId },
      issuetype: { id: issueTypeId },
      summary: summary.length > 250 ? `${summary.slice(0, 247)}...` : summary,
      description
    };
    try {
      return await this.call('POST', '/rest/api/3/issue', { fields: { ...fields, labels } });
    } catch (error) {
      if (error.status === 400 && /labels/i.test(error.detail || '')) {
        return this.call('POST', '/rest/api/3/issue', { fields });
      }
      throw error;
    }
  }

  getIssue(key, fields = 'summary,status,labels,versions') {
    return this.call('GET', `/rest/api/3/issue/${encodeURIComponent(key)}?fields=${encodeURIComponent(fields)}`, undefined, { allow404: true });
  }

  deleteIssue(key) {
    return this.call('DELETE', `/rest/api/3/issue/${encodeURIComponent(key)}`, undefined, { allow404: true });
  }

  addComment(key, adfBody) {
    return this.call('POST', `/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { body: adfBody });
  }

  /** Best effort: some projects do not show "Affects versions" or "Labels"; failures are ignored. */
  async tryUpdateFields(key, update) {
    try {
      await this.call('PUT', `/rest/api/3/issue/${encodeURIComponent(key)}`, { update });
      return true;
    } catch {
      return false;
    }
  }

  setProperty(key, property, value) {
    return this.call('PUT', `/rest/api/3/issue/${encodeURIComponent(key)}/properties/${encodeURIComponent(property)}`, value);
  }

  async getProperty(key, property) {
    const res = await this.call('GET', `/rest/api/3/issue/${encodeURIComponent(key)}/properties/${encodeURIComponent(property)}`, undefined, { allow404: true });
    return res?.value ?? null;
  }

  /**
   * Uploads a file as an issue attachment. Jira requires multipart/form-data
   * with a part named "file" and the X-Atlassian-Token header.
   */
  async addAttachment(key, filename, bytes, mimeType = 'image/png') {
    const boundary = `----MobileReleaseDesk${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename.replace(/"/g, '')}"\r\nContent-Type: ${mimeType}\r\n\r\n`),
      Buffer.from(bytes),
      Buffer.from(`\r\n--${boundary}--\r\n`)
    ]);
    const res = await this.request(`/rest/api/3/issue/${encodeURIComponent(key)}/attachments`, {
      method: 'POST',
      headers: { 'X-Atlassian-Token': 'no-check', 'Content-Type': `multipart/form-data; boundary=${boundary}`, Accept: 'application/json' },
      body: body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)
    });
    if (!res.ok) throw new Error(`Attachment upload failed with ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.json();
  }

  /** Runs a JQL search with the new token-paginated endpoint (single page, up to `max`). */
  async search(jql, fields = ['summary', 'status'], max = 50) {
    const res = await this.call('POST', '/rest/api/3/search/jql', { jql, fields, maxResults: max });
    return res?.issues || [];
  }

  // ---- Versions -----------------------------------------------------------------

  async listVersions(projectKey) {
    return (await this.call('GET', `/rest/api/3/project/${encodeURIComponent(projectKey)}/versions`)) || [];
  }

  /** Finds a version by name or creates it. Returns the Jira version object. */
  async ensureVersion(project, name, description) {
    const existing = (await this.listVersions(project.key)).find((v) => v.name === name);
    if (existing) return existing;
    return this.call('POST', '/rest/api/3/version', { projectId: Number(project.id), name, description });
  }

  updateVersion(id, fields) {
    return this.call('PUT', `/rest/api/3/version/${encodeURIComponent(id)}`, fields);
  }

  deleteVersion(id) {
    return this.call('DELETE', `/rest/api/3/version/${encodeURIComponent(id)}`, undefined, { allow404: true });
  }
}
