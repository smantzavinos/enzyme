import { createHash } from 'node:crypto';
import { env } from '$env/dynamic/private';
import { bot, plain, spineBoard } from '$lib/backlog';
import {
  DEFAULT_DWELL_THRESHOLD_HOURS,
  GITHUB_FIX_VERSION_ALL,
  GITHUB_FIX_VERSION_NONE,
  deriveActiveNativeTasks,
  formatGitHubIssueRef,
  inferDefaultStatusRoles,
  normalizeFixVersionSelection,
  normalizeGitHubHandle,
  normalizeGitHubRepo,
  type ExecutionLinkedWbsSummary,
  type GitHubActivityEvent,
  type GitHubCreateAndLinkResponse,
  type GitHubErrorBody,
  type GitHubExecutionItem,
  type GitHubExecutionResponse,
  type GitHubIssueDetailsResponse,
  type GitHubIssueOverlay,
  type GitHubIssueReference,
  type GitHubLinkedPullRequest,
  type GitHubMutationItemResponse,
  type GitHubOrgProjectsResponse,
  type GitHubPeopleSummaryResponse,
  type GitHubPersonSummary,
  type GitHubProjectField,
  type GitHubProjectSchemaResponse,
  type GitHubReconcileEntry,
  type GitHubReconcileResponse,
  type GitHubReferenceResult,
  type GitHubRefreshResponse,
  type GitHubSingleSelectOption,
  type GitHubStatusResponse,
  type ProjectGitHubConfig
} from '$lib/github';
import { calculateSchedule } from '$lib/scheduling';
import { allItems, findItem, visibleItems, type WbsProject } from '$lib/wbs';
import {
  GitHubClient,
  GitHubClientError,
  githubConfiguration,
  type GitHubConfiguration,
  type GitHubFetch,
  type RawGitHubOpenIssue,
  type RawGitHubProjectItem
} from './github-client';
import { executeCommand, loadProject } from './project-service';

const SCHEMA_FRESH_TTL_MS = 15 * 60_000;
const SCHEMA_STALE_TTL_MS = 60 * 60_000;
const ORG_PROJECTS_FRESH_TTL_MS = 15 * 60_000;
const ORG_PROJECTS_STALE_TTL_MS = 60 * 60_000;
const BOARD_METADATA_FRESH_TTL_MS = 3 * 60_000;
const BOARD_METADATA_STALE_TTL_MS = 15 * 60_000;
const ISSUE_ENTITY_FRESH_TTL_MS = 5 * 60_000;
const ISSUE_ENTITY_STALE_TTL_MS = 20 * 60_000;
const PRS_ACTIVITY_FRESH_TTL_MS = 2 * 60_000;
const PRS_ACTIVITY_STALE_TTL_MS = 10 * 60_000;
const TRACKING_ISSUES_FRESH_TTL_MS = 3 * 60_000;
const TRACKING_ISSUES_STALE_TTL_MS = 15 * 60_000;
const ACTIVITY_BUCKET_MS = 2 * 60_000;
const MAX_CACHE_ENTRIES = 1_000;

interface CacheEntry {
  value: unknown;
  fetchedAtMs: number;
  freshUntil: number;
  staleUntil: number;
}

export interface CacheReadResult<T> {
  value: T;
  fetchedAtMs: number;
  stale: boolean;
}

export interface CacheLoadOptions {
  freshTtlMs: number;
  staleTtlMs?: number;
  nowMs: number;
  forceRefresh?: boolean;
}

export interface GitHubReadCache {
  get<T>(key: string, nowMs: number): T | undefined;
  getEntry<T>(key: string, nowMs: number): CacheReadResult<T> | undefined;
  set<T>(key: string, value: T, freshTtlMs: number, nowMs: number, staleTtlMs?: number): void;
  getOrLoad<T>(key: string, options: CacheLoadOptions, loader: () => Promise<T>): Promise<CacheReadResult<T>>;
  runInFlight<T>(key: string, loader: () => Promise<T>): Promise<T>;
  invalidatePrefix(prefix: string): void;
  clear(): void;
}

export function createGitHubReadCache(): GitHubReadCache {
  const entries = new Map<string, CacheEntry>();
  const inFlight = new Map<string, Promise<unknown>>();

  const set = <T>(key: string, value: T, freshTtlMs: number, nowMs: number, staleTtlMs?: number): void => {
    if (entries.size >= MAX_CACHE_ENTRIES && !entries.has(key)) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey !== undefined) entries.delete(oldestKey);
    }
    const effectiveStaleTtlMs = Math.max(freshTtlMs, staleTtlMs ?? freshTtlMs);
    entries.set(key, {
      value,
      fetchedAtMs: nowMs,
      freshUntil: nowMs + freshTtlMs,
      staleUntil: nowMs + effectiveStaleTtlMs
    });
  };

  const getEntry = <T>(key: string, nowMs: number): CacheReadResult<T> | undefined => {
    const hit = entries.get(key);
    if (!hit) return undefined;
    if (hit.staleUntil <= nowMs) {
      entries.delete(key);
      return undefined;
    }
    return {
      value: hit.value as T,
      fetchedAtMs: hit.fetchedAtMs,
      stale: hit.freshUntil <= nowMs
    };
  };

  const runInFlight = <T>(key: string, loader: () => Promise<T>): Promise<T> => {
    const existing = inFlight.get(key);
    if (existing) return existing as Promise<T>;
    const promise = loader().finally(() => {
      if (inFlight.get(key) === promise) inFlight.delete(key);
    });
    inFlight.set(key, promise);
    return promise;
  };

  const getOrLoad = async <T>(
    key: string,
    options: CacheLoadOptions,
    loader: () => Promise<T>
  ): Promise<CacheReadResult<T>> => {
    if (!options.forceRefresh) {
      const hit = getEntry<T>(key, options.nowMs);
      if (hit) {
        if (hit.stale) {
          // Stale-while-revalidate: serve immediately and refresh once in background.
          void runInFlight(`swr:${key}`, async () => {
            try {
              const refreshed = await loader();
              set(key, refreshed, options.freshTtlMs, options.nowMs, options.staleTtlMs);
            } catch {
              // Keep existing stale entry if background refresh fails transiently.
            }
          });
        }
        return hit;
      }
    }

    const loadKey = options.forceRefresh ? `force:${key}:${options.nowMs}` : `load:${key}`;
    return runInFlight(loadKey, async () => {
      const value = await loader();
      set(key, value, options.freshTtlMs, options.nowMs, options.staleTtlMs);
      return { value, fetchedAtMs: options.nowMs, stale: false };
    });
  };

  return {
    get<T>(key: string, nowMs: number): T | undefined {
      const hit = getEntry<T>(key, nowMs);
      return hit && !hit.stale ? hit.value : undefined;
    },
    getEntry,
    set,
    getOrLoad,
    runInFlight,
    invalidatePrefix(prefix: string): void {
      for (const key of entries.keys()) {
        if (key.startsWith(prefix)) entries.delete(key);
      }
    },
    clear(): void {
      entries.clear();
      inFlight.clear();
    }
  };
}

async function loadWithCache<T>(
  cache: GitHubReadCache | undefined,
  key: string,
  options: CacheLoadOptions,
  loader: () => Promise<T>
): Promise<CacheReadResult<T>> {
  if (!cache) {
    return { value: await loader(), fetchedAtMs: options.nowMs, stale: false };
  }
  return cache.getOrLoad(key, options, loader);
}

const defaultGitHubReadCache = createGitHubReadCache();

export interface GitHubServiceDependencies {
  configuration?: GitHubConfiguration;
  fetcher?: GitHubFetch;
  environment?: Record<string, string | undefined>;
  now?: () => Date;
  loadProject?: typeof loadProject;
  executeCommand?: typeof executeCommand;
  cache?: GitHubReadCache | null;
  forceRefresh?: boolean;
  fixVersions?: readonly string[];
}

export interface CreateAndLinkIssueRequest {
  expectedRevision: string;
  itemId: string;
  title: string;
  body?: string;
  repo?: string;
  statusOptionId?: string;
  assignees?: string[];
}

export interface UpdateFixVersionRequest {
  repo: string;
  number: number;
  fixVersion: string | null;
}

export interface UpdateItemStatusRequest {
  repo: string;
  number: number;
  projectItemId?: string;
  statusOptionId: string;
}

export interface UpdateItemAssigneesRequest {
  repo: string;
  number: number;
  assignees: string[];
}

async function mapConcurrent<T>(values: T[], limit: number, visit: (value: T) => Promise<void>): Promise<void> {
  let index = 0;
  const worker = async () => {
    while (index < values.length) {
      const value = values[index++];
      if (value !== undefined) await visit(value);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, worker));
}

function toGitHubError(error: unknown, fallback: string): GitHubErrorBody {
  if (error instanceof GitHubClientError) return { code: error.code, message: error.message };
  return { code: 'github-unavailable', message: fallback };
}

function getConfig(dependencies: GitHubServiceDependencies): GitHubConfiguration | undefined {
  return dependencies.configuration ?? githubConfiguration(dependencies.environment ?? env);
}

function resolveStatusRoles(
  config: ProjectGitHubConfig,
  statusOptions: readonly GitHubSingleSelectOption[]
): { activeStatusNames: string[]; doneStatusNames: string[] } {
  const inferred = inferDefaultStatusRoles(statusOptions);
  return {
    activeStatusNames: config.activeStatusNames?.length ? [...config.activeStatusNames] : inferred.activeStatusNames,
    doneStatusNames: config.doneStatusNames?.length ? [...config.doneStatusNames] : inferred.doneStatusNames
  };
}

export function toOverlay(
  raw: RawGitHubProjectItem,
  config: ProjectGitHubConfig | undefined,
  doneStatusNames: readonly string[],
  nowMs: number
): GitHubIssueOverlay {
  const lastTransition = raw.transitions[raw.transitions.length - 1];
  const dwellEnteredAt = lastTransition?.changedAt ?? raw.addedToProjectAt ?? raw.createdAt;
  const dwellApproximate = !lastTransition;
  const enteredMs = Date.parse(dwellEnteredAt);
  const dwellHours =
    Number.isFinite(enteredMs) && nowMs >= enteredMs ? Math.round(((nowMs - enteredMs) / 3_600_000) * 10) / 10 : 0;
  const doneSet = new Set(doneStatusNames.map((name) => name.toLowerCase()));
  const isDone = raw.state === 'closed' || (raw.status !== undefined && doneSet.has(raw.status.toLowerCase()));
  const threshold =
    (raw.status ? config?.stageDwellThresholdsHours?.[raw.status] : undefined) ??
    config?.defaultDwellThresholdHours ??
    DEFAULT_DWELL_THRESHOLD_HOURS;
  const stalled = !isDone && dwellHours > threshold;

  return {
    ref: raw.ref,
    key: formatGitHubIssueRef(raw.ref),
    url: raw.url,
    title: raw.title,
    state: raw.state,
    assignees: raw.assignees,
    ...(raw.projectItemId ? { projectItemId: raw.projectItemId } : {}),
    ...(raw.status ? { status: raw.status } : {}),
    ...(raw.statusOptionId ? { statusOptionId: raw.statusOptionId } : {}),
    ...(raw.fixVersion ? { fixVersion: raw.fixVersion } : {}),
    dwellHours,
    dwellEnteredAt,
    dwellApproximate,
    stalled,
    pullRequests: raw.pullRequests
  };
}

function openIssueToOverlay(raw: RawGitHubOpenIssue, nowMs: number): GitHubIssueOverlay {
  const enteredMs = Date.parse(raw.createdAt);
  const dwellHours =
    Number.isFinite(enteredMs) && nowMs >= enteredMs ? Math.round(((nowMs - enteredMs) / 3_600_000) * 10) / 10 : 0;
  return {
    ref: raw.ref,
    key: formatGitHubIssueRef(raw.ref),
    url: raw.url,
    title: raw.title,
    state: raw.state,
    assignees: raw.assignees,
    dwellHours,
    dwellEnteredAt: raw.createdAt,
    dwellApproximate: true,
    stalled: false,
    pullRequests: []
  };
}

function buildWbsLinkIndex(project: WbsProject): {
  byIssueKey: Map<string, ExecutionLinkedWbsSummary[]>;
  itemIdsByIssueKey: Map<string, string[]>;
  refs: GitHubIssueReference[];
} {
  const schedule = calculateSchedule(project);
  const allIds = new Set(allItems(project).map((item) => item.id));
  const numbered = visibleItems(project, allIds);
  const byId = new Map(numbered.map((row) => [row.item.id, row]));
  const byIssueKey = new Map<string, ExecutionLinkedWbsSummary[]>();
  const itemIdsByIssueKey = new Map<string, string[]>();
  const refsByKey = new Map<string, GitHubIssueReference>();

  for (const row of numbered) {
    const scheduled = schedule.items[row.item.id];
    const parent = row.parentId ? byId.get(row.parentId) : undefined;
    for (const ref of row.item.githubIssues ?? []) {
      const normalized: GitHubIssueReference = { repo: ref.repo.toLowerCase(), number: ref.number };
      const key = formatGitHubIssueRef(normalized);
      refsByKey.set(key, normalized);
      const summary: ExecutionLinkedWbsSummary = {
        itemId: row.item.id,
        number: row.number,
        title: row.item.title,
        ...(row.parentId ? { parentId: row.parentId } : {}),
        ...(parent ? { parentTitle: `${parent.number} ${parent.item.title}` } : {}),
        labels: [...(row.item.labels ?? [])],
        ...(row.item.deadline ? { deadline: row.item.deadline } : {}),
        missedDeadline: Boolean(row.item.deadline && scheduled && scheduled.finishDate > row.item.deadline)
      };
      const summaries = byIssueKey.get(key) ?? [];
      summaries.push(summary);
      byIssueKey.set(key, summaries);

      const ids = itemIdsByIssueKey.get(key) ?? [];
      if (!ids.includes(row.item.id)) ids.push(row.item.id);
      itemIdsByIssueKey.set(key, ids);
    }
  }
  return { byIssueKey, itemIdsByIssueKey, refs: [...refsByKey.values()] };
}

function resolveCache(dependencies: GitHubServiceDependencies): GitHubReadCache | undefined {
  if (dependencies.cache !== undefined) return dependencies.cache ?? undefined;
  if (dependencies.fetcher !== undefined) return undefined;
  return defaultGitHubReadCache;
}

function buildCacheScope(config: GitHubConfiguration): string {
  const tokenHash = createHash('sha256').update(config.token).digest('hex').slice(0, 12);
  return `${config.apiUrl}:${tokenHash}`;
}

function metadataCacheKey(cacheScope: string, projectId: string, fixVersionFieldId: string): string {
  return `${cacheScope}:in-scope:${projectId}:metadata:${fixVersionFieldId}`;
}

function issueEntityKey(cacheScope: string, projectId: string, issueKey: string): string {
  return `${cacheScope}:item:${projectId}:${issueKey}`;
}

function prEntityKey(cacheScope: string, prNodeId: string): string {
  return `${cacheScope}:pr:${prNodeId}`;
}

function trackingIssuesCacheKey(cacheScope: string, trackingRepo: string): string {
  return `${cacheScope}:tracking-issues:${trackingRepo.toLowerCase()}`;
}

function bucketTimestampMs(ms: number): number {
  return Math.floor(ms / ACTIVITY_BUCKET_MS);
}

async function fetchProjectSchemaCached(
  client: GitHubClient,
  cache: GitHubReadCache | undefined,
  cacheScope: string,
  projectId: string,
  nowMs: number,
  forceRefresh: boolean
): Promise<{
  statusField?: { id: string; name: string; options: GitHubSingleSelectOption[] };
  fields: GitHubProjectField[];
}> {
  const key = `${cacheScope}:schema:${projectId}`;
  const result = await loadWithCache(
    cache,
    key,
    { freshTtlMs: SCHEMA_FRESH_TTL_MS, staleTtlMs: SCHEMA_STALE_TTL_MS, nowMs, forceRefresh },
    () => client.getProjectSchema(projectId)
  );
  return result.value;
}

async function fetchProjectItemsMetadataCached(
  client: GitHubClient,
  cache: GitHubReadCache | undefined,
  cacheScope: string,
  githubConfig: ProjectGitHubConfig,
  nowMs: number,
  forceRefresh: boolean
): Promise<CacheReadResult<RawGitHubProjectItem[]>> {
  const key = metadataCacheKey(cacheScope, githubConfig.projectId, githubConfig.fixVersionFieldId);
  return loadWithCache(
    cache,
    key,
    { freshTtlMs: BOARD_METADATA_FRESH_TTL_MS, staleTtlMs: BOARD_METADATA_STALE_TTL_MS, nowMs, forceRefresh },
    () => client.listProjectItemsMetadata(githubConfig.projectId, githubConfig.fixVersionFieldId)
  );
}

function mergeMetadataIntoHydrated(
  entity: RawGitHubProjectItem,
  meta: RawGitHubProjectItem,
  metaNewer: boolean
): RawGitHubProjectItem {
  if (!metaNewer) return entity;
  return {
    ...entity,
    ...(meta.projectItemId ? { projectItemId: meta.projectItemId } : {}),
    ...(meta.fixVersion !== undefined ? { fixVersion: meta.fixVersion } : { fixVersion: undefined }),
    ...(meta.status !== undefined ? { status: meta.status } : {}),
    ...(meta.statusOptionId !== undefined ? { statusOptionId: meta.statusOptionId } : {})
  };
}

function patchCachedProjectItem(
  cache: GitHubReadCache | undefined,
  cacheScope: string,
  githubConfig: ProjectGitHubConfig,
  updated: RawGitHubProjectItem,
  nowMs: number,
  options?: { invalidateTrackingIssues?: boolean }
): void {
  if (!cache) return;
  const issueKey = formatGitHubIssueRef(updated.ref);
  cache.set(
    issueEntityKey(cacheScope, githubConfig.projectId, issueKey),
    updated,
    ISSUE_ENTITY_FRESH_TTL_MS,
    nowMs,
    ISSUE_ENTITY_STALE_TTL_MS
  );
  const metaKey = metadataCacheKey(cacheScope, githubConfig.projectId, githubConfig.fixVersionFieldId);
  const metaEntry = cache.getEntry<RawGitHubProjectItem[]>(metaKey, nowMs);
  if (metaEntry) {
    const idx = metaEntry.value.findIndex((entry) => formatGitHubIssueRef(entry.ref) === issueKey);
    const nextMeta =
      idx >= 0
        ? metaEntry.value.map((entry, i) => (i === idx ? updated : entry))
        : updated.projectItemId
          ? [...metaEntry.value, updated]
          : metaEntry.value;
    cache.set(metaKey, nextMeta, BOARD_METADATA_FRESH_TTL_MS, metaEntry.fetchedAtMs, BOARD_METADATA_STALE_TTL_MS);
  }
  if (options?.invalidateTrackingIssues) {
    cache.invalidatePrefix(trackingIssuesCacheKey(cacheScope, githubConfig.trackingRepo));
  }
}

async function enrichItemsWithPrReadinessCached(
  client: GitHubClient,
  cache: GitHubReadCache | undefined,
  cacheScope: string,
  items: readonly RawGitHubProjectItem[],
  nowMs: number,
  forceRefresh: boolean
): Promise<{ items: RawGitHubProjectItem[]; oldestPrFetchedAtMs?: number }> {
  const uniquePrIds: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    for (const pr of item.pullRequests) {
      if (pr.nodeId && !seen.has(pr.nodeId)) {
        seen.add(pr.nodeId);
        uniquePrIds.push(pr.nodeId);
      }
    }
  }
  if (uniquePrIds.length === 0) return { items: [...items] };

  const prByNodeId = new Map<string, GitHubLinkedPullRequest>();
  const missingIds: string[] = [];
  const staleIds: string[] = [];
  let oldestPrFetchedAtMs: number | undefined;

  for (const nodeId of uniquePrIds) {
    if (!forceRefresh && cache) {
      const hit = cache.getEntry<GitHubLinkedPullRequest>(prEntityKey(cacheScope, nodeId), nowMs);
      if (hit) {
        prByNodeId.set(nodeId, hit.value);
        if (oldestPrFetchedAtMs === undefined || hit.fetchedAtMs < oldestPrFetchedAtMs) {
          oldestPrFetchedAtMs = hit.fetchedAtMs;
        }
        if (hit.stale) staleIds.push(nodeId);
        continue;
      }
    }
    missingIds.push(nodeId);
  }

  if (missingIds.length > 0) {
    const sortedIds = [...missingIds].sort().join(',');
    const batchKey = forceRefresh
      ? `force-hydrate-prs:${cacheScope}:${nowMs}:${sortedIds}`
      : `hydrate-prs:${cacheScope}:${sortedIds}`;
    const loadPrs = async (): Promise<GitHubLinkedPullRequest[]> => {
      const hydrated = await client.hydratePullRequests(missingIds);
      if (cache) {
        for (const pr of hydrated) {
          if (!pr.nodeId) continue;
          cache.set(
            prEntityKey(cacheScope, pr.nodeId),
            pr,
            PRS_ACTIVITY_FRESH_TTL_MS,
            nowMs,
            PRS_ACTIVITY_STALE_TTL_MS
          );
        }
      }
      return hydrated;
    };
    const freshlyHydrated = cache ? await cache.runInFlight(batchKey, loadPrs) : await loadPrs();
    for (const pr of freshlyHydrated) {
      if (pr.nodeId) prByNodeId.set(pr.nodeId, pr);
    }
  }

  if (staleIds.length > 0 && cache) {
    const sortedStale = [...staleIds].sort().join(',');
    void cache.runInFlight(`swr-hydrate-prs:${cacheScope}:${sortedStale}`, async () => {
      try {
        const refreshed = await client.hydratePullRequests(staleIds);
        for (const pr of refreshed) {
          if (!pr.nodeId) continue;
          cache.set(
            prEntityKey(cacheScope, pr.nodeId),
            pr,
            PRS_ACTIVITY_FRESH_TTL_MS,
            nowMs,
            PRS_ACTIVITY_STALE_TTL_MS
          );
        }
      } catch {
        // Keep stale PR readiness entries on transient refresh errors.
      }
    });
  }

  const enriched = items.map((item) => {
    if (item.pullRequests.length === 0) return item;
    let changed = false;
    const pullRequests = item.pullRequests.map((pr) => {
      const hydrated = pr.nodeId ? prByNodeId.get(pr.nodeId) : undefined;
      if (!hydrated) return pr;
      changed = true;
      return hydrated;
    });
    return changed ? { ...item, pullRequests } : item;
  });

  return {
    items: enriched,
    ...(oldestPrFetchedAtMs !== undefined ? { oldestPrFetchedAtMs } : {})
  };
}

export async function hydrateMatchingItemsCached(
  client: GitHubClient,
  cache: GitHubReadCache | undefined,
  cacheScope: string,
  projectId: string,
  matching: readonly RawGitHubProjectItem[],
  metadataFetchedAtMs: number,
  nowMs: number,
  forceRefresh: boolean
): Promise<{ items: RawGitHubProjectItem[]; fetchedAtMs: number }> {
  if (matching.length === 0) return { items: [], fetchedAtMs: metadataFetchedAtMs };

  const resolvedByKey = new Map<string, RawGitHubProjectItem>();
  const missing: RawGitHubProjectItem[] = [];
  const staleToRevalidate: RawGitHubProjectItem[] = [];
  let oldestFetchedAtMs = metadataFetchedAtMs;

  for (const meta of matching) {
    const key = formatGitHubIssueRef(meta.ref);
    if (!forceRefresh && cache) {
      const hit = cache.getEntry<RawGitHubProjectItem>(issueEntityKey(cacheScope, projectId, key), nowMs);
      if (hit) {
        resolvedByKey.set(key, mergeMetadataIntoHydrated(hit.value, meta, metadataFetchedAtMs > hit.fetchedAtMs));
        if (hit.fetchedAtMs < oldestFetchedAtMs) oldestFetchedAtMs = hit.fetchedAtMs;
        if (hit.stale) staleToRevalidate.push(meta);
        continue;
      }
    }
    missing.push(meta);
  }

  if (missing.length > 0) {
    const missingKeys = missing
      .map((item) => formatGitHubIssueRef(item.ref))
      .sort()
      .join(',');
    const batchKey = forceRefresh
      ? `force-hydrate:${cacheScope}:${projectId}:${nowMs}:${missingKeys}`
      : `hydrate:${cacheScope}:${projectId}:${missingKeys}`;
    const hydrate = async (): Promise<RawGitHubProjectItem[]> => {
      const hydrated = await client.hydrateProjectItems(projectId, missing);
      if (cache) {
        for (const item of hydrated) {
          cache.set(
            issueEntityKey(cacheScope, projectId, formatGitHubIssueRef(item.ref)),
            item,
            ISSUE_ENTITY_FRESH_TTL_MS,
            nowMs,
            ISSUE_ENTITY_STALE_TTL_MS
          );
        }
      }
      return hydrated;
    };
    const freshlyHydrated = cache ? await cache.runInFlight(batchKey, hydrate) : await hydrate();
    for (const item of freshlyHydrated) {
      resolvedByKey.set(formatGitHubIssueRef(item.ref), item);
    }
  }

  if (staleToRevalidate.length > 0 && cache) {
    const staleKeys = staleToRevalidate
      .map((item) => formatGitHubIssueRef(item.ref))
      .sort()
      .join(',');
    void cache.runInFlight(`swr-hydrate:${cacheScope}:${projectId}:${staleKeys}`, async () => {
      try {
        const refreshed = await client.hydrateProjectItems(projectId, staleToRevalidate);
        for (const item of refreshed) {
          cache.set(
            issueEntityKey(cacheScope, projectId, formatGitHubIssueRef(item.ref)),
            item,
            ISSUE_ENTITY_FRESH_TTL_MS,
            nowMs,
            ISSUE_ENTITY_STALE_TTL_MS
          );
        }
      } catch {
        // Keep stale entities if background revalidation fails transiently.
      }
    });
  }

  const ordered = matching.map((meta) => resolvedByKey.get(formatGitHubIssueRef(meta.ref)) ?? meta);
  const prEnriched = await enrichItemsWithPrReadinessCached(client, cache, cacheScope, ordered, nowMs, forceRefresh);
  if (prEnriched.oldestPrFetchedAtMs !== undefined && prEnriched.oldestPrFetchedAtMs < oldestFetchedAtMs) {
    oldestFetchedAtMs = prEnriched.oldestPrFetchedAtMs;
  }
  return { items: prEnriched.items, fetchedAtMs: oldestFetchedAtMs };
}

function filterMetadataByFixVersions(
  metadata: readonly RawGitHubProjectItem[],
  selectedFixVersions: readonly string[]
): RawGitHubProjectItem[] {
  if (selectedFixVersions.includes(GITHUB_FIX_VERSION_ALL)) {
    return [...metadata];
  }
  const includeNone = selectedFixVersions.includes(GITHUB_FIX_VERSION_NONE);
  const wantedLower = new Set(
    selectedFixVersions
      .filter((entry) => entry !== GITHUB_FIX_VERSION_ALL && entry !== GITHUB_FIX_VERSION_NONE)
      .map((entry) => entry.toLowerCase())
  );
  return metadata.filter((item) => {
    const value = item.fixVersion?.trim();
    if (!value) return includeNone;
    return wantedLower.has(value.toLowerCase());
  });
}

function collectAvailableFixVersions(
  schemaOptions: readonly GitHubSingleSelectOption[],
  metadata: readonly RawGitHubProjectItem[],
  activeFixVersion: string
): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  const push = (value: string | undefined) => {
    const trimmed = value?.trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();
    if (seen.has(lower)) return;
    seen.add(lower);
    ordered.push(trimmed);
  };
  for (const option of schemaOptions) {
    push(option.name);
  }
  push(activeFixVersion);
  const extras: string[] = [];
  for (const item of metadata) {
    const trimmed = item.fixVersion?.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    extras.push(trimmed);
  }
  extras.sort((a, b) => a.localeCompare(b));
  return [...ordered, ...extras];
}

async function fetchInScopeProjectItemsCached(
  client: GitHubClient,
  cache: GitHubReadCache | undefined,
  cacheScope: string,
  githubConfig: ProjectGitHubConfig,
  nowMs: number,
  forceRefresh: boolean,
  fixVersions?: readonly string[]
): Promise<{
  items: RawGitHubProjectItem[];
  metadata: RawGitHubProjectItem[];
  selectedFixVersions: string[];
  fetchedAtMs: number;
}> {
  const selectedFixVersions = normalizeFixVersionSelection(fixVersions, githubConfig.activeFixVersion);
  const metadataResult = await fetchProjectItemsMetadataCached(
    client,
    cache,
    cacheScope,
    githubConfig,
    nowMs,
    forceRefresh
  );
  const matching = filterMetadataByFixVersions(metadataResult.value, selectedFixVersions);
  const hydratedResult = await hydrateMatchingItemsCached(
    client,
    cache,
    cacheScope,
    githubConfig.projectId,
    matching,
    metadataResult.fetchedAtMs,
    nowMs,
    forceRefresh
  );
  return {
    items: hydratedResult.items,
    metadata: metadataResult.value,
    selectedFixVersions,
    fetchedAtMs: hydratedResult.fetchedAtMs
  };
}

async function fetchOpenReviewPrsCached(
  client: GitHubClient,
  cache: GitHubReadCache | undefined,
  cacheScope: string,
  githubConfig: ProjectGitHubConfig,
  mappedHandles: readonly string[],
  nowMs: number,
  forceRefresh: boolean
): Promise<CacheReadResult<GitHubLinkedPullRequest[]>> {
  const activeRepos = githubConfig.activeRepos?.length ? [...githubConfig.activeRepos].sort() : undefined;
  const scopePart = activeRepos
    ? `repos:${activeRepos.join(',')}`
    : `org:${githubConfig.org}:${[...mappedHandles].sort().join(',')}`;
  const key = `${cacheScope}:open-prs:${scopePart}`;
  return loadWithCache(
    cache,
    key,
    { freshTtlMs: PRS_ACTIVITY_FRESH_TTL_MS, staleTtlMs: PRS_ACTIVITY_STALE_TTL_MS, nowMs, forceRefresh },
    () =>
      activeRepos
        ? client.listRepoOpenPullRequests(activeRepos)
        : client.listOrgOpenPullRequests(githubConfig.org, mappedHandles)
  );
}

async function fetchOpenTrackingIssuesCached(
  client: GitHubClient,
  cache: GitHubReadCache | undefined,
  cacheScope: string,
  trackingRepo: string,
  nowMs: number,
  forceRefresh: boolean
): Promise<CacheReadResult<RawGitHubOpenIssue[]>> {
  const key = trackingIssuesCacheKey(cacheScope, trackingRepo);
  return loadWithCache(
    cache,
    key,
    { freshTtlMs: TRACKING_ISSUES_FRESH_TTL_MS, staleTtlMs: TRACKING_ISSUES_STALE_TTL_MS, nowMs, forceRefresh },
    () => client.listOpenTrackingRepoIssues(trackingRepo)
  );
}

export async function loadConfiguredProject(
  projectFile: string,
  dependencies: GitHubServiceDependencies,
  requireProjectConfig: boolean
): Promise<
  | {
      ok: true;
      project: WbsProject;
      revision: string;
      client: GitHubClient;
      githubConfig?: ProjectGitHubConfig;
      cache?: GitHubReadCache;
      cacheScope: string;
      forceRefresh: boolean;
    }
  | { ok: false; error: GitHubErrorBody }
> {
  const loaded = await (dependencies.loadProject ?? loadProject)(projectFile);
  if (!loaded.ok) {
    return {
      ok: false,
      error: { code: 'project-not-found', message: loaded.error.message, details: loaded.error.details }
    };
  }
  const tokenConfig = getConfig(dependencies);
  if (!tokenConfig) {
    return {
      ok: false,
      error: {
        code: 'github-not-configured',
        message: 'Set ENZYME_GITHUB_TOKEN on the server before using GitHub integration.'
      }
    };
  }
  if (requireProjectConfig && !loaded.snapshot.project.github) {
    return {
      ok: false,
      error: {
        code: 'github-project-not-configured',
        message: 'Configure GitHub Project settings for this project first.'
      }
    };
  }
  return {
    ok: true,
    project: loaded.snapshot.project,
    revision: loaded.snapshot.revision,
    client: new GitHubClient(tokenConfig, dependencies.fetcher),
    githubConfig: loaded.snapshot.project.github,
    cache: resolveCache(dependencies),
    cacheScope: buildCacheScope(tokenConfig),
    forceRefresh: dependencies.forceRefresh === true
  };
}

export function githubStatus(dependencies: GitHubServiceDependencies = {}): GitHubStatusResponse {
  const config = getConfig(dependencies);
  return {
    ok: true,
    configured: Boolean(config),
    ...(config ? { apiUrl: config.apiUrl } : {})
  };
}

export async function listOrgGitHubProjects(
  org: string,
  dependencies: GitHubServiceDependencies = {}
): Promise<GitHubOrgProjectsResponse> {
  const cleanOrg = org.trim();
  if (!cleanOrg) return { ok: false, error: { code: 'invalid-request', message: 'GitHub organization is required.' } };
  const tokenConfig = getConfig(dependencies);
  if (!tokenConfig) {
    return {
      ok: false,
      error: {
        code: 'github-not-configured',
        message: 'Set ENZYME_GITHUB_TOKEN on the server before querying GitHub.'
      }
    };
  }
  try {
    const client = new GitHubClient(tokenConfig, dependencies.fetcher);
    const cache = resolveCache(dependencies);
    const cacheScope = buildCacheScope(tokenConfig);
    const nowMs = (dependencies.now?.() ?? new Date()).getTime();
    const { value: result } = await loadWithCache(
      cache,
      `${cacheScope}:org-projects:${cleanOrg.toLowerCase()}`,
      {
        freshTtlMs: ORG_PROJECTS_FRESH_TTL_MS,
        staleTtlMs: ORG_PROJECTS_STALE_TTL_MS,
        nowMs,
        forceRefresh: Boolean(dependencies.forceRefresh)
      },
      () => client.listOrgProjects(cleanOrg)
    );
    return { ok: true, org: cleanOrg, projects: result.projects, repos: result.repos };
  } catch (error) {
    return { ok: false, error: toGitHubError(error, 'Could not load GitHub organization projects.') };
  }
}

export async function getGitHubProjectSchema(
  projectId: string,
  dependencies: GitHubServiceDependencies = {}
): Promise<GitHubProjectSchemaResponse> {
  const cleanId = projectId.trim();
  if (!cleanId) return { ok: false, error: { code: 'invalid-request', message: 'GitHub projectId is required.' } };
  const tokenConfig = getConfig(dependencies);
  if (!tokenConfig) {
    return {
      ok: false,
      error: {
        code: 'github-not-configured',
        message: 'Set ENZYME_GITHUB_TOKEN on the server before querying GitHub.'
      }
    };
  }
  try {
    const client = new GitHubClient(tokenConfig, dependencies.fetcher);
    const cache = resolveCache(dependencies);
    const cacheScope = buildCacheScope(tokenConfig);
    const nowMs = (dependencies.now?.() ?? new Date()).getTime();
    const schema = await fetchProjectSchemaCached(
      client,
      cache,
      cacheScope,
      cleanId,
      nowMs,
      Boolean(dependencies.forceRefresh)
    );
    return {
      ok: true,
      projectId: cleanId,
      ...(schema.statusField ? { statusField: schema.statusField } : {}),
      fields: schema.fields
    };
  } catch (error) {
    return { ok: false, error: toGitHubError(error, 'Could not load GitHub Project schema.') };
  }
}

export async function refreshGitHub(
  projectFile: string,
  itemIds: string[],
  dependencies: GitHubServiceDependencies = {}
): Promise<GitHubRefreshResponse> {
  const prepared = await loadConfiguredProject(projectFile, dependencies, false);
  if (!prepared.ok) return prepared;

  const { project, revision, client, githubConfig, cache, cacheScope } = prepared;
  const nowMs = (dependencies.now?.() ?? new Date()).getTime();
  const byId = new Map(allItems(project).map((item) => [item.id, item]));
  const targetProjectId = githubConfig?.projectId ?? '';
  const fixVersionFieldId = githubConfig?.fixVersionFieldId ?? '';

  const requestedIssueKeys = new Set<string>();
  for (const itemId of itemIds) {
    const item = byId.get(itemId);
    for (const ref of item?.githubIssues ?? []) {
      requestedIssueKeys.add(formatGitHubIssueRef({ repo: ref.repo.toLowerCase(), number: ref.number }));
    }
  }

  let doneStatusNames = githubConfig?.doneStatusNames ?? [];
  const projectItemsByKey = new Map<string, RawGitHubProjectItem>();
  if (githubConfig && requestedIssueKeys.size > 0) {
    try {
      const [schema, metadataResult] = await Promise.all([
        fetchProjectSchemaCached(client, cache, cacheScope, githubConfig.projectId, nowMs, false),
        fetchProjectItemsMetadataCached(client, cache, cacheScope, githubConfig, nowMs, true)
      ]);
      const matching = metadataResult.value.filter((entry) => requestedIssueKeys.has(formatGitHubIssueRef(entry.ref)));
      const hydrated = await hydrateMatchingItemsCached(
        client,
        cache,
        cacheScope,
        githubConfig.projectId,
        matching,
        metadataResult.fetchedAtMs,
        nowMs,
        true
      );
      const roles = resolveStatusRoles(githubConfig, schema.statusField?.options ?? []);
      doneStatusNames = roles.doneStatusNames;
      hydrated.items.forEach((entry) => projectItemsByKey.set(formatGitHubIssueRef(entry.ref), entry));
    } catch {
      // Fall back to individual issue queries below so partial results still succeed.
    }
  }

  const refsToFetch = new Map<string, GitHubIssueReference>();
  for (const itemId of itemIds) {
    const item = byId.get(itemId);
    for (const ref of item?.githubIssues ?? []) {
      const key = formatGitHubIssueRef({ repo: ref.repo.toLowerCase(), number: ref.number });
      if (!projectItemsByKey.has(key)) refsToFetch.set(key, { repo: ref.repo.toLowerCase(), number: ref.number });
    }
  }

  const fetchedByKey = new Map<
    string,
    { ok: true; raw: RawGitHubProjectItem } | { ok: false; error: GitHubErrorBody }
  >();
  for (const [key, raw] of projectItemsByKey.entries()) {
    fetchedByKey.set(key, { ok: true, raw });
  }

  await mapConcurrent([...refsToFetch.entries()], 4, async ([key, ref]) => {
    try {
      const raw = await client.getIssueByRef(ref, targetProjectId, fixVersionFieldId);
      fetchedByKey.set(key, { ok: true, raw });
      if (githubConfig) {
        patchCachedProjectItem(cache, cacheScope, githubConfig, raw, nowMs);
      }
    } catch (error) {
      fetchedByKey.set(key, { ok: false, error: toGitHubError(error, `Could not load GitHub issue ${key}.`) });
    }
  });

  const results: Record<string, GitHubReferenceResult[]> = {};
  for (const itemId of itemIds) {
    const item = byId.get(itemId);
    if (!item?.githubIssues?.length) {
      results[itemId] = [];
      continue;
    }
    results[itemId] = item.githubIssues.map((ref) => {
      const normalized = { repo: ref.repo.toLowerCase(), number: ref.number };
      const key = formatGitHubIssueRef(normalized);
      const entry = fetchedByKey.get(key);
      if (!entry) {
        return {
          ref: normalized,
          ok: false,
          error: { code: 'github-not-found', message: `GitHub issue ${key} could not be resolved.` }
        };
      }
      if (!entry.ok) return { ref: normalized, ok: false, error: entry.error };
      return { ref: normalized, ok: true, issue: toOverlay(entry.raw, githubConfig, doneStatusNames, nowMs) };
    });
  }

  return { ok: true, projectId: project.projectId, revision, results };
}

export async function createAndLinkGitHubIssue(
  projectFile: string,
  request: CreateAndLinkIssueRequest,
  dependencies: GitHubServiceDependencies = {}
): Promise<GitHubCreateAndLinkResponse> {
  const prepared = await loadConfiguredProject(projectFile, dependencies, true);
  if (!prepared.ok) return prepared;
  const { project, revision, client, githubConfig } = prepared;
  if (!githubConfig) {
    return { ok: false, error: { code: 'github-project-not-configured', message: 'GitHub config missing.' } };
  }

  if (revision !== request.expectedRevision) {
    return {
      ok: false,
      error: {
        code: 'revision-conflict',
        message: 'The project has changed since you loaded it. Reload before creating and linking an issue.'
      }
    };
  }
  const target = findItem(project, request.itemId);
  if (!target) return { ok: false, error: { code: 'item-not-found', message: 'Work item no longer exists.' } };

  const repo = normalizeGitHubRepo(request.repo ?? githubConfig.trackingRepo);
  if (!repo) return { ok: false, error: { code: 'invalid-request', message: 'Target GitHub repository is invalid.' } };

  const title = request.title.trim();
  if (!title) return { ok: false, error: { code: 'invalid-request', message: 'Issue title is required.' } };

  const assignees = (request.assignees ?? [])
    .map((handle) => normalizeGitHubHandle(handle))
    .filter((handle): handle is string => Boolean(handle));

  try {
    const nowMs = (dependencies.now?.() ?? new Date()).getTime();
    const schema = await fetchProjectSchemaCached(
      client,
      prepared.cache,
      prepared.cacheScope,
      githubConfig.projectId,
      nowMs,
      false
    );
    if (
      spineBoard(githubConfig) &&
      request.statusOptionId &&
      plain(schema.statusField?.options.find((o) => o.id === request.statusOptionId)?.name) === 'Your turn'
    )
      return { ok: false, error: { code: 'operation-rejected', message: 'Your turn is reserved for bot waits.' } };
    const created = await client.createIssue(repo, {
      title,
      ...(request.body?.trim() ? { body: request.body.trim() } : {}),
      ...(assignees.length ? { assignees } : {})
    });
    const projectItemId = await client.addIssueToProject(githubConfig.projectId, created.nodeId);

    // Set active Fix Version on the new Project v2 item.
    let fixVersionValue: string | null = githubConfig.activeFixVersion;
    if (githubConfig.fixVersionFieldType === 'single-select') {
      const fixField = schema.fields.find((field) => field.id === githubConfig.fixVersionFieldId);
      const option = fixField?.options?.find(
        (opt) =>
          opt.name.toLowerCase() === githubConfig.activeFixVersion.toLowerCase() ||
          opt.id === githubConfig.activeFixVersion
      );
      fixVersionValue = option?.id ?? null;
    }
    if (fixVersionValue) {
      await client.updateProjectFieldValue(
        githubConfig.projectId,
        projectItemId,
        githubConfig.fixVersionFieldId,
        githubConfig.fixVersionFieldType,
        fixVersionValue
      );
    }

    if (request.statusOptionId && schema.statusField) {
      await client.updateProjectFieldValue(
        githubConfig.projectId,
        projectItemId,
        schema.statusField.id,
        'single-select',
        request.statusOptionId
      );
    }

    const commandResult = await (dependencies.executeCommand ?? executeCommand)(projectFile, request.expectedRevision, {
      type: 'add-github-issue-link',
      targetId: request.itemId,
      issue: formatGitHubIssueRef(created.ref)
    });
    if (!commandResult.ok) {
      return {
        ok: false,
        error: {
          code: commandResult.error.code,
          message: `Created ${formatGitHubIssueRef(created.ref)} in GitHub, but linking to the WBS failed: ${commandResult.error.message}`
        }
      };
    }

    const raw = await client.getIssueByRef(created.ref, githubConfig.projectId, githubConfig.fixVersionFieldId);
    patchCachedProjectItem(prepared.cache, prepared.cacheScope, githubConfig, raw, nowMs, {
      invalidateTrackingIssues: true
    });
    const roles = resolveStatusRoles(githubConfig, schema.statusField?.options ?? []);
    const overlay = toOverlay(raw, githubConfig, roles.doneStatusNames, nowMs);

    return {
      ok: true,
      project: commandResult.project,
      revision: commandResult.revision,
      affectedItemId: commandResult.affectedItemId ?? request.itemId,
      issue: overlay
    };
  } catch (error) {
    return { ok: false, error: toGitHubError(error, 'Could not create and link GitHub issue.') };
  }
}

export async function reconcileGitHub(
  projectFile: string,
  dependencies: GitHubServiceDependencies = {}
): Promise<GitHubReconcileResponse> {
  const prepared = await loadConfiguredProject(projectFile, dependencies, true);
  if (!prepared.ok) return prepared;
  const { project, revision, client, githubConfig } = prepared;
  if (!githubConfig) {
    return { ok: false, error: { code: 'github-project-not-configured', message: 'GitHub config missing.' } };
  }

  try {
    const nowMs = (dependencies.now?.() ?? new Date()).getTime();
    const linkIndex = buildWbsLinkIndex(project);
    const activeFixLower = githubConfig.activeFixVersion.toLowerCase();
    const [schema, metadataResult, openTrackingResult] = await Promise.all([
      fetchProjectSchemaCached(
        client,
        prepared.cache,
        prepared.cacheScope,
        githubConfig.projectId,
        nowMs,
        prepared.forceRefresh
      ),
      fetchProjectItemsMetadataCached(
        client,
        prepared.cache,
        prepared.cacheScope,
        githubConfig,
        nowMs,
        prepared.forceRefresh
      ),
      fetchOpenTrackingIssuesCached(
        client,
        prepared.cache,
        prepared.cacheScope,
        githubConfig.trackingRepo,
        nowMs,
        prepared.forceRefresh
      )
    ]);
    const openTrackingIssues = openTrackingResult.value;
    const toHydrate = metadataResult.value.filter(
      (entry) =>
        (entry.fixVersion ?? '').toLowerCase() === activeFixLower ||
        linkIndex.itemIdsByIssueKey.has(formatGitHubIssueRef(entry.ref))
    );
    const hydratedResult = await hydrateMatchingItemsCached(
      client,
      prepared.cache,
      prepared.cacheScope,
      githubConfig.projectId,
      toHydrate,
      metadataResult.fetchedAtMs,
      nowMs,
      prepared.forceRefresh
    );
    const hydratedByKey = new Map(hydratedResult.items.map((item) => [formatGitHubIssueRef(item.ref), item]));
    const projectItems = metadataResult.value.map((meta) => hydratedByKey.get(formatGitHubIssueRef(meta.ref)) ?? meta);
    const roles = resolveStatusRoles(githubConfig, schema.statusField?.options ?? []);
    const fixField = schema.fields.find((field) => field.id === githubConfig.fixVersionFieldId);
    const fixVersionOptions = fixField?.options ?? [];

    const projectItemsByKey = new Map<string, RawGitHubProjectItem>();
    for (const item of projectItems) {
      projectItemsByKey.set(formatGitHubIssueRef(item.ref), item);
    }

    // Fetch linked issues not currently in the Project v2 so they appear accurately in Scope Drift.
    const missingLinkedRefs = linkIndex.refs.filter((ref) => !projectItemsByKey.has(formatGitHubIssueRef(ref)));
    const extraLinkedByKey = new Map<string, RawGitHubProjectItem>();
    await mapConcurrent(missingLinkedRefs, 4, async (ref) => {
      try {
        const key = formatGitHubIssueRef(ref);
        const { value: raw } = await loadWithCache(
          prepared.cache,
          issueEntityKey(prepared.cacheScope, githubConfig.projectId, key),
          {
            freshTtlMs: ISSUE_ENTITY_FRESH_TTL_MS,
            staleTtlMs: ISSUE_ENTITY_STALE_TTL_MS,
            nowMs,
            forceRefresh: prepared.forceRefresh
          },
          () => client.getIssueByRef(ref, githubConfig.projectId, githubConfig.fixVersionFieldId)
        );
        extraLinkedByKey.set(key, raw);
      } catch {
        // Leave out if unreachable; refresh reports per-item error.
      }
    });

    const tracked: GitHubReconcileEntry[] = [];
    const unscheduled: GitHubReconcileEntry[] = [];
    const drift: GitHubReconcileEntry[] = [];
    const unclassified: GitHubReconcileEntry[] = [];

    const seenKeys = new Set<string>();

    for (const raw of projectItems) {
      const key = formatGitHubIssueRef(raw.ref);
      seenKeys.add(key);
      const linkedWbsItemIds = linkIndex.itemIdsByIssueKey.get(key) ?? [];
      const overlay = toOverlay(raw, githubConfig, roles.doneStatusNames, nowMs);
      const entry: GitHubReconcileEntry = { issue: overlay, linkedWbsItemIds, inProject: true };
      const matchesActive = (raw.fixVersion ?? '').toLowerCase() === activeFixLower;

      if (linkedWbsItemIds.length > 0) {
        if (matchesActive) tracked.push(entry);
        else drift.push(entry);
      } else if (matchesActive) {
        unscheduled.push(entry);
      } else if (!raw.fixVersion) {
        unclassified.push(entry);
      }
    }

    for (const [key, raw] of extraLinkedByKey.entries()) {
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const linkedWbsItemIds = linkIndex.itemIdsByIssueKey.get(key) ?? [];
      const overlay = toOverlay(raw, githubConfig, roles.doneStatusNames, nowMs);
      drift.push({ issue: overlay, linkedWbsItemIds, inProject: Boolean(raw.projectItemId) });
    }

    for (const openIssue of openTrackingIssues) {
      const key = formatGitHubIssueRef(openIssue.ref);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const linkedWbsItemIds = linkIndex.itemIdsByIssueKey.get(key) ?? [];
      const overlay = openIssueToOverlay(openIssue, nowMs);
      if (linkedWbsItemIds.length > 0) {
        drift.push({ issue: overlay, linkedWbsItemIds, inProject: false });
      } else {
        unclassified.push({ issue: overlay, linkedWbsItemIds: [], inProject: false });
      }
    }

    return {
      ok: true,
      projectId: project.projectId,
      revision,
      activeFixVersion: githubConfig.activeFixVersion,
      fixVersionFieldType: githubConfig.fixVersionFieldType,
      fixVersionOptions,
      buckets: { tracked, unscheduled, drift, unclassified }
    };
  } catch (error) {
    return { ok: false, error: toGitHubError(error, 'Could not reconcile project with GitHub.') };
  }
}

export async function updateGitHubItemFixVersion(
  projectFile: string,
  request: UpdateFixVersionRequest,
  dependencies: GitHubServiceDependencies = {}
): Promise<GitHubMutationItemResponse> {
  const prepared = await loadConfiguredProject(projectFile, dependencies, true);
  if (!prepared.ok) return prepared;
  const { client, githubConfig } = prepared;
  if (!githubConfig) {
    return { ok: false, error: { code: 'github-project-not-configured', message: 'GitHub config missing.' } };
  }
  const repo = normalizeGitHubRepo(request.repo);
  if (!repo || !Number.isInteger(request.number) || request.number < 1) {
    return { ok: false, error: { code: 'invalid-request', message: 'Invalid GitHub issue reference.' } };
  }

  try {
    const nowMs = (dependencies.now?.() ?? new Date()).getTime();
    const schema = await fetchProjectSchemaCached(
      client,
      prepared.cache,
      prepared.cacheScope,
      githubConfig.projectId,
      nowMs,
      false
    );
    const issueKey = formatGitHubIssueRef({ repo, number: request.number });
    const cachedRaw = prepared.cache?.getEntry<RawGitHubProjectItem>(
      issueEntityKey(prepared.cacheScope, githubConfig.projectId, issueKey),
      nowMs
    )?.value;
    const raw =
      cachedRaw ??
      (await client.getIssueByRef(
        { repo, number: request.number },
        githubConfig.projectId,
        githubConfig.fixVersionFieldId
      ));
    const projectItemId =
      raw.projectItemId ?? (await client.addIssueToProject(githubConfig.projectId, raw.issueNodeId));

    let fieldValue: string | null = request.fixVersion?.trim() ? request.fixVersion.trim() : null;
    if (fieldValue !== null && githubConfig.fixVersionFieldType === 'single-select') {
      const fixField = schema.fields.find((field) => field.id === githubConfig.fixVersionFieldId);
      const option = fixField?.options?.find(
        (opt) => opt.name.toLowerCase() === fieldValue?.toLowerCase() || opt.id === fieldValue
      );
      if (!option) {
        return {
          ok: false,
          error: {
            code: 'invalid-request',
            message: `Fix Version “${fieldValue}” is not a configured option in the GitHub Project.`
          }
        };
      }
      fieldValue = option.id;
    }

    await client.updateProjectFieldValue(
      githubConfig.projectId,
      projectItemId,
      githubConfig.fixVersionFieldId,
      githubConfig.fixVersionFieldType,
      fieldValue
    );

    const updated = await client.getIssueByRef(
      { repo, number: request.number },
      githubConfig.projectId,
      githubConfig.fixVersionFieldId
    );
    patchCachedProjectItem(prepared.cache, prepared.cacheScope, githubConfig, updated, nowMs, {
      invalidateTrackingIssues: true
    });
    const roles = resolveStatusRoles(githubConfig, schema.statusField?.options ?? []);
    return { ok: true, issue: toOverlay(updated, githubConfig, roles.doneStatusNames, nowMs) };
  } catch (error) {
    return { ok: false, error: toGitHubError(error, 'Could not update Fix Version in GitHub.') };
  }
}

export async function getExecutionSnapshot(
  projectFile: string,
  dependencies: GitHubServiceDependencies = {}
): Promise<GitHubExecutionResponse> {
  const prepared = await loadConfiguredProject(projectFile, dependencies, true);
  if (!prepared.ok) return prepared;
  const { project, revision, client, githubConfig, cache, cacheScope, forceRefresh } = prepared;
  if (!githubConfig) {
    return { ok: false, error: { code: 'github-project-not-configured', message: 'GitHub config missing.' } };
  }

  try {
    const now = dependencies.now?.() ?? new Date();
    const nowMs = now.getTime();
    const today = now.toISOString().slice(0, 10);
    const [schema, executionItems] = await Promise.all([
      fetchProjectSchemaCached(client, cache, cacheScope, githubConfig.projectId, nowMs, forceRefresh),
      fetchInScopeProjectItemsCached(
        client,
        cache,
        cacheScope,
        githubConfig,
        nowMs,
        forceRefresh,
        dependencies.fixVersions
      )
    ]);
    const statusOptions = schema.statusField?.options ?? [];
    const fixField = schema.fields.find((field) => field.id === githubConfig.fixVersionFieldId);
    const fixVersionOptions = fixField?.options ?? [];
    const availableFixVersions = collectAvailableFixVersions(
      fixVersionOptions,
      executionItems.metadata,
      githubConfig.activeFixVersion
    );
    const roles = resolveStatusRoles(githubConfig, statusOptions);
    const linkIndex = buildWbsLinkIndex(project);

    const items: GitHubExecutionItem[] = executionItems.items.map((raw) => {
      const overlay = toOverlay(raw, githubConfig, roles.doneStatusNames, nowMs);
      return {
        issue: overlay,
        linkedWbsItems: linkIndex.byIssueKey.get(overlay.key) ?? []
      };
    });

    const schedule = calculateSchedule(project);
    const activeNativeTasks = deriveActiveNativeTasks(project, schedule, today);

    return {
      ok: true,
      projectId: project.projectId,
      revision,
      org: githubConfig.org,
      activeFixVersion: githubConfig.activeFixVersion,
      fixVersionFieldType: githubConfig.fixVersionFieldType,
      fixVersionOptions,
      availableFixVersions,
      selectedFixVersions: executionItems.selectedFixVersions,
      ...(schema.statusField ? { statusFieldId: schema.statusField.id } : {}),
      statusOptions,
      activeStatusNames: roles.activeStatusNames,
      doneStatusNames: roles.doneStatusNames,
      defaultDwellThresholdHours: githubConfig.defaultDwellThresholdHours ?? DEFAULT_DWELL_THRESHOLD_HOURS,
      items,
      activeNativeTasks,
      fetchedAt: new Date(executionItems.fetchedAtMs).toISOString()
    };
  } catch (error) {
    return { ok: false, error: toGitHubError(error, 'Could not load Execution workspace from GitHub.') };
  }
}

export async function updateGitHubItemStatus(
  projectFile: string,
  request: UpdateItemStatusRequest,
  dependencies: GitHubServiceDependencies = {}
): Promise<GitHubMutationItemResponse> {
  const prepared = await loadConfiguredProject(projectFile, dependencies, true);
  if (!prepared.ok) return prepared;
  const { client, githubConfig } = prepared;
  if (!githubConfig) {
    return { ok: false, error: { code: 'github-project-not-configured', message: 'GitHub config missing.' } };
  }
  const repo = normalizeGitHubRepo(request.repo);
  if (!repo || !Number.isInteger(request.number) || request.number < 1 || !request.statusOptionId.trim()) {
    return { ok: false, error: { code: 'invalid-request', message: 'Invalid issue or status option.' } };
  }

  try {
    const nowMs = (dependencies.now?.() ?? new Date()).getTime();
    const schema = await fetchProjectSchemaCached(
      client,
      prepared.cache,
      prepared.cacheScope,
      githubConfig.projectId,
      nowMs,
      false
    );
    if (!schema.statusField) {
      return {
        ok: false,
        error: { code: 'github-mutation-failed', message: 'Configured GitHub Project does not have a Status field.' }
      };
    }
    const validOption = schema.statusField.options.find((opt) => opt.id === request.statusOptionId);
    if (!validOption) {
      return { ok: false, error: { code: 'invalid-request', message: 'Requested Status option does not exist.' } };
    }
    let projectItemId = request.projectItemId;
    // The original queue remains accessible. Do not let its general-purpose stage picker bypass bot ownership.
    if (spineBoard(githubConfig)) {
      if (plain(validOption.name) === 'Your turn')
        return { ok: false, error: { code: 'operation-rejected', message: 'Your turn is reserved for bot waits.' } };
      const items = await client.listProjectItemsMetadata(githubConfig.projectId, githubConfig.fixVersionFieldId, true);
      const current = items.find((i) => i.ref.repo === repo && i.ref.number === request.number);
      if (!current?.backlog || !current.projectItemId || bot(current.backlog))
        return {
          ok: false,
          error: {
            code: 'operation-rejected',
            message: 'Use the backlog controls to manage bot work and untracked issues.'
          }
        };
      projectItemId = current.projectItemId;
    }
    if (!projectItemId) {
      const issueKey = formatGitHubIssueRef({ repo, number: request.number });
      const cachedRaw = prepared.cache?.getEntry<RawGitHubProjectItem>(
        issueEntityKey(prepared.cacheScope, githubConfig.projectId, issueKey),
        nowMs
      )?.value;
      const raw =
        cachedRaw ??
        (await client.getIssueByRef(
          { repo, number: request.number },
          githubConfig.projectId,
          githubConfig.fixVersionFieldId
        ));
      projectItemId = raw.projectItemId ?? (await client.addIssueToProject(githubConfig.projectId, raw.issueNodeId));
    }

    await client.updateProjectFieldValue(
      githubConfig.projectId,
      projectItemId,
      schema.statusField.id,
      'single-select',
      validOption.id
    );

    const updated = await client.getIssueByRef(
      { repo, number: request.number },
      githubConfig.projectId,
      githubConfig.fixVersionFieldId
    );
    patchCachedProjectItem(prepared.cache, prepared.cacheScope, githubConfig, updated, nowMs);
    const roles = resolveStatusRoles(githubConfig, schema.statusField.options);
    return { ok: true, issue: toOverlay(updated, githubConfig, roles.doneStatusNames, nowMs) };
  } catch (error) {
    return { ok: false, error: toGitHubError(error, 'Could not update GitHub issue stage.') };
  }
}

export async function updateGitHubItemAssignees(
  projectFile: string,
  request: UpdateItemAssigneesRequest,
  dependencies: GitHubServiceDependencies = {}
): Promise<GitHubMutationItemResponse> {
  const prepared = await loadConfiguredProject(projectFile, dependencies, true);
  if (!prepared.ok) return prepared;
  const { client, githubConfig } = prepared;
  if (!githubConfig) {
    return { ok: false, error: { code: 'github-project-not-configured', message: 'GitHub config missing.' } };
  }
  const repo = normalizeGitHubRepo(request.repo);
  if (!repo || !Number.isInteger(request.number) || request.number < 1) {
    return { ok: false, error: { code: 'invalid-request', message: 'Invalid GitHub issue reference.' } };
  }
  const handles: string[] = [];
  for (const rawHandle of request.assignees) {
    const normalized = normalizeGitHubHandle(rawHandle);
    if (!normalized)
      return { ok: false, error: { code: 'invalid-request', message: `Invalid GitHub handle “${rawHandle}”.` } };
    if (!handles.includes(normalized)) handles.push(normalized);
  }

  try {
    await client.updateIssueAssignees(repo, request.number, handles);
    const nowMs = (dependencies.now?.() ?? new Date()).getTime();
    const [schema, updated] = await Promise.all([
      fetchProjectSchemaCached(client, prepared.cache, prepared.cacheScope, githubConfig.projectId, nowMs, false),
      client.getIssueByRef({ repo, number: request.number }, githubConfig.projectId, githubConfig.fixVersionFieldId)
    ]);
    patchCachedProjectItem(prepared.cache, prepared.cacheScope, githubConfig, updated, nowMs);
    const roles = resolveStatusRoles(githubConfig, schema.statusField?.options ?? []);
    return { ok: true, issue: toOverlay(updated, githubConfig, roles.doneStatusNames, nowMs) };
  } catch (error) {
    return { ok: false, error: toGitHubError(error, 'Could not update GitHub issue assignees.') };
  }
}

export async function getGitHubIssueDetails(
  projectFile: string,
  owner: string,
  repoName: string,
  number: number,
  dependencies: GitHubServiceDependencies = {}
): Promise<GitHubIssueDetailsResponse> {
  const prepared = await loadConfiguredProject(projectFile, dependencies, false);
  if (!prepared.ok) return prepared;
  const { client, githubConfig } = prepared;
  const repo = normalizeGitHubRepo(`${owner}/${repoName}`);
  if (!repo || !Number.isInteger(number) || number < 1) {
    return { ok: false, error: { code: 'invalid-request', message: 'Invalid GitHub issue reference.' } };
  }

  try {
    const nowMs = (dependencies.now?.() ?? new Date()).getTime();
    const issueKey = formatGitHubIssueRef({ repo, number });
    const [rawResult, schema] = await Promise.all([
      githubConfig
        ? loadWithCache(
            prepared.cache,
            issueEntityKey(prepared.cacheScope, githubConfig.projectId, issueKey),
            {
              freshTtlMs: ISSUE_ENTITY_FRESH_TTL_MS,
              staleTtlMs: ISSUE_ENTITY_STALE_TTL_MS,
              nowMs,
              forceRefresh: prepared.forceRefresh
            },
            () => client.getIssueByRef({ repo, number }, githubConfig.projectId, githubConfig.fixVersionFieldId)
          )
        : Promise.resolve({
            value: await client.getIssueByRef({ repo, number }, '', ''),
            fetchedAtMs: nowMs,
            stale: false
          }),
      githubConfig
        ? fetchProjectSchemaCached(
            client,
            prepared.cache,
            prepared.cacheScope,
            githubConfig.projectId,
            nowMs,
            prepared.forceRefresh
          )
        : Promise.resolve(undefined)
    ]);
    const doneStatusNames =
      githubConfig && schema
        ? resolveStatusRoles(githubConfig, schema.statusField?.options ?? []).doneStatusNames
        : (githubConfig?.doneStatusNames ?? []);
    const enrichedDetails = await enrichItemsWithPrReadinessCached(
      client,
      prepared.cache,
      prepared.cacheScope,
      [rawResult.value],
      nowMs,
      prepared.forceRefresh
    );
    const raw = enrichedDetails.items[0] ?? rawResult.value;
    const overlay = toOverlay(raw, githubConfig, doneStatusNames, nowMs);
    return {
      ok: true,
      issue: overlay,
      transitions: raw.transitions,
      pullRequests: raw.pullRequests
    };
  } catch (error) {
    return { ok: false, error: toGitHubError(error, 'Could not load GitHub issue details.') };
  }
}

export async function getPeopleSummary(
  projectFile: string,
  sinceIso?: string,
  untilIso?: string,
  dependencies: GitHubServiceDependencies = {}
): Promise<GitHubPeopleSummaryResponse> {
  const prepared = await loadConfiguredProject(projectFile, dependencies, true);
  if (!prepared.ok) return prepared;
  const { project, revision, client, githubConfig } = prepared;
  if (!githubConfig) {
    return { ok: false, error: { code: 'github-project-not-configured', message: 'GitHub config missing.' } };
  }

  const now = dependencies.now?.() ?? new Date();
  const untilDate = untilIso ? new Date(untilIso) : now;
  const sinceDate = sinceIso ? new Date(sinceIso) : new Date(untilDate.getTime() - 24 * 3_600_000);
  if (
    Number.isNaN(sinceDate.getTime()) ||
    Number.isNaN(untilDate.getTime()) ||
    sinceDate.getTime() > untilDate.getTime()
  ) {
    return { ok: false, error: { code: 'invalid-request', message: 'Invalid activity time range.' } };
  }
  const since = sinceDate.toISOString();
  const until = untilDate.toISOString();
  const nowMs = now.getTime();
  const today = now.toISOString().slice(0, 10);

  try {
    const roster = [...(project.people ?? [])].sort((a, b) => a.name.localeCompare(b.name));
    const mappedHandles = roster
      .map((person) => person.githubHandle?.toLowerCase())
      .filter((handle): handle is string => Boolean(handle));
    const activeRepos = githubConfig.activeRepos?.length ? githubConfig.activeRepos : undefined;
    const scopePart = activeRepos
      ? `repos:${[...activeRepos].sort().join(',')}`
      : `org:${githubConfig.org.toLowerCase()}`;
    const handlesKey = [...mappedHandles].sort().join(',');
    const sinceBucket = bucketTimestampMs(sinceDate.getTime());
    const untilBucket = bucketTimestampMs(untilDate.getTime());

    const [schema, inScopeProjectItems, openOrgPrsResult, prActivitiesResult] = await Promise.all([
      fetchProjectSchemaCached(
        client,
        prepared.cache,
        prepared.cacheScope,
        githubConfig.projectId,
        nowMs,
        prepared.forceRefresh
      ),
      fetchInScopeProjectItemsCached(
        client,
        prepared.cache,
        prepared.cacheScope,
        githubConfig,
        nowMs,
        prepared.forceRefresh
      ),
      fetchOpenReviewPrsCached(
        client,
        prepared.cache,
        prepared.cacheScope,
        githubConfig,
        mappedHandles,
        nowMs,
        prepared.forceRefresh
      ),
      loadWithCache(
        prepared.cache,
        `${prepared.cacheScope}:pr-activity:${scopePart}:${handlesKey}:${sinceBucket}:${untilBucket}`,
        {
          freshTtlMs: PRS_ACTIVITY_FRESH_TTL_MS,
          staleTtlMs: PRS_ACTIVITY_STALE_TTL_MS,
          nowMs,
          forceRefresh: prepared.forceRefresh
        },
        () =>
          activeRepos
            ? client.listRepoPrActivity(activeRepos, mappedHandles, since, until)
            : client.listOrgPrActivity(githubConfig.org, mappedHandles, since, until)
      )
    ]);
    const openOrgPrs = openOrgPrsResult.value;
    const prActivities = prActivitiesResult.value;
    let oldestFetchedAtMs = Math.min(
      inScopeProjectItems.fetchedAtMs,
      openOrgPrsResult.fetchedAtMs,
      prActivitiesResult.fetchedAtMs
    );

    const pushEventsByHandle = new Map<string, GitHubActivityEvent[]>();
    if (activeRepos) {
      try {
        const repoCommitsResult = await loadWithCache(
          prepared.cache,
          `${prepared.cacheScope}:commit-activity:${scopePart}:${handlesKey}:${sinceBucket}:${untilBucket}`,
          {
            freshTtlMs: PRS_ACTIVITY_FRESH_TTL_MS,
            staleTtlMs: PRS_ACTIVITY_STALE_TTL_MS,
            nowMs,
            forceRefresh: prepared.forceRefresh
          },
          () => client.listRepoCommitActivity(activeRepos, mappedHandles, since, until)
        );
        oldestFetchedAtMs = Math.min(oldestFetchedAtMs, repoCommitsResult.fetchedAtMs);
        for (const push of repoCommitsResult.value) {
          const list = pushEventsByHandle.get(push.actor) ?? [];
          list.push({
            kind: 'commit-group',
            id: push.id,
            actor: push.actor,
            repo: push.repo,
            branch: push.branch,
            commitCount: push.commitCount,
            latestMessage: push.latestMessage,
            timestamp: push.timestamp,
            url: push.url
          });
          pushEventsByHandle.set(push.actor, list);
        }
      } catch {
        // Leave commit activity empty on transient REST failure so workload and PR data still render.
      }
    } else {
      await mapConcurrent(mappedHandles, 4, async (handle) => {
        try {
          const pushesResult = await loadWithCache(
            prepared.cache,
            `${prepared.cacheScope}:push-events:${githubConfig.org.toLowerCase()}:${handle}:${sinceBucket}:${untilBucket}`,
            {
              freshTtlMs: PRS_ACTIVITY_FRESH_TTL_MS,
              staleTtlMs: PRS_ACTIVITY_STALE_TTL_MS,
              nowMs,
              forceRefresh: prepared.forceRefresh
            },
            () => client.listUserOrgPushEvents(handle, githubConfig.org, since, until)
          );
          oldestFetchedAtMs = Math.min(oldestFetchedAtMs, pushesResult.fetchedAtMs);
          pushEventsByHandle.set(
            handle,
            pushesResult.value.map((push) => ({
              kind: 'commit-group',
              id: push.id,
              actor: push.actor,
              repo: push.repo,
              branch: push.branch,
              commitCount: push.commitCount,
              latestMessage: push.latestMessage,
              timestamp: push.timestamp,
              url: push.url
            }))
          );
        } catch {
          pushEventsByHandle.set(handle, []);
        }
      });
    }

    const roles = resolveStatusRoles(githubConfig, schema.statusField?.options ?? []);
    const activeSet = new Set(roles.activeStatusNames.map((name) => name.toLowerCase()));
    const doneSet = new Set(roles.doneStatusNames.map((name) => name.toLowerCase()));
    const linkIndex = buildWbsLinkIndex(project);
    const schedule = calculateSchedule(project);
    const activeNativeTasks = deriveActiveNativeTasks(project, schedule, today);

    const inScopeItems: { raw: RawGitHubProjectItem; executionItem: GitHubExecutionItem }[] =
      inScopeProjectItems.items.map((raw) => {
        const overlay = toOverlay(raw, githubConfig, roles.doneStatusNames, nowMs);
        return {
          raw,
          executionItem: {
            issue: overlay,
            linkedWbsItems: linkIndex.byIssueKey.get(overlay.key) ?? []
          }
        };
      });

    const sinceMs = sinceDate.getTime();
    const untilMs = untilDate.getTime();
    const statusChangeEvents: { event: GitHubActivityEvent; relatedHandles: Set<string> }[] = [];
    for (const { raw, executionItem } of inScopeItems) {
      for (const transition of raw.transitions) {
        const ms = Date.parse(transition.changedAt);
        if (!Number.isFinite(ms) || ms < sinceMs || ms > untilMs) continue;
        const related = new Set<string>(raw.assignees.map((h) => h.toLowerCase()));
        if (transition.actor) related.add(transition.actor.toLowerCase());
        statusChangeEvents.push({
          event: {
            kind: 'status-change',
            id: `status:${executionItem.issue.key}:${transition.changedAt}:${transition.toStatus}`,
            actor: transition.actor ?? raw.assignees[0] ?? 'unknown',
            issueKey: executionItem.issue.key,
            issueTitle: executionItem.issue.title,
            ...(transition.fromStatus ? { fromStatus: transition.fromStatus } : {}),
            toStatus: transition.toStatus,
            timestamp: transition.changedAt,
            url: executionItem.issue.url,
            linkedWbsItemIds: linkIndex.itemIdsByIssueKey.get(executionItem.issue.key) ?? []
          },
          relatedHandles: related
        });
      }
    }

    const teamEventsById = new Map<string, GitHubActivityEvent>();
    const peopleSummaries: GitHubPersonSummary[] = roster.map((person) => {
      const handle = person.githubHandle?.toLowerCase();
      const assignedItems = handle
        ? inScopeItems
            .filter(({ executionItem }) => executionItem.issue.assignees.includes(handle))
            .map(({ executionItem }) => executionItem)
        : [];
      const activeIssues = assignedItems.filter(
        ({ issue }) =>
          issue.state !== 'closed' &&
          issue.status !== undefined &&
          activeSet.has(issue.status.toLowerCase()) &&
          !doneSet.has(issue.status.toLowerCase())
      );
      const stalledCount = assignedItems.filter(({ issue }) => issue.stalled === true).length;
      const personNativeTasks = activeNativeTasks.filter((task) => task.assigneeIds.includes(person.id));
      const reviewQueue = handle ? openOrgPrs.filter((pr) => pr.requestedReviewers.includes(handle)) : [];

      const personEvents: GitHubActivityEvent[] = [];
      if (handle) {
        for (const push of pushEventsByHandle.get(handle) ?? []) {
          personEvents.push(push);
          teamEventsById.set(push.id, push);
        }
        for (const prEv of prActivities) {
          if (prEv.actor === handle) {
            const event: GitHubActivityEvent = {
              kind: 'pr-event',
              id: prEv.id,
              actor: prEv.actor,
              action: prEv.action,
              repo: prEv.repo,
              number: prEv.number,
              title: prEv.title,
              state: prEv.state,
              timestamp: prEv.timestamp,
              url: prEv.url
            };
            personEvents.push(event);
            teamEventsById.set(event.id, event);
          }
        }
        for (const sc of statusChangeEvents) {
          if (sc.relatedHandles.has(handle)) {
            personEvents.push(sc.event);
            teamEventsById.set(sc.event.id, sc.event);
          }
        }
      }
      personEvents.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

      return {
        personId: person.id,
        name: person.name,
        ...(handle ? { githubHandle: handle } : {}),
        activeIssues,
        activeNativeTasks: personNativeTasks,
        reviewQueue,
        stalledCount,
        activity: personEvents
      };
    });

    const unassigned = inScopeItems
      .filter(
        ({ executionItem }) =>
          executionItem.issue.assignees.length === 0 &&
          executionItem.issue.state !== 'closed' &&
          !(executionItem.issue.status && doneSet.has(executionItem.issue.status.toLowerCase()))
      )
      .map(({ executionItem }) => executionItem);

    const teamActivity = [...teamEventsById.values()].sort((a, b) => b.timestamp.localeCompare(a.timestamp));

    return {
      ok: true,
      projectId: project.projectId,
      revision,
      org: githubConfig.org,
      since,
      until,
      people: peopleSummaries,
      unassigned,
      teamActivity,
      fetchedAt: new Date(oldestFetchedAtMs).toISOString()
    };
  } catch (error) {
    return { ok: false, error: toGitHubError(error, 'Could not load People & Activity summary from GitHub.') };
  }
}
