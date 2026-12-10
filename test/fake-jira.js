/**
 * In-memory stand-in for Jira Cloud's REST API, implementing just the
 * endpoints JiraClient uses. Lets the whole pipeline run in plain Node.
 */
export function createFakeJira({ projectKey = 'HG', issueTypes = ['Bug', 'Task', 'Story', 'Epic'] } = {}) {
  const state = { issues: new Map(), versions: [], comments: [], attachments: [], properties: new Map(), seq: 0 };
  const project = {
    id: '10000', key: projectKey, name: 'Habit Garden',
    issueTypes: issueTypes.map((name, i) => ({ id: String(10001 + i), name, subtask: false, hierarchyLevel: name === 'Epic' ? 1 : 0 }))
  };
  const json = (status, body) => ({
    ok: status >= 200 && status < 300, status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
    json: async () => body
  });

  async function request(path, init = {}) {
    const method = init.method || 'GET';
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    let m;
    if (method === 'GET' && (m = path.match(/^\/rest\/api\/3\/project\/([^/?]+)$/))) {
      return decodeURIComponent(m[1]) === projectKey ? json(200, project) : json(404, { errorMessages: ['No project'] });
    }
    if (method === 'GET' && path.startsWith('/rest/api/3/project/search')) return json(200, { values: [project] });
    if (method === 'POST' && path === '/rest/api/3/issue') {
      const key = `${projectKey}-${++state.seq}`;
      state.issues.set(key, { key, fields: { ...body.fields, status: { statusCategory: { key: 'new' } } } });
      return json(201, { id: String(state.seq), key });
    }
    if ((m = path.match(/^\/rest\/api\/3\/issue\/([^/?]+)(\?.*)?$/))) {
      const key = decodeURIComponent(m[1]);
      const issue = state.issues.get(key);
      if (!issue) return json(404, { errorMessages: ['Issue does not exist'] });
      if (method === 'GET') return json(200, issue);
      if (method === 'DELETE') { state.issues.delete(key); return json(204); }
      if (method === 'PUT') {
        for (const [field, ops] of Object.entries(body.update || {})) {
          issue.fields[field] = issue.fields[field] || [];
          for (const op of ops) if (op.add) issue.fields[field].push(op.add);
        }
        return json(204);
      }
    }
    if ((m = path.match(/^\/rest\/api\/3\/issue\/([^/]+)\/comment$/)) && method === 'POST') {
      state.comments.push({ key: decodeURIComponent(m[1]), body: body.body });
      return json(201, { id: String(state.comments.length) });
    }
    if ((m = path.match(/^\/rest\/api\/3\/issue\/([^/]+)\/attachments$/)) && method === 'POST') {
      const bytes = Buffer.from(init.body);
      const filename = /filename="([^"]+)"/.exec(bytes.toString('latin1'))?.[1];
      state.attachments.push({ key: decodeURIComponent(m[1]), filename, size: bytes.length, token: init.headers['X-Atlassian-Token'] });
      return json(200, [{ filename }]);
    }
    if ((m = path.match(/^\/rest\/api\/3\/issue\/([^/]+)\/properties\/([^/]+)$/))) {
      const id = `${decodeURIComponent(m[1])}#${decodeURIComponent(m[2])}`;
      if (method === 'PUT') { state.properties.set(id, body); return json(200); }
      return state.properties.has(id) ? json(200, { value: state.properties.get(id) }) : json(404, {});
    }
    if ((m = path.match(/^\/rest\/api\/3\/project\/([^/]+)\/versions$/))) return json(200, state.versions);
    if (method === 'POST' && path === '/rest/api/3/version') {
      const v = { id: String(20000 + state.versions.length), name: body.name, description: body.description, released: false };
      state.versions.push(v);
      return json(201, v);
    }
    if ((m = path.match(/^\/rest\/api\/3\/version\/([^/]+)$/))) {
      const v = state.versions.find((x) => x.id === decodeURIComponent(m[1]));
      if (method === 'PUT') { Object.assign(v, body); return json(200, v); }
      if (method === 'DELETE') { state.versions = state.versions.filter((x) => x !== v); return json(204); }
    }
    if (method === 'POST' && path === '/rest/api/3/search/jql') {
      const label = /labels\s*=\s*"?([\w-]+)"?/.exec(body.jql)?.[1];
      const issues = [...state.issues.values()].filter((i) => !label || (i.fields.labels || []).includes(label));
      return json(200, { issues, isLast: true });
    }
    return json(404, { errorMessages: [`Fake Jira has no route for ${method} ${path}`] });
  }

  return { request, state, project };
}
