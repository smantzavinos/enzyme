import { createHash } from 'node:crypto';
import { env } from '$env/dynamic/private';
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

const SCHEMA_CACHE_TTL_MS = 5 * 60_000;
const EXECUTION_ITEMS_CACHE_TTL_MS = 45_000;
const OPEN_PRS_CACHE_TTL_MS = 45_000;
const MAX_CACHE_ENTRIES = 200;

interface CacheEntry {
  expiresAt: number;
  value: unknown;
}

export interface GitHubReadCache {
  get<T>(key: string, nowMs: number): T | undefined;
  set<T>(key: string, value: T, ttlMs: number, nowMs: number): void;
  invalidatePrefix(prefix: string): void;
  clear(): void;
}

export function createGitHubReadCache(): GitHubReadCache {
  const entries = new Map<string, CacheEntry>();
  return {
    get<T>(key: string, nowMs: number): T | undefined {
      const hit = entries.get(key);
      if (!hit) return undefined;
      if (hit.expiresAt <= nowMs) {
        entries.delete(key);
        return undefined;
      }
      return hit.value as T;
    },
    set<T>(key: string, value: T, ttlMs: number, nowMs: number): void {
      if (entries.size >= MAX_CACHE_ENTRIES && !entries.has(key)) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey !== undefined) entries.delete(oldestKey);
      }
      entries.set(key, { expiresAt: nowMs + ttlMs, value });
    },
    invalidatePrefix(prefix: string): void {
      for (const key of entries.keys()) {
        if (key.startsWith(prefix)) entries.delete(key);
      }
    },
    clear(): void {
      entries.clear();
    }
  };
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

function toOverlay(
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
  if (!forceRefresh) {
    const cached = cache?.get<{
      statusField?: { id: string; name: string; options: GitHubSingleSelectOption[] };
      fields: GitHubProjectField[];
    }>(key, nowMs);
    if (cached) return cached;
  }
  const fresh = await client.getProjectSchema(projectId);
  cache?.set(key, fresh, SCHEMA_CACHE_TTL_MS, nowMs);
  return fresh;
}

async function fetchProjectItemsMetadataCached(
  client: GitHubClient,
  cache: GitHubReadCache | undefined,
  cacheScope: string,
  githubConfig: ProjectGitHubConfig,
  nowMs: number,
  forceRefresh: boolean
): Promise<RawGitHubProjectItem[]> {
  const key = `${cacheScope}:in-scope:${githubConfig.projectId}:metadata:${githubConfig.fixVersionFieldId}`;
  if (!forceRefresh) {
    const cached = cache?.get<RawGitHubProjectItem[]>(key, nowMs);
    if (cached) return cached;
  }
  const metadata = await client.listProjectItemsMetadata(githubConfig.projectId, githubConfig.fixVersionFieldId);
  cache?.set(key, metadata, EXECUTION_ITEMS_CACHE_TTL_MS, nowMs);
  return metadata;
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
): Promise<{ items: RawGitHubProjectItem[]; metadata: RawGitHubProjectItem[]; selectedFixVersions: string[] }> {
  const selectedFixVersions = normalizeFixVersionSelection(fixVersions, githubConfig.activeFixVersion);
  const selectionKey = selectedFixVersions
    .map((entry) => entry.toLowerCase())
    .sort()
    .join('|');
  const hydratedKey = `${cacheScope}:in-scope:${githubConfig.projectId}:hydrated:${githubConfig.fixVersionFieldId}:${selectionKey}`;

  const metadata = await fetchProjectItemsMetadataCached(client, cache, cacheScope, githubConfig, nowMs, forceRefresh);
  if (!forceRefresh) {
    const cached = cache?.get<RawGitHubProjectItem[]>(hydratedKey, nowMs);
    if (cached) return { items: cached, metadata, selectedFixVersions };
  }
  // 2-phase fetch: lightweight metadata across the board, then batch-hydrate only the requested Fix Version slice.
  const matching = filterMetadataByFixVersions(metadata, selectedFixVersions);
  const hydrated = await client.hydrateProjectItems(githubConfig.projectId, matching);
  cache?.set(hydratedKey, hydrated, EXECUTION_ITEMS_CACHE_TTL_MS, nowMs);
  return { items: hydrated, metadata, selectedFixVersions };
}

async function fetchOpenReviewPrsCached(
  client: GitHubClient,
  cache: GitHubReadCache | undefined,
  cacheScope: string,
  githubConfig: ProjectGitHubConfig,
  mappedHandles: readonly string[],
  nowMs: number,
  forceRefresh: boolean
): Promise<GitHubLinkedPullRequest[]> {
  const activeRepos = githubConfig.activeRepos?.length ? [...githubConfig.activeRepos].sort() : undefined;
  const scopePart = activeRepos
    ? `repos:${activeRepos.join(',')}`
    : `org:${githubConfig.org}:${[...mappedHandles].sort().join(',')}`;
  const key = `${cacheScope}:open-prs:${scopePart}`;
  if (!forceRefresh) {
    const cached = cache?.get<GitHubLinkedPullRequest[]>(key, nowMs);
    if (cached) return cached;
  }
  const fresh = activeRepos
    ? await client.listRepoOpenPullRequests(activeRepos)
    : await client.listOrgOpenPullRequests(githubConfig.org, mappedHandles);
  cache?.set(key, fresh, OPEN_PRS_CACHE_TTL_MS, nowMs);
  return fresh;
}

async function loadConfiguredProject(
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
    const result = await client.listOrgProjects(cleanOrg);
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
    const schema = await client.getProjectSchema(cleanId);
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
      const [schema, items] = await Promise.all([
        fetchProjectSchemaCached(client, cache, cacheScope, githubConfig.projectId, nowMs, true),
        client.listProjectItems(githubConfig.projectId, githubConfig.fixVersionFieldId, {
          filterForDetails: (entry) => requestedIssueKeys.has(formatGitHubIssueRef(entry.ref))
        })
      ]);
      const roles = resolveStatusRoles(githubConfig, schema.statusField?.options ?? []);
      doneStatusNames = roles.doneStatusNames;
      items.forEach((entry) => projectItemsByKey.set(formatGitHubIssueRef(entry.ref), entry));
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
    const schema = await client.getProjectSchema(githubConfig.projectId);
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

    const nowMs = (dependencies.now?.() ?? new Date()).getTime();
    prepared.cache?.invalidatePrefix(`${prepared.cacheScope}:in-scope:${githubConfig.projectId}:`);
    const raw = await client.getIssueByRef(created.ref, githubConfig.projectId, githubConfig.fixVersionFieldId);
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
    const [schema, projectItems, openTrackingIssues] = await Promise.all([
      fetchProjectSchemaCached(
        client,
        prepared.cache,
        prepared.cacheScope,
        githubConfig.projectId,
        nowMs,
        prepared.forceRefresh
      ),
      client.listProjectItems(githubConfig.projectId, githubConfig.fixVersionFieldId, {
        filterForDetails: (entry) =>
          (entry.fixVersion ?? '').toLowerCase() === activeFixLower ||
          linkIndex.itemIdsByIssueKey.has(formatGitHubIssueRef(entry.ref))
      }),
      client.listOpenTrackingRepoIssues(githubConfig.trackingRepo)
    ]);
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
        const raw = await client.getIssueByRef(ref, githubConfig.projectId, githubConfig.fixVersionFieldId);
        extraLinkedByKey.set(formatGitHubIssueRef(ref), raw);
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
    const schema = await client.getProjectSchema(githubConfig.projectId);
    const raw = await client.getIssueByRef(
      { repo, number: request.number },
      githubConfig.projectId,
      githubConfig.fixVersionFieldId
    );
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

    const nowMs = (dependencies.now?.() ?? new Date()).getTime();
    prepared.cache?.invalidatePrefix(`${prepared.cacheScope}:in-scope:${githubConfig.projectId}:`);
    const updated = await client.getIssueByRef(
      { repo, number: request.number },
      githubConfig.projectId,
      githubConfig.fixVersionFieldId
    );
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
      activeNativeTasks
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
    const schema = await client.getProjectSchema(githubConfig.projectId);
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
    const raw = await client.getIssueByRef(
      { repo, number: request.number },
      githubConfig.projectId,
      githubConfig.fixVersionFieldId
    );
    const projectItemId =
      request.projectItemId ??
      raw.projectItemId ??
      (await client.addIssueToProject(githubConfig.projectId, raw.issueNodeId));

    await client.updateProjectFieldValue(
      githubConfig.projectId,
      projectItemId,
      schema.statusField.id,
      'single-select',
      validOption.id
    );

    const nowMs = (dependencies.now?.() ?? new Date()).getTime();
    prepared.cache?.invalidatePrefix(`${prepared.cacheScope}:in-scope:${githubConfig.projectId}:`);
    const updated = await client.getIssueByRef(
      { repo, number: request.number },
      githubConfig.projectId,
      githubConfig.fixVersionFieldId
    );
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
    prepared.cache?.invalidatePrefix(`${prepared.cacheScope}:in-scope:${githubConfig.projectId}:`);
    const [schema, updated] = await Promise.all([
      fetchProjectSchemaCached(client, prepared.cache, prepared.cacheScope, githubConfig.projectId, nowMs, false),
      client.getIssueByRef({ repo, number: request.number }, githubConfig.projectId, githubConfig.fixVersionFieldId)
    ]);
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
    const raw = await client.getIssueByRef(
      { repo, number },
      githubConfig?.projectId ?? '',
      githubConfig?.fixVersionFieldId ?? ''
    );
    let doneStatusNames = githubConfig?.doneStatusNames ?? [];
    if (githubConfig) {
      const schema = await client.getProjectSchema(githubConfig.projectId);
      doneStatusNames = resolveStatusRoles(githubConfig, schema.statusField?.options ?? []).doneStatusNames;
    }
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

    const [schema, inScopeProjectItems, openOrgPrs, prActivities] = await Promise.all([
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
      activeRepos
        ? client.listRepoPrActivity(activeRepos, mappedHandles, since, until)
        : client.listOrgPrActivity(githubConfig.org, mappedHandles, since, until)
    ]);

    const pushEventsByHandle = new Map<string, GitHubActivityEvent[]>();
    if (activeRepos) {
      try {
        const repoCommits = await client.listRepoCommitActivity(activeRepos, mappedHandles, since, until);
        for (const push of repoCommits) {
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
          const pushes = await client.listUserOrgPushEvents(handle, githubConfig.org, since, until);
          pushEventsByHandle.set(
            handle,
            pushes.map((push) => ({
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
      teamActivity
    };
  } catch (error) {
    return { ok: false, error: toGitHubError(error, 'Could not load People & Activity summary from GitHub.') };
  }
}
