/**
 * "TestFlight reports" issue panel: every tester report merged into this
 * Jira issue, with device, iOS version, build and battery/network details.
 */
import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Text, Strong, Stack, Inline, Lozenge, Badge, DynamicTable, SectionMessage, Spinner, TagGroup, Tag } from '@forge/react';
import { invoke } from '@forge/bridge';

const formatDate = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '');

const App = () => {
  const [data, setData] = useState(null);

  useEffect(() => {
    invoke('getIssueFeedback').then(setData).catch(() => setData({ found: false, error: true }));
  }, []);

  if (!data) return <Spinner label="Loading TestFlight reports" />;
  if (!data.found) {
    return <Text>No TestFlight reports are linked to this issue.</Text>;
  }

  const rows = data.reports.map((r) => ({
    key: r.id,
    cells: [
      { key: 'date', content: <Text>{formatDate(r.submitted)}</Text> },
      { key: 'tester', content: <Text>{r.tester}</Text> },
      { key: 'device', content: <Text>{r.device} · iOS {r.os}</Text> },
      { key: 'build', content: <Lozenge>{r.build}</Lozenge> },
      { key: 'type', content: r.kind === 'crash' ? <Lozenge appearance="removed">Crash</Lozenge> : <Lozenge appearance="inprogress">Feedback</Lozenge> },
      { key: 'comment', content: <Text>{r.comment || '(no comment)'}</Text> }
    ]
  }));

  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center">
        <Badge appearance="important">{data.reportCount}</Badge>
        <Text><Strong>{data.reportCount === 1 ? 'report' : 'reports'}</Strong> from {data.testerCount} {data.testerCount === 1 ? 'tester' : 'testers'}</Text>
        {data.app && <Text>· {data.app} {data.appVersion}</Text>}
      </Inline>
      {data.builds.length > 1 && (
        <SectionMessage appearance="warning">
          <Text>Seen on {data.builds.length} builds ({data.builds.map((b) => b.number).join(', ')}), so it was not fixed by the latest build.</Text>
        </SectionMessage>
      )}
      <TagGroup>
        {data.devices.map((d) => <Tag key={d} text={d} />)}
        {data.osVersions.map((v) => <Tag key={`ios-${v}`} text={`iOS ${v}`} color="blueLight" />)}
      </TagGroup>
      <DynamicTable
        head={{ cells: [
          { key: 'date', content: 'Date' }, { key: 'tester', content: 'Tester' }, { key: 'device', content: 'Device' },
          { key: 'build', content: 'Build' }, { key: 'type', content: 'Type' }, { key: 'comment', content: 'What they said' }
        ] }}
        rows={rows}
      />
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
