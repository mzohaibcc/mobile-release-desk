/**
 * Settings page (Jira Settings → Apps → Mobile Release Desk).
 * UI Kit only: every component comes from @forge/react.
 *
 * Three steps:
 *   1. Choose the Jira project that receives tester bugs.
 *   2. Try it instantly with sample data (no Apple account needed).
 *   3. Connect App Store Connect for real TestFlight and App Review events.
 */
import React, { useEffect, useState, useCallback } from 'react';
import ForgeReconciler, {
  Heading, Text, Strong, Stack, Inline, Button, LoadingButton, Select, Textfield, TextArea, Label,
  SectionMessage, ProgressBar, Lozenge, DynamicTable, Code, Badge, HelperMessage
} from '@forge/react';
import { invoke } from '@forge/bridge';

const KIND_LABELS = {
  'feedback-screenshot': ['TestFlight feedback', 'inprogress'],
  'feedback-crash': ['Crash', 'removed'],
  'build-upload': ['Build', 'default'],
  'beta-review': ['TestFlight review', 'new'],
  'app-version': ['App Review', 'moved'],
  setup: ['Setup', 'success'],
  error: ['Error', 'removed']
};

const App = () => {
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [projectKey, setProjectKey] = useState(null);
  const [busy, setBusy] = useState(null);
  const [progress, setProgress] = useState(null);
  const [creds, setCreds] = useState({ keyId: '', issuerId: '', privateKey: '' });
  const [apps, setApps] = useState([]);
  const [appId, setAppId] = useState(null);

  const load = useCallback(async () => {
    const res = await invoke('getSettings');
    if (!res.ok) return setError(res.error);
    setSettings(res);
    setProjectKey((current) => current || res.config.projectKey || null);
  }, []);

  useEffect(() => { load(); }, [load]);

  // Runs an action, shows its error or success message, then refreshes the page data.
  const run = async (name, fn) => {
    setBusy(name); setError(null); setNotice(null);
    try {
      const message = await fn();
      if (message) setNotice(message);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
      await load();
    }
  };

  const call = async (fn, payload) => {
    const res = await invoke(fn, payload);
    if (!res.ok) throw new Error(res.error);
    return res;
  };

  const saveProject = () => run('project', async () => {
    const res = await call('saveProject', { projectKey });
    return `Tester bugs will be filed in ${res.config.projectName} (${res.config.projectKey}).`;
  });

  // Replays the sample webhooks one at a time so we can show progress.
  const loadSample = () => run('sample', async () => {
    const total = settings.sampleEventCount;
    const lines = [];
    for (let index = 0; index < total; index += 1) {
      setProgress({ value: index / total, text: `Replaying Apple webhook ${index + 1} of ${total}...`, lines: [...lines] });
      const res = await call('loadSampleStep', { index });
      lines.push(res.result.message);
    }
    setProgress({ value: 1, text: 'Done', lines });
    return 'Sample data loaded. Open the project to see the tester bugs, or ask the Mobile Release Desk agent in Rovo.';
  });

  const removeSample = () => run('remove', async () => {
    const res = await call('removeSampleData');
    setProgress(null);
    const failed = res.failures.length ? ` Could not delete: ${res.failures.join(', ')}.` : '';
    return `Removed ${res.deletedIssues} sample issues and ${res.deletedVersions} sample versions.${failed}`;
  });

  const saveCreds = () => run('creds', async () => {
    const res = await call('saveAscCredentials', creds);
    setApps(res.apps);
    setCreds({ keyId: '', issuerId: '', privateKey: '' });
    return `Connected to App Store Connect. Found ${res.apps.length} app(s). Pick the app to track below.`;
  });

  const loadApps = () => run('apps', async () => {
    const res = await call('listAscApps');
    setApps(res.apps);
    return null;
  });

  const connectApp = () => run('connect', async () => {
    const app = apps.find((a) => a.id === appId);
    await call('connectApp', { appId, appName: app?.name });
    return `${app?.name || 'Your app'} is connected. New TestFlight feedback and App Review changes will appear in Jira automatically.`;
  });

  const disconnect = () => run('clear', async () => {
    await call('clearAscCredentials');
    setApps([]);
    return 'App Store Connect key removed.';
  });

  if (!settings) {
    return error ? <SectionMessage appearance="error" title="Could not load settings"><Text>{error}</Text></SectionMessage> : <Text>Loading Mobile Release Desk…</Text>;
  }

  const { config, stats } = settings;
  const projectOptions = settings.projects.map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }));
  const selectedProject = projectOptions.find((o) => o.value === projectKey) || null;
  const appOptions = apps.map((a) => ({ label: `${a.name} (${a.bundleId})`, value: a.id }));

  const activityRows = settings.activity.map((a, i) => {
    const [label, appearance] = KIND_LABELS[a.kind] || [a.kind, 'default'];
    return {
      key: `act-${i}`,
      cells: [
        { key: 'when', content: <Text>{new Date(a.at).toLocaleString()}</Text> },
        { key: 'kind', content: <Lozenge appearance={appearance}>{label}</Lozenge> },
        { key: 'what', content: <Text>{a.message}{a.sample ? ' (sample)' : ''}</Text> }
      ]
    };
  });

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Text>
          Turns TestFlight feedback into Jira bugs (duplicates merged, screenshots and device details attached), mirrors
          App Store versions as Jira versions, and opens a task when App Review rejects a build. Ask the
          <Strong> Mobile Release Desk</Strong> agent in Rovo, or connect Claude Code and other tools through MCP.
        </Text>
      </Stack>

      {error && <SectionMessage appearance="error" title="Something went wrong"><Text>{error}</Text></SectionMessage>}
      {notice && <SectionMessage appearance="success"><Text>{notice}</Text></SectionMessage>}

      <Inline space="space.200">
        <Badge appearance="primary">{stats.bugs}</Badge><Text>tester bugs</Text>
        <Badge>{stats.reports}</Badge><Text>reports</Text>
        <Badge appearance="added">{stats.merged}</Badge><Text>duplicates merged</Text>
        <Badge>{stats.versions}</Badge><Text>versions tracked</Text>
      </Inline>

      <Stack space="space.100">
        <Heading as="h2">1. Choose the Jira project</Heading>
        <Label labelFor="project">Project for tester bugs and App Review tasks</Label>
        <Select id="project" options={projectOptions} value={selectedProject} onChange={(option) => setProjectKey(option?.value || null)} placeholder="Choose a project" />
        <Inline space="space.100" alignBlock="center">
          <LoadingButton appearance="primary" isLoading={busy === 'project'} isDisabled={!projectKey || projectKey === config.projectKey} onClick={saveProject}>Save project</LoadingButton>
          {config.projectKey && <Text>Current: <Strong>{config.projectName || config.projectKey}</Strong></Text>}
        </Inline>
      </Stack>

      <Stack space="space.100">
        <Heading as="h2">2. Try it with sample data</Heading>
        <Text>
          Replays {settings?.sampleEventCount ?? 14} real-format App Store Connect webhooks for a fictional app, "Habit Garden", through the same pipeline
          live data uses: 8 TestFlight reports from 5 testers (with screenshots and a crash log), two builds, and an App
          Review rejection. Everything sample-made is labelled <Code>mrd-sample</Code> and can be removed in one click.
        </Text>
        <Inline space="space.100">
          <LoadingButton appearance="primary" isLoading={busy === 'sample'} isDisabled={!config.projectKey || Boolean(busy)} onClick={loadSample}>Load sample data</LoadingButton>
          <LoadingButton appearance="subtle" isLoading={busy === 'remove'} isDisabled={Boolean(busy)} onClick={removeSample}>Remove sample data</LoadingButton>
        </Inline>
        {!config.projectKey && <HelperMessage>Choose a project in step 1 first.</HelperMessage>}
        {progress && (
          <Stack space="space.050">
            <ProgressBar value={progress.value} ariaLabel="Sample data progress" />
            <Text>{progress.text}</Text>
            {progress.lines.slice(-6).map((line, i) => <Text key={`line-${i}`}>• {line}</Text>)}
          </Stack>
        )}
      </Stack>

      <Stack space="space.100">
        <Heading as="h2">3. Connect App Store Connect</Heading>
        {settings.ascConfigured ? (
          <Stack space="space.100">
            <Inline space="space.100" alignBlock="center">
              <Lozenge appearance="success">API key connected</Lozenge>
              <Text>Key ID <Code>{settings.ascKeyId}</Code></Text>
              {config.ascAppName && <Text>· tracking <Strong>{config.ascAppName}</Strong></Text>}
              {settings.webhookReady && <Lozenge appearance="success">Webhook active</Lozenge>}
            </Inline>
            <Inline space="space.100">
              <LoadingButton isLoading={busy === 'apps'} onClick={loadApps}>Choose app</LoadingButton>
              <LoadingButton appearance="subtle" isLoading={busy === 'clear'} onClick={disconnect}>Remove key</LoadingButton>
            </Inline>
          </Stack>
        ) : (
          <Stack space="space.100">
            <Text>
              In App Store Connect open Users and Access → Integrations → App Store Connect API, create a key with the
              App Manager or Admin role, and download the .p8 file. The key is stored encrypted in Forge storage.
            </Text>
            <Label labelFor="keyId">Key ID</Label>
            <Textfield id="keyId" value={creds.keyId} onChange={(e) => setCreds({ ...creds, keyId: e.target.value })} placeholder="e.g. 2X9R4HXF34" />
            <Label labelFor="issuerId">Issuer ID (leave empty for an individual key)</Label>
            <Textfield id="issuerId" value={creds.issuerId} onChange={(e) => setCreds({ ...creds, issuerId: e.target.value })} placeholder="e.g. 57246542-96fe-1a63-e053-0824d011072a" />
            <Label labelFor="privateKey">Private key (.p8 file contents)</Label>
            <TextArea id="privateKey" value={creds.privateKey} onChange={(e) => setCreds({ ...creds, privateKey: e.target.value })} placeholder="-----BEGIN PRIVATE KEY-----" />
            <LoadingButton appearance="primary" isLoading={busy === 'creds'} isDisabled={!creds.keyId || !creds.privateKey} onClick={saveCreds}>Save and test key</LoadingButton>
          </Stack>
        )}
        {apps.length > 0 && (
          <Stack space="space.100">
            <Label labelFor="app">App to track</Label>
            <Select id="app" options={appOptions} value={appOptions.find((o) => o.value === appId) || null} onChange={(o) => setAppId(o?.value || null)} />
            <LoadingButton appearance="primary" isLoading={busy === 'connect'} isDisabled={!appId || !config.projectKey} onClick={connectApp}>Create webhook and connect</LoadingButton>
            <HelperMessage>Creates an App Store Connect webhook for TestFlight feedback, builds, beta review and App Review changes.</HelperMessage>
          </Stack>
        )}
        <Text>Webhook URL (created for you automatically):</Text>
        <Code>{settings.webhookUrl}</Code>
      </Stack>

      <Stack space="space.100">
        <Heading as="h2">Recent activity</Heading>
        <DynamicTable
          head={{ cells: [{ key: 'when', content: 'When' }, { key: 'kind', content: 'Event' }, { key: 'what', content: 'What happened' }] }}
          rows={activityRows}
          emptyView="Nothing yet. Load sample data or connect App Store Connect."
          rowsPerPage={10}
        />
      </Stack>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
