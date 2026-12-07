import { describe, expect, it } from 'vitest';
import {
  buildFixVersionCacheKey,
  buildGitHubConfigFingerprint,
  buildPeopleRangeCacheKey,
  createExecutionClientCache,
  formatRelativeSyncTime,
  type ExecutionSnapshotData,
  type PeopleSummaryData
} from '../src/lib/execution-client-cache';
import type { ProjectGitHubConfig } from '../src/lib/github';

const BASE_CONFIG: ProjectGitHubConfig = {
  org: 'acme',
  projectId: 'PVT_1',
  projectNumber: 1,
  trackingRepo: 'acme/platform',
  fixVersionFieldId: 'PVTSSF_fv',
  fixVersionFieldName: 'Fix Version',
  fixVersionFieldType: 'single-select',
  activeFixVersion: 'v2.4',
  activeRepos: ['acme/ui', 'acme/api']
};

function makeSnapshot(status = 'Ready'): ExecutionSnapshotData {
  return {
    ok: true,
    projectId: 'p1',
    revision: 'rev-1',
    org: 'acme',
    activeFixVersion: 'v2.4',
    statusOptions: [
      { id: 'opt_ready', name: 'Ready' },
      { id: 'opt_prog', name: 'In Progress' }
    ],
    activeStatusNames: ['In Progress'],
    doneStatusNames: ['Done'],
    defaultDwellThresholdHours: 48,
    items: [
      {
        issue: {
          ref: { repo: 'acme/platform', number: 10 },
          key: 'acme/platform#10',
          title: 'SSO',
          url: 'https://github.com/acme/platform/issues/10',
          state: 'open',
          status,
          statusOptionId: status === 'Ready' ? 'opt_ready' : 'opt_prog',
          assignees: ['ada'],
          pullRequests: [],
          stalled: false
        },
        linkedWbsItems: []
      }
    ],
    activeNativeTasks: [],
    fetchedAt: '2026-08-10T12:00:00.000Z'
  };
}

function makePeople(): PeopleSummaryData {
  return {
    ok: true,
    projectId: 'p1',
    revision: 'rev-1',
    org: 'acme',
    since: '2026-08-09T12:00:00.000Z',
    until: '2026-08-10T12:00:00.000Z',
    people: [],
    unassigned: [],
    teamActivity: [],
    fetchedAt: '2026-08-10T12:00:00.000Z'
  };
}

describe('execution-client-cache', () => {
  it('normalizes Fix Version and range keys consistently', () => {
    expect(buildFixVersionCacheKey(['v2.5', 'v2.4'], 'v2.4')).toBe('v2.4|v2.5');
    expect(buildFixVersionCacheKey(['v2.4', 'V2.5'], 'v2.4')).toBe('v2.4|v2.5');
    expect(buildFixVersionCacheKey(undefined, 'v2.4')).toBe('v2.4');
    expect(buildPeopleRangeCacheKey('24h', '', '')).toBe('24h');
    expect(buildPeopleRangeCacheKey('custom', '2026-08-01T00:00', '2026-08-02T00:00')).toBe(
      'custom:2026-08-01T00:00:2026-08-02T00:00'
    );
  });

  it('produces identical config fingerprints regardless of array ordering', () => {
    const a = buildGitHubConfigFingerprint(BASE_CONFIG);
    const b = buildGitHubConfigFingerprint({ ...BASE_CONFIG, activeRepos: ['acme/api', 'acme/ui'] });
    const c = buildGitHubConfigFingerprint({ ...BASE_CONFIG, activeFixVersion: 'v2.5' });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('formats relative sync timestamps cleanly', () => {
    const base = Date.parse('2026-08-10T12:00:00.000Z');
    expect(formatRelativeSyncTime(undefined, base)).toBeUndefined();
    expect(formatRelativeSyncTime('not-a-date', base)).toBeUndefined();
    expect(formatRelativeSyncTime('2026-08-10T12:00:00.000Z', base + 10_000)).toBe('Synced just now');
    expect(formatRelativeSyncTime('2026-08-10T12:00:00.000Z', base + 3 * 60_000)).toBe('Synced 3m ago');
    expect(formatRelativeSyncTime('2026-08-10T12:00:00.000Z', base + 2 * 3_600_000)).toBe('Synced 2h ago');
    expect(formatRelativeSyncTime('2026-08-10T12:00:00.000Z', base + 30 * 3_600_000)).toBe('Synced >1d ago');
  });

  it('tracks freshness, patches issues across slices, and invalidates on GitHub config changes', () => {
    const cache = createExecutionClientCache(120_000);
    const t0 = 1_000_000;
    const fp1 = buildGitHubConfigFingerprint(BASE_CONFIG);
    cache.syncProjectConfig('p1', fp1);

    const snap = makeSnapshot('Ready');
    cache.setExecutionSnapshot('p1', 'v2.4', snap, t0);
    cache.setPeopleSummary('p1', '24h', makePeople(), t0);

    expect(cache.getExecutionSnapshot('p1', 'v2.4', t0 + 30_000)?.fresh).toBe(true);
    expect(cache.getExecutionSnapshot('p1', 'v2.4', t0 + 130_000)?.fresh).toBe(false);

    // Patching an issue updates execution snapshots and clears People summaries
    cache.patchIssue('p1', { ...snap.items[0].issue, status: 'In Progress', statusOptionId: 'opt_prog' });
    expect(cache.getExecutionSnapshot('p1', 'v2.4', t0 + 30_000)?.data.items[0].issue.status).toBe('In Progress');
    expect(cache.getPeopleSummary('p1', '24h', t0 + 30_000)).toBeUndefined();

    // Changing GitHub config fingerprint clears cached snapshots and resets selectedFixVersions
    cache.setExecutionUi('p1', {
      activeTab: 'queue',
      selectedFixVersions: ['v2.4', 'v2.5'],
      search: 'sso',
      personFilter: 'all',
      stageFilter: 'all',
      linkFilter: 'all',
      labelFilter: 'all',
      stalledOnly: false,
      sortByDwell: false,
      includeNativeTasks: false
    });
    cache.syncProjectConfig('p1', buildGitHubConfigFingerprint({ ...BASE_CONFIG, activeFixVersion: 'v2.5' }));
    expect(cache.getExecutionSnapshot('p1', 'v2.4', t0 + 30_000)).toBeUndefined();
    expect(cache.getExecutionUi('p1')?.selectedFixVersions).toEqual([]);
    expect(cache.getExecutionUi('p1')?.search).toBe('sso');
  });
});
