/**
 * "Mobile Release Desk" page in Jira's Apps menu: the release at a glance for
 * the whole team. App Store and TestFlight status per version, then the tester
 * bugs ranked by how many testers hit them. Admins also get a Settings button.
 * UI Kit only: every component comes from @forge/react.
 */
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Heading, Text, Strong, Stack, Inline, Lozenge, Badge, DynamicTable, SectionMessage, Spinner, Link, LinkButton, EmptyState
} from '@forge/react';
import { invoke, view } from '@forge/bridge';

const formatDate = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '');

/** App Review state → lozenge colour. */
const appStoreAppearance = (label) => {
  if (/reject|removed|invalid/i.test(label)) return 'removed';
  if (/ready for distribution|released|approved|pending developer release/i.test(label)) return 'success';
  if (/review|waiting|processing/i.test(label)) return 'inprogress';
  return 'default';
};

const App = () => {
  const [data, setData] = useState(null);
  const [settingsPath, setSettingsPath] = useState(null);

  useEffect(() => {
    invoke('getOverview').then(setData).catch((e) => setData({ ok: false, error: e.message }));
    // The settings page URL needs this app's id and environment, which are in the module's localId.
    view.getContext().then((c) => {
      const m = String(c.localId || '').match(/extension\/([0-9a-f-]{36})\/([0-9a-f-]{36})\//);
      if (m) setSettingsPath(`/jira/settings/apps/get-started/${m[1]}/${m[2]}`);
    }).catch(() => {});
  }, []);

  if (!data) return <Spinner label="Loading Mobile Release Desk" />;
  if (!data.ok) {
    return <SectionMessage appearance="error" title="Could not load Mobile Release Desk"><Text>{data.error}</Text></SectionMessage>;
  }

  const settingsButton = data.isAdmin && settingsPath
    ? <LinkButton href={settingsPath} appearance={data.configured ? 'default' : 'primary'}>Settings</LinkButton>
    : null;

  if (!data.configured || (!data.bugs.length && !data.versions.length)) {
    return (
      <EmptyState
        header={data.configured ? 'No TestFlight activity yet' : 'Mobile Release Desk is not set up yet'}
        description={data.isAdmin
          ? 'Open Settings to choose a Jira project, then load sample data or connect App Store Connect.'
          : 'Ask a Jira admin to open Mobile Release Desk settings and choose a project.'}
        primaryAction={settingsButton}
      />
    );
  }

  const issueLink = (key) => <Link href={`/browse/${key}`}>{key}</Link>;
  const reports = data.bugs.reduce((n, b) => n + b.reports, 0);
  const crashes = data.bugs.filter((b) => b.kind === 'crash').length;

  const versionRows = data.versions.map((v) => ({
    key: `v-${v.version}`,
    cells: [
      { key: 'version', content: <Text><Strong>{v.version}</Strong>{v.app ? ` · ${v.app}` : ''}</Text> },
      { key: 'appstore', content: <Lozenge appearance={appStoreAppearance(v.appStore)}>{v.appStore}</Lozenge> },
      { key: 'builds', content: <Text>{v.builds.map((b) => `${b.number}: ${b.testflight}`).join(' · ') || '-'}</Text> },
      { key: 'bugs', content: <Badge appearance={v.openTesterBugs ? 'important' : 'default'}>{v.openTesterBugs}</Badge> },
      { key: 'task', content: v.rejectionTask ? <Text>{issueLink(v.rejectionTask)}</Text> : <Text>-</Text> }
    ]
  }));

  const bugRows = data.bugs.map((b) => ({
    key: b.issueKey,
    cells: [
      { key: 'key', content: <Text>{issueLink(b.issueKey)}</Text> },
      { key: 'summary', content: <Text>{b.summary.replace(/^\[(TestFlight|Crash)\]\s*/, '')}</Text> },
      { key: 'kind', content: b.kind === 'crash' ? <Lozenge appearance="removed">Crash</Lozenge> : <Lozenge appearance="inprogress">Feedback</Lozenge> },
      { key: 'reports', content: <Text>{b.reports} from {b.testers} tester{b.testers === 1 ? '' : 's'}</Text> },
      { key: 'builds', content: <Text>{b.builds.join(', ')}</Text> },
      { key: 'devices', content: <Text>{b.devices.join(', ')}</Text> },
      { key: 'last', content: <Text>{formatDate(b.lastReportAt)}</Text> }
    ]
  }));

  return (
    <Stack space="space.300">
      <Inline spread="space-between" alignBlock="center">
        <Inline space="space.200" alignBlock="center">
          <Badge appearance="primary">{data.bugs.length}</Badge><Text>tester bugs</Text>
          <Badge>{reports}</Badge><Text>reports</Text>
          <Badge appearance="important">{crashes}</Badge><Text>crashes</Text>
          {data.projectKey && <Text>· filed in <Link href={`/browse/${data.projectKey}`}>{data.projectName || data.projectKey}</Link></Text>}
        </Inline>
        {settingsButton}
      </Inline>

      <Stack space="space.100">
        <Heading as="h2">Releases</Heading>
        <DynamicTable
          head={{ cells: [
            { key: 'version', content: 'Version' }, { key: 'appstore', content: 'App Store' },
            { key: 'builds', content: 'TestFlight builds' }, { key: 'bugs', content: 'Tester bugs' }, { key: 'task', content: 'Rejection task' }
          ] }}
          rows={versionRows}
          emptyView="No App Store versions yet."
        />
      </Stack>

      <Stack space="space.100">
        <Heading as="h2">Tester bugs, most reported first</Heading>
        <DynamicTable
          head={{ cells: [
            { key: 'key', content: 'Issue', width: 9 }, { key: 'summary', content: 'What testers see', width: 33 }, { key: 'kind', content: 'Type', width: 9 },
            { key: 'reports', content: 'Reports', width: 11 }, { key: 'builds', content: 'Builds', width: 9 }, { key: 'devices', content: 'Devices', width: 18 }, { key: 'last', content: 'Last report', width: 11 }
          ] }}
          rows={bugRows}
          rowsPerPage={20}
          emptyView="No tester bugs you can see."
        />
        <Text>
          Open a bug and click <Strong>Apps</Strong> → <Strong>TestFlight reports</Strong> for every report and crash log, or ask
          the <Strong>Mobile Release Desk</Strong> agent in Rovo: "Which tester bugs should we fix before resubmitting?"
        </Text>
      </Stack>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
