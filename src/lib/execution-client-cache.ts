import {
  normalizeFixVersionSelection,
  type GitHubExecutionResponse,
  type GitHubIssueOverlay,
  type GitHubPeopleSummaryResponse,
  type ProjectGitHubConfig
} from './github';

export type ExecutionWorkspaceTab = 'queue' | 'people';
export type ExecutionLinkFilter = 'all' | 'linked' | 'unlinked';
export type PeopleRangePreset = '24h' | '3d' | '7d' | '14d' | 'custom';
export type PeopleActivityKindFilter = 'all' | 'commit-group' | 'pr-event' | 'status-change';

export type ExecutionSnapshotData = Extract<GitHubExecutionResponse, { ok: true }>;
export type PeopleSummaryData = Extract<GitHubPeopleSummaryResponse, { ok: true }>;

export interface ExecutionUiState {
  activeTab: ExecutionWorkspaceTab;
  selectedFixVersions: string[];
  search: string;
  personFilter: string;
  stageFilter: string;
  linkFilter: ExecutionLinkFilter;
  labelFilter: string;
  stalledOnly: boolean;
  sortByDwell: boolean;
  includeNativeTasks: boolean;
}

export interface PeopleUiState {
  rangePreset: PeopleRangePreset;
  customSince: string;
  customUntil: string;
  selectedHandle: string;
  kindFilter: PeopleActivityKindFilter;
}

export interface CachedSnapshotEntry<T> {
  data: T;
  storedAtMs: number;
  fresh: boolean;
}

export const DEFAULT_CLIENT_FRESH_TTL_MS = 2 * 60_000;

export function buildGitHubConfigFingerprint(github: ProjectGitHubConfig | undefined): string {
  if (!github) return '';
  const repos = [...(github.activeRepos ?? [])].sort().join(',');
  const activeStatuses = [...(github.activeStatusNames ?? [])].sort().join(',');
  const doneStatuses = [...(github.doneStatusNames ?? [])].sort().join(',');
  return [
    github.org,
    github.projectId,
    github.trackingRepo,
    github.fixVersionFieldId,
    github.fixVersionFieldType,
    github.activeFixVersion,
    repos,
    activeStatuses,
    doneStatuses,
    String(github.defaultDwellThresholdHours ?? '')
  ].join('|');
}

export function buildFixVersionCacheKey(fixVersions: readonly string[] | undefined, activeFixVersion: string): string {
  return normalizeFixVersionSelection(fixVersions, activeFixVersion)
    .map((entry) => entry.toLowerCase())
    .sort()
    .join('|');
}

export function buildPeopleRangeCacheKey(preset: PeopleRangePreset, customSince: string, customUntil: string): string {
  if (preset === 'custom') {
    return `custom:${customSince.trim()}:${customUntil.trim()}`;
  }
  return preset;
}

export function formatRelativeSyncTime(
  fetchedAtIso: string | undefined,
  nowMs: number = Date.now()
): string | undefined {
  if (!fetchedAtIso) return undefined;
  const fetchedMs = Date.parse(fetchedAtIso);
  if (Number.isNaN(fetchedMs)) return undefined;
  const diffMs = Math.max(0, nowMs - fetchedMs);
  if (diffMs < 45_000) return 'Synced just now';
  if (diffMs < 3_600_000) return `Synced ${Math.max(1, Math.round(diffMs / 60_000))}m ago`;
  if (diffMs < 86_400_000) return `Synced ${Math.max(1, Math.round(diffMs / 3_600_000))}h ago`;
  return 'Synced >1d ago';
}

interface ProjectCacheBucket {
  fingerprint: string;
  executionUi?: ExecutionUiState;
  peopleUi?: PeopleUiState;
  executionSnapshots: Map<string, { data: ExecutionSnapshotData; storedAtMs: number }>;
  peopleSummaries: Map<string, { data: PeopleSummaryData; storedAtMs: number }>;
}

export interface ExecutionClientCache {
  syncProjectConfig(projectId: string, fingerprint: string): void;
  getExecutionUi(projectId: string): ExecutionUiState | undefined;
  setExecutionUi(projectId: string, ui: ExecutionUiState): void;
  getPeopleUi(projectId: string): PeopleUiState | undefined;
  setPeopleUi(projectId: string, ui: PeopleUiState): void;
  getExecutionSnapshot(
    projectId: string,
    selectionKey: string,
    nowMs?: number
  ): CachedSnapshotEntry<ExecutionSnapshotData> | undefined;
  setExecutionSnapshot(projectId: string, selectionKey: string, data: ExecutionSnapshotData, nowMs?: number): void;
  getPeopleSummary(
    projectId: string,
    rangeKey: string,
    nowMs?: number
  ): CachedSnapshotEntry<PeopleSummaryData> | undefined;
  setPeopleSummary(projectId: string, rangeKey: string, data: PeopleSummaryData, nowMs?: number): void;
  patchIssue(projectId: string, updated: GitHubIssueOverlay): void;
  invalidateSnapshots(projectId: string): void;
  invalidatePeopleSummaries(projectId: string): void;
  clear(): void;
}

export function createExecutionClientCache(freshTtlMs: number = DEFAULT_CLIENT_FRESH_TTL_MS): ExecutionClientCache {
  const buckets = new Map<string, ProjectCacheBucket>();

  function getOrCreateBucket(projectId: string, fingerprint = ''): ProjectCacheBucket {
    let bucket = buckets.get(projectId);
    if (!bucket) {
      bucket = {
        fingerprint,
        executionSnapshots: new Map(),
        peopleSummaries: new Map()
      };
      buckets.set(projectId, bucket);
    }
    return bucket;
  }

  return {
    syncProjectConfig(projectId: string, fingerprint: string): void {
      const existing = buckets.get(projectId);
      if (!existing) {
        getOrCreateBucket(projectId, fingerprint);
        return;
      }
      if (existing.fingerprint !== fingerprint) {
        existing.fingerprint = fingerprint;
        existing.executionSnapshots.clear();
        existing.peopleSummaries.clear();
        // Reset selectedFixVersions when GitHub config changes (e.g. new activeFixVersion or project).
        if (existing.executionUi) {
          existing.executionUi = { ...existing.executionUi, selectedFixVersions: [] };
        }
      }
    },

    getExecutionUi(projectId: string): ExecutionUiState | undefined {
      return buckets.get(projectId)?.executionUi;
    },

    setExecutionUi(projectId: string, ui: ExecutionUiState): void {
      const bucket = getOrCreateBucket(projectId);
      bucket.executionUi = { ...ui, selectedFixVersions: [...ui.selectedFixVersions] };
    },

    getPeopleUi(projectId: string): PeopleUiState | undefined {
      return buckets.get(projectId)?.peopleUi;
    },

    setPeopleUi(projectId: string, ui: PeopleUiState): void {
      const bucket = getOrCreateBucket(projectId);
      bucket.peopleUi = { ...ui };
    },

    getExecutionSnapshot(
      projectId: string,
      selectionKey: string,
      nowMs: number = Date.now()
    ): CachedSnapshotEntry<ExecutionSnapshotData> | undefined {
      const hit = buckets.get(projectId)?.executionSnapshots.get(selectionKey);
      if (!hit) return undefined;
      return {
        data: hit.data,
        storedAtMs: hit.storedAtMs,
        fresh: nowMs - hit.storedAtMs < freshTtlMs
      };
    },

    setExecutionSnapshot(
      projectId: string,
      selectionKey: string,
      data: ExecutionSnapshotData,
      nowMs: number = Date.now()
    ): void {
      const bucket = getOrCreateBucket(projectId);
      bucket.executionSnapshots.set(selectionKey, { data, storedAtMs: nowMs });
    },

    getPeopleSummary(
      projectId: string,
      rangeKey: string,
      nowMs: number = Date.now()
    ): CachedSnapshotEntry<PeopleSummaryData> | undefined {
      const hit = buckets.get(projectId)?.peopleSummaries.get(rangeKey);
      if (!hit) return undefined;
      return {
        data: hit.data,
        storedAtMs: hit.storedAtMs,
        fresh: nowMs - hit.storedAtMs < freshTtlMs
      };
    },

    setPeopleSummary(projectId: string, rangeKey: string, data: PeopleSummaryData, nowMs: number = Date.now()): void {
      const bucket = getOrCreateBucket(projectId);
      bucket.peopleSummaries.set(rangeKey, { data, storedAtMs: nowMs });
    },

    patchIssue(projectId: string, updated: GitHubIssueOverlay): void {
      const bucket = buckets.get(projectId);
      if (!bucket) return;
      for (const [key, entry] of bucket.executionSnapshots.entries()) {
        if (!entry.data.items.some((item) => item.issue.key === updated.key)) continue;
        bucket.executionSnapshots.set(key, {
          storedAtMs: entry.storedAtMs,
          data: {
            ...entry.data,
            items: entry.data.items.map((item) => (item.issue.key === updated.key ? { ...item, issue: updated } : item))
          }
        });
      }
      // Stage or assignee mutations alter People WIP counts and activity timeline.
      bucket.peopleSummaries.clear();
    },

    invalidateSnapshots(projectId: string): void {
      const bucket = buckets.get(projectId);
      if (!bucket) return;
      bucket.executionSnapshots.clear();
      bucket.peopleSummaries.clear();
    },

    invalidatePeopleSummaries(projectId: string): void {
      buckets.get(projectId)?.peopleSummaries.clear();
    },

    clear(): void {
      buckets.clear();
    }
  };
}
