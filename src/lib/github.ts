import type { ScheduleResult } from './scheduling.ts';
import { allItems, visibleItems, type WbsProject } from './wbs.ts';

export const GITHUB_HANDLE_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
export const GITHUB_REPO_PATTERN = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
export const MAX_GITHUB_ISSUES_PER_ITEM = 20;
export const DEFAULT_DWELL_THRESHOLD_HOURS = 48;
export const GITHUB_FIX_VERSION_NONE = '__none__';
export const GITHUB_FIX_VERSION_ALL = '__all__';

export function normalizeFixVersionSelection(raw: readonly string[] | undefined, defaultFixVersion: string): string[] {
  if (!raw) return [defaultFixVersion];
  const cleaned = raw.map((entry) => entry.trim()).filter(Boolean);
  if (cleaned.length === 0) return [defaultFixVersion];
  if (cleaned.some((entry) => entry.toLowerCase() === GITHUB_FIX_VERSION_ALL)) {
    return [GITHUB_FIX_VERSION_ALL];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of cleaned) {
    const lower = entry.toLowerCase();
    const canonical = lower === GITHUB_FIX_VERSION_NONE ? GITHUB_FIX_VERSION_NONE : entry;
    if (!seen.has(lower)) {
      seen.add(lower);
      result.push(canonical);
    }
  }
  return result.length > 0 ? result : [defaultFixVersion];
}

export function filterMetadataByFixVersions<T extends { fixVersion?: string }>(
  metadata: readonly T[],
  selectedFixVersions: readonly string[]
): T[] {
  if (selectedFixVersions.includes(GITHUB_FIX_VERSION_ALL)) return [...metadata];
  const includeNone = selectedFixVersions.includes(GITHUB_FIX_VERSION_NONE);
  const wantedLower = new Set(
    selectedFixVersions.filter((entry) => entry !== GITHUB_FIX_VERSION_NONE).map((entry) => entry.toLowerCase())
  );
  return metadata.filter((item) => {
    const value = item.fixVersion?.trim();
    return value ? wantedLower.has(value.toLowerCase()) : includeNone;
  });
}

export function collectAvailableFixVersions(
  schemaOptions: readonly GitHubSingleSelectOption[],
  metadata: readonly { fixVersion?: string }[],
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
  for (const option of schemaOptions) push(option.name);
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

export interface GitHubIssueReference {
  repo: string;
  number: number;
}

export type GitHubFixVersionFieldType = 'single-select' | 'text';

export interface ProjectGitHubConfig {
  org: string;
  projectId: string;
  projectNumber: number;
  projectTitle?: string;
  trackingRepo: string;
  activeRepos?: string[];
  fixVersionFieldId: string;
  fixVersionFieldName?: string;
  fixVersionFieldType: GitHubFixVersionFieldType;
  activeFixVersion: string;
  activeStatusNames?: string[];
  doneStatusNames?: string[];
  defaultDwellThresholdHours?: number;
  stageDwellThresholdsHours?: Record<string, number>;
}

export interface GitHubErrorBody {
  code: string;
  message: string;
  details?: string[];
}

export type GitHubStatusResponse =
  | { ok: true; configured: boolean; apiUrl?: string }
  | { ok: false; error: GitHubErrorBody };

export interface GitHubProjectSummary {
  id: string;
  number: number;
  title: string;
  url: string;
}

export type GitHubOrgProjectsResponse =
  | { ok: true; org: string; projects: GitHubProjectSummary[]; repos: string[] }
  | { ok: false; error: GitHubErrorBody };

export interface GitHubSingleSelectOption {
  id: string;
  name: string;
  color?: string;
}

export interface GitHubProjectField {
  id: string;
  name: string;
  dataType: 'single-select' | 'text' | 'other';
  options?: GitHubSingleSelectOption[];
}

export type GitHubProjectSchemaResponse =
  | {
      ok: true;
      projectId: string;
      statusField?: { id: string; name: string; options: GitHubSingleSelectOption[] };
      fields: GitHubProjectField[];
    }
  | { ok: false; error: GitHubErrorBody };

export type GitHubPrState = 'draft' | 'open' | 'merged' | 'closed';
export type GitHubPrCheckState = 'passing' | 'failing' | 'pending' | 'none';
export type GitHubPrReviewState = 'approved' | 'changes-requested' | 'review-required' | 'none';
export type GitHubPrMergeableState = 'mergeable' | 'conflicting' | 'unknown';
export type GitHubPrMergeStatus =
  | 'clean'
  | 'blocked'
  | 'behind'
  | 'dirty'
  | 'unstable'
  | 'draft'
  | 'has-hooks'
  | 'unknown';
export type GitHubPrReviewerDecision = 'approved' | 'changes-requested' | 'commented' | 'dismissed';

export interface GitHubPrReviewEntry {
  author: string;
  state: GitHubPrReviewerDecision;
  submittedAt?: string;
}

export interface GitHubPrCheck {
  name: string;
  result: 'passing' | 'failing' | 'pending' | 'skipped' | 'neutral';
  detail: string;
}

export interface GitHubPrCheckSummary {
  total: number;
  passing: number;
  failing: number;
  pending: number;
  failingNames?: string[];
}

export interface GitHubLinkedPullRequest {
  nodeId?: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string;
  state: GitHubPrState;
  checkState: GitHubPrCheckState;
  reviewState: GitHubPrReviewState;
  requestedReviewers: string[];
  requestedTeams?: string[];
  reviews?: GitHubPrReviewEntry[];
  checkSummary?: GitHubPrCheckSummary;
  checks?: GitHubPrCheck[];
  checksIncomplete?: boolean;
  mergeable?: GitHubPrMergeableState;
  mergeStateStatus?: GitHubPrMergeStatus;
  unresolvedThreadCount?: number;
  autoMergeEnabled?: boolean;
  baseRefName?: string;
  additions?: number;
  deletions?: number;
  mergedAt?: string;
  updatedAt: string;
}

export interface GitHubStageTransition {
  fromStatus?: string;
  toStatus: string;
  changedAt: string;
  actor?: string;
  durationHours?: number;
}

export interface GitHubIssueOverlay {
  ref: GitHubIssueReference;
  key: string;
  url: string;
  title: string;
  state: 'open' | 'closed';
  assignees: string[];
  projectItemId?: string;
  status?: string;
  statusOptionId?: string;
  fixVersion?: string;
  dwellHours?: number;
  dwellEnteredAt?: string;
  dwellApproximate?: boolean;
  stalled?: boolean;
  pullRequests: GitHubLinkedPullRequest[];
}

export type GitHubReferenceResult =
  | { ref: GitHubIssueReference; ok: true; issue: GitHubIssueOverlay }
  | { ref: GitHubIssueReference; ok: false; error: GitHubErrorBody };

export type GitHubRefreshResponse =
  | {
      ok: true;
      projectId: string;
      revision: string;
      results: Record<string, GitHubReferenceResult[]>;
    }
  | { ok: false; error: GitHubErrorBody };

export type GitHubOverlayState =
  | { state: 'loading' }
  | { state: 'ready'; results: GitHubReferenceResult[] }
  | { state: 'error'; message: string };

export type GitHubCreateAndLinkResponse =
  | {
      ok: true;
      project: WbsProject;
      revision: string;
      affectedItemId: string;
      issue: GitHubIssueOverlay;
    }
  | { ok: false; error: GitHubErrorBody };

export interface GitHubReconcileEntry {
  issue: GitHubIssueOverlay;
  linkedWbsItemIds: string[];
  inProject: boolean;
}

export interface GitHubReconcileBuckets {
  tracked: GitHubReconcileEntry[];
  unscheduled: GitHubReconcileEntry[];
  drift: GitHubReconcileEntry[];
  unclassified: GitHubReconcileEntry[];
}

export type GitHubReconcileResponse =
  | {
      ok: true;
      projectId: string;
      revision: string;
      activeFixVersion: string;
      fixVersionFieldType: GitHubFixVersionFieldType;
      fixVersionOptions: GitHubSingleSelectOption[];
      buckets: GitHubReconcileBuckets;
    }
  | { ok: false; error: GitHubErrorBody };

export type GitHubMutationItemResponse =
  | { ok: true; issue: GitHubIssueOverlay }
  | { ok: false; error: GitHubErrorBody };

export interface ActiveNativeTask {
  itemId: string;
  number: string;
  title: string;
  parentId?: string;
  parentTitle?: string;
  assigneeIds: string[];
  labels: string[];
  percentComplete: number;
  startDate: string;
  finishDate: string;
  deadline?: string;
  missedDeadline: boolean;
}

export interface ExecutionLinkedWbsSummary {
  itemId: string;
  number: string;
  title: string;
  parentId?: string;
  parentTitle?: string;
  labels: string[];
  deadline?: string;
  missedDeadline: boolean;
}

export interface GitHubExecutionItem {
  issue: GitHubIssueOverlay;
  linkedWbsItems: ExecutionLinkedWbsSummary[];
}

export type GitHubExecutionResponse =
  | {
      ok: true;
      projectId: string;
      revision: string;
      org: string;
      activeFixVersion: string;
      fixVersionFieldType?: GitHubFixVersionFieldType;
      fixVersionOptions?: GitHubSingleSelectOption[];
      availableFixVersions?: string[];
      selectedFixVersions?: string[];
      statusFieldId?: string;
      statusOptions: GitHubSingleSelectOption[];
      activeStatusNames: string[];
      doneStatusNames: string[];
      defaultDwellThresholdHours: number;
      items: GitHubExecutionItem[];
      activeNativeTasks: ActiveNativeTask[];
      fetchedAt?: string;
    }
  | { ok: false; error: GitHubErrorBody };

export type GitHubIssueDetailsResponse =
  | {
      ok: true;
      issue: GitHubIssueOverlay;
      transitions: GitHubStageTransition[];
      pullRequests: GitHubLinkedPullRequest[];
    }
  | { ok: false; error: GitHubErrorBody };

export type GitHubActivityEvent =
  | {
      kind: 'commit-group';
      id: string;
      actor: string;
      repo: string;
      branch: string;
      commitCount: number;
      latestMessage: string;
      timestamp: string;
      url: string;
    }
  | {
      kind: 'pr-event';
      id: string;
      actor: string;
      action: 'opened' | 'merged' | 'closed' | 'reviewed';
      repo: string;
      number: number;
      title: string;
      state: GitHubPrState;
      timestamp: string;
      url: string;
    }
  | {
      kind: 'status-change';
      id: string;
      actor: string;
      issueKey: string;
      issueTitle: string;
      fromStatus?: string;
      toStatus: string;
      timestamp: string;
      url: string;
      linkedWbsItemIds: string[];
    };

export interface GitHubPersonSummary {
  personId?: string;
  name: string;
  githubHandle?: string;
  activeIssues: GitHubExecutionItem[];
  activeNativeTasks: ActiveNativeTask[];
  reviewQueue: GitHubLinkedPullRequest[];
  stalledCount: number;
  activity: GitHubActivityEvent[];
}

export type GitHubPeopleSummaryResponse =
  | {
      ok: true;
      projectId: string;
      revision: string;
      org: string;
      since: string;
      until: string;
      people: GitHubPersonSummary[];
      unassigned: GitHubExecutionItem[];
      teamActivity: GitHubActivityEvent[];
      fetchedAt?: string;
    }
  | { ok: false; error: GitHubErrorBody };

export function normalizeGitHubHandle(value: string): string | undefined {
  const trimmed = value.trim().replace(/^@/, '');
  if (!trimmed || trimmed.includes('--') || !GITHUB_HANDLE_PATTERN.test(trimmed)) return undefined;
  return trimmed.toLowerCase();
}

export function normalizeGitHubRepo(value: string): string | undefined {
  const trimmed = value.trim().replace(/^\/+|\/+$/g, '');
  if (!GITHUB_REPO_PATTERN.test(trimmed)) return undefined;
  return trimmed.toLowerCase();
}

export function formatGitHubIssueRef(ref: GitHubIssueReference): string {
  return `${ref.repo}#${ref.number}`;
}

/**
 * Accept `owner/repo#123`, a GitHub issue URL (`https://.../owner/repo/issues/123`),
 * or `#123` / `123` when `defaultRepo` is configured. Persists normalized lowercase `repo` + integer `number`.
 */
export function normalizeGitHubIssueRef(value: string, defaultRepo?: string): GitHubIssueReference | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      const match = /^\/([^/]+)\/([^/]+)\/issues\/(\d+)(?:\/|$)/i.exec(url.pathname);
      if (!match?.[1] || !match[2] || !match[3]) return undefined;
      const repo = normalizeGitHubRepo(`${match[1]}/${match[2]}`);
      const number = Number(match[3]);
      if (!repo || !Number.isSafeInteger(number) || number < 1) return undefined;
      return { repo, number };
    } catch {
      return undefined;
    }
  }

  const fullMatch = /^([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)#(\d+)$/.exec(trimmed);
  if (fullMatch?.[1] && fullMatch[2]) {
    const repo = normalizeGitHubRepo(fullMatch[1]);
    const number = Number(fullMatch[2]);
    if (!repo || !Number.isSafeInteger(number) || number < 1) return undefined;
    return { repo, number };
  }

  if (defaultRepo) {
    const shortMatch = /^#?(\d+)$/.exec(trimmed);
    const repo = normalizeGitHubRepo(defaultRepo);
    if (shortMatch?.[1] && repo) {
      const number = Number(shortMatch[1]);
      if (Number.isSafeInteger(number) && number >= 1) return { repo, number };
    }
  }

  return undefined;
}

export function summarizePullRequests(prs: readonly GitHubLinkedPullRequest[]): string {
  if (!prs.length) return 'No PRs';
  const merged = prs.filter((pr) => pr.state === 'merged').length;
  const parts = [`${merged}/${prs.length} PR${prs.length === 1 ? '' : 's'} merged`];
  const open = prs.filter((pr) => pr.state === 'open' || pr.state === 'draft');
  const awaitingReview = open.filter(
    (pr) => pr.reviewState === 'review-required' || pr.requestedReviewers.length > 0
  ).length;
  const failing = open.filter((pr) => pr.checkState === 'failing').length;
  if (awaitingReview > 0) parts.push(`${awaitingReview} awaiting review`);
  if (failing > 0) parts.push(`${failing} failing CI`);
  return parts.join(' · ');
}

export function formatDwellDuration(hours: number): string {
  if (!Number.isFinite(hours) || hours < 0) return '0h';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  if (hours < 48) return `${Math.round(hours)}h`;
  const days = Math.floor(hours / 24);
  const remHours = Math.round(hours % 24);
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

/**
 * Derive active native (non-GitHub) Enzyme leaf tasks per FR-4.5 / FR-6.1:
 * unlinked leaf items where percentComplete < 100 AND (percentComplete > 0 OR scheduledStart <= today).
 */
export function deriveActiveNativeTasks(
  project: WbsProject,
  schedule: ScheduleResult,
  today = new Date().toISOString().slice(0, 10)
): ActiveNativeTask[] {
  const allIds = new Set(allItems(project).map((item) => item.id));
  const numbered = visibleItems(project, allIds);
  const byId = new Map(numbered.map((entry) => [entry.item.id, entry]));
  const active: ActiveNativeTask[] = [];

  for (const row of numbered) {
    const item = row.item;
    if (item.children.length > 0) continue;
    if (item.githubIssues?.length) continue;
    const percentComplete = item.percentComplete ?? 0;
    if (percentComplete >= 100) continue;
    const scheduled = schedule.items[item.id];
    if (!scheduled) continue;
    if (percentComplete > 0 || scheduled.startDate <= today) {
      const parent = row.parentId ? byId.get(row.parentId) : undefined;
      active.push({
        itemId: item.id,
        number: row.number,
        title: item.title,
        ...(row.parentId ? { parentId: row.parentId } : {}),
        ...(parent ? { parentTitle: `${parent.number} ${parent.item.title}` } : {}),
        assigneeIds: [...(item.assigneeIds ?? [])],
        labels: [...(item.labels ?? [])],
        percentComplete,
        startDate: scheduled.startDate,
        finishDate: scheduled.finishDate,
        ...(item.deadline ? { deadline: item.deadline } : {}),
        missedDeadline: item.deadline !== undefined && scheduled.finishDate > item.deadline
      });
    }
  }
  return active;
}

export function inferDefaultStatusRoles(options: readonly GitHubSingleSelectOption[]): {
  activeStatusNames: string[];
  doneStatusNames: string[];
} {
  const donePattern = /\b(done|closed|complete|completed|shipped|released|cancelled|canceled)\b/i;
  const backlogPattern = /\b(backlog|triage|icebox|inbox|todo|to do|new|later|someday|paused|on hold)\b/i;
  const doneStatusNames = options.filter((opt) => donePattern.test(opt.name)).map((opt) => opt.name);
  const activeStatusNames = options
    .filter((opt) => !donePattern.test(opt.name) && !backlogPattern.test(opt.name))
    .map((opt) => opt.name);
  return { activeStatusNames, doneStatusNames };
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function parseErrorBody(value: unknown): GitHubErrorBody | undefined {
  const obj = record(value);
  if (!obj || typeof obj.code !== 'string' || typeof obj.message !== 'string') return undefined;
  const details =
    Array.isArray(obj.details) && obj.details.every((item) => typeof item === 'string') ? obj.details : undefined;
  return { code: obj.code, message: obj.message, ...(details ? { details } : {}) };
}

export function parseGitHubRefreshRequest(
  input: unknown
): { ok: true; value: { itemIds: string[] } } | { ok: false; error: string } {
  const body = record(input);
  if (!body || !Array.isArray(body.itemIds)) return { ok: false, error: 'itemIds must be an array of item IDs.' };
  if (Object.keys(body).some((key) => key !== 'itemIds'))
    return { ok: false, error: 'Request contains unknown properties.' };
  const itemIds: string[] = [];
  for (const entry of body.itemIds) {
    if (typeof entry !== 'string' || !entry.trim())
      return { ok: false, error: 'itemIds must contain nonblank strings.' };
    itemIds.push(entry);
  }
  return { ok: true, value: { itemIds: [...new Set(itemIds)] } };
}

function parseOption(value: unknown): GitHubSingleSelectOption | undefined {
  const obj = record(value);
  if (!obj || typeof obj.id !== 'string' || typeof obj.name !== 'string') return undefined;
  return {
    id: obj.id,
    name: obj.name,
    ...(typeof obj.color === 'string' ? { color: obj.color } : {})
  };
}

function parseRef(value: unknown): GitHubIssueReference | undefined {
  const obj = record(value);
  if (!obj || typeof obj.repo !== 'string' || typeof obj.number !== 'number' || !Number.isInteger(obj.number))
    return undefined;
  return { repo: obj.repo, number: obj.number };
}

function parsePrReviewEntry(value: unknown): GitHubPrReviewEntry | undefined {
  const obj = record(value);
  if (
    !obj ||
    typeof obj.author !== 'string' ||
    (obj.state !== 'approved' &&
      obj.state !== 'changes-requested' &&
      obj.state !== 'commented' &&
      obj.state !== 'dismissed')
  ) {
    return undefined;
  }
  return {
    author: obj.author,
    state: obj.state,
    ...(typeof obj.submittedAt === 'string' ? { submittedAt: obj.submittedAt } : {})
  };
}

function parsePrCheckSummary(value: unknown): GitHubPrCheckSummary | undefined {
  const obj = record(value);
  if (
    !obj ||
    typeof obj.total !== 'number' ||
    typeof obj.passing !== 'number' ||
    typeof obj.failing !== 'number' ||
    typeof obj.pending !== 'number'
  ) {
    return undefined;
  }
  const failingNames =
    Array.isArray(obj.failingNames) && obj.failingNames.every((entry) => typeof entry === 'string')
      ? obj.failingNames
      : undefined;
  return {
    total: obj.total,
    passing: obj.passing,
    failing: obj.failing,
    pending: obj.pending,
    ...(failingNames && failingNames.length > 0 ? { failingNames } : {})
  };
}

function parsePrMergeableState(value: unknown): GitHubPrMergeableState | undefined {
  return value === 'mergeable' || value === 'conflicting' || value === 'unknown' ? value : undefined;
}

function parsePrMergeStatus(value: unknown): GitHubPrMergeStatus | undefined {
  return value === 'clean' ||
    value === 'blocked' ||
    value === 'behind' ||
    value === 'dirty' ||
    value === 'unstable' ||
    value === 'draft' ||
    value === 'has-hooks' ||
    value === 'unknown'
    ? value
    : undefined;
}

function parsePr(value: unknown): GitHubLinkedPullRequest | undefined {
  const obj = record(value);
  if (
    !obj ||
    typeof obj.repo !== 'string' ||
    typeof obj.number !== 'number' ||
    typeof obj.title !== 'string' ||
    typeof obj.url !== 'string' ||
    typeof obj.author !== 'string' ||
    (obj.state !== 'draft' && obj.state !== 'open' && obj.state !== 'merged' && obj.state !== 'closed') ||
    (obj.checkState !== 'passing' &&
      obj.checkState !== 'failing' &&
      obj.checkState !== 'pending' &&
      obj.checkState !== 'none') ||
    (obj.reviewState !== 'approved' &&
      obj.reviewState !== 'changes-requested' &&
      obj.reviewState !== 'review-required' &&
      obj.reviewState !== 'none') ||
    !Array.isArray(obj.requestedReviewers) ||
    !obj.requestedReviewers.every((entry) => typeof entry === 'string') ||
    typeof obj.updatedAt !== 'string'
  )
    return undefined;

  let reviews: GitHubPrReviewEntry[] | undefined;
  if (Array.isArray(obj.reviews)) {
    reviews = [];
    for (const entry of obj.reviews) {
      const parsed = parsePrReviewEntry(entry);
      if (parsed) reviews.push(parsed);
    }
  }
  const requestedTeams =
    Array.isArray(obj.requestedTeams) && obj.requestedTeams.every((entry) => typeof entry === 'string')
      ? obj.requestedTeams
      : undefined;
  const checkSummary = parsePrCheckSummary(obj.checkSummary);
  const checks: GitHubPrCheck[] = [];
  if (obj.checks !== undefined) {
    if (!Array.isArray(obj.checks)) return undefined;
    for (const value of obj.checks) {
      const check = record(value);
      if (!check || typeof check.name !== 'string' || typeof check.detail !== 'string') return undefined;
      const { result } = check;
      if (
        result !== 'passing' &&
        result !== 'failing' &&
        result !== 'pending' &&
        result !== 'neutral' &&
        result !== 'skipped'
      )
        return undefined;
      checks.push({ name: check.name, detail: check.detail, result });
    }
  }
  const mergeable = parsePrMergeableState(obj.mergeable);
  const mergeStateStatus = parsePrMergeStatus(obj.mergeStateStatus);

  return {
    ...(typeof obj.nodeId === 'string' && obj.nodeId ? { nodeId: obj.nodeId } : {}),
    repo: obj.repo,
    number: obj.number,
    title: obj.title,
    url: obj.url,
    author: obj.author,
    state: obj.state,
    checkState: obj.checkState,
    reviewState: obj.reviewState,
    requestedReviewers: obj.requestedReviewers,
    ...(requestedTeams && requestedTeams.length > 0 ? { requestedTeams } : {}),
    ...(reviews && reviews.length > 0 ? { reviews } : {}),
    ...(checkSummary ? { checkSummary } : {}),
    ...(checks.length ? { checks } : {}),
    ...(obj.checksIncomplete === true ? { checksIncomplete: true } : {}),
    ...(mergeable ? { mergeable } : {}),
    ...(mergeStateStatus ? { mergeStateStatus } : {}),
    ...(typeof obj.unresolvedThreadCount === 'number' && obj.unresolvedThreadCount >= 0
      ? { unresolvedThreadCount: obj.unresolvedThreadCount }
      : {}),
    ...(obj.autoMergeEnabled === true ? { autoMergeEnabled: true } : {}),
    ...(typeof obj.baseRefName === 'string' && obj.baseRefName ? { baseRefName: obj.baseRefName } : {}),
    ...(typeof obj.additions === 'number' && obj.additions >= 0 ? { additions: obj.additions } : {}),
    ...(typeof obj.deletions === 'number' && obj.deletions >= 0 ? { deletions: obj.deletions } : {}),
    ...(typeof obj.mergedAt === 'string' && obj.mergedAt ? { mergedAt: obj.mergedAt } : {}),
    updatedAt: obj.updatedAt
  };
}

export function parseOverlay(value: unknown): GitHubIssueOverlay | undefined {
  const obj = record(value);
  if (!obj) return undefined;
  const ref = parseRef(obj.ref);
  if (
    !ref ||
    typeof obj.key !== 'string' ||
    typeof obj.url !== 'string' ||
    typeof obj.title !== 'string' ||
    (obj.state !== 'open' && obj.state !== 'closed') ||
    !Array.isArray(obj.assignees) ||
    !obj.assignees.every((entry) => typeof entry === 'string') ||
    !Array.isArray(obj.pullRequests)
  )
    return undefined;
  const pullRequests: GitHubLinkedPullRequest[] = [];
  for (const entry of obj.pullRequests) {
    const parsed = parsePr(entry);
    if (!parsed) return undefined;
    pullRequests.push(parsed);
  }
  return {
    ref,
    key: obj.key,
    url: obj.url,
    title: obj.title,
    state: obj.state,
    assignees: obj.assignees,
    ...(typeof obj.projectItemId === 'string' ? { projectItemId: obj.projectItemId } : {}),
    ...(typeof obj.status === 'string' ? { status: obj.status } : {}),
    ...(typeof obj.statusOptionId === 'string' ? { statusOptionId: obj.statusOptionId } : {}),
    ...(typeof obj.fixVersion === 'string' ? { fixVersion: obj.fixVersion } : {}),
    ...(typeof obj.dwellHours === 'number' ? { dwellHours: obj.dwellHours } : {}),
    ...(typeof obj.dwellEnteredAt === 'string' ? { dwellEnteredAt: obj.dwellEnteredAt } : {}),
    ...(typeof obj.dwellApproximate === 'boolean' ? { dwellApproximate: obj.dwellApproximate } : {}),
    ...(typeof obj.stalled === 'boolean' ? { stalled: obj.stalled } : {}),
    pullRequests
  };
}

export function parseGitHubStatusResponse(
  input: unknown
): { ok: true; value: GitHubStatusResponse } | { ok: false; error: string } {
  const body = record(input);
  if (!body || typeof body.ok !== 'boolean') return { ok: false, error: 'Invalid GitHub status response.' };
  if (!body.ok) {
    const error = parseErrorBody(body.error);
    return error ? { ok: true, value: { ok: false, error } } : { ok: false, error: 'Invalid GitHub error body.' };
  }
  if (typeof body.configured !== 'boolean') return { ok: false, error: 'Invalid GitHub status payload.' };
  return {
    ok: true,
    value: {
      ok: true,
      configured: body.configured,
      ...(typeof body.apiUrl === 'string' ? { apiUrl: body.apiUrl } : {})
    }
  };
}

export function parseGitHubOrgProjectsResponse(
  input: unknown
): { ok: true; value: GitHubOrgProjectsResponse } | { ok: false; error: string } {
  const body = record(input);
  if (!body || typeof body.ok !== 'boolean') return { ok: false, error: 'Invalid GitHub org projects response.' };
  if (!body.ok) {
    const error = parseErrorBody(body.error);
    return error ? { ok: true, value: { ok: false, error } } : { ok: false, error: 'Invalid GitHub error body.' };
  }
  if (
    typeof body.org !== 'string' ||
    !Array.isArray(body.projects) ||
    !Array.isArray(body.repos) ||
    !body.repos.every((repo) => typeof repo === 'string')
  )
    return { ok: false, error: 'Invalid GitHub org projects payload.' };
  const projects: GitHubProjectSummary[] = [];
  for (const entry of body.projects) {
    const item = record(entry);
    if (
      !item ||
      typeof item.id !== 'string' ||
      typeof item.number !== 'number' ||
      typeof item.title !== 'string' ||
      typeof item.url !== 'string'
    )
      return { ok: false, error: 'Invalid GitHub project summary.' };
    projects.push({ id: item.id, number: item.number, title: item.title, url: item.url });
  }
  return { ok: true, value: { ok: true, org: body.org, projects, repos: body.repos } };
}

export function parseGitHubProjectSchemaResponse(
  input: unknown
): { ok: true; value: GitHubProjectSchemaResponse } | { ok: false; error: string } {
  const body = record(input);
  if (!body || typeof body.ok !== 'boolean') return { ok: false, error: 'Invalid GitHub project schema response.' };
  if (!body.ok) {
    const error = parseErrorBody(body.error);
    return error ? { ok: true, value: { ok: false, error } } : { ok: false, error: 'Invalid GitHub error body.' };
  }
  if (typeof body.projectId !== 'string' || !Array.isArray(body.fields))
    return { ok: false, error: 'Invalid GitHub project schema payload.' };
  const fields: GitHubProjectField[] = [];
  for (const entry of body.fields) {
    const item = record(entry);
    if (
      !item ||
      typeof item.id !== 'string' ||
      typeof item.name !== 'string' ||
      (item.dataType !== 'single-select' && item.dataType !== 'text' && item.dataType !== 'other')
    )
      return { ok: false, error: 'Invalid GitHub project field.' };
    let options: GitHubSingleSelectOption[] | undefined;
    if (item.options !== undefined) {
      if (!Array.isArray(item.options)) return { ok: false, error: 'Invalid GitHub field options.' };
      options = [];
      for (const opt of item.options) {
        const parsed = parseOption(opt);
        if (!parsed) return { ok: false, error: 'Invalid GitHub field option.' };
        options.push(parsed);
      }
    }
    fields.push({ id: item.id, name: item.name, dataType: item.dataType, ...(options ? { options } : {}) });
  }
  let statusField: { id: string; name: string; options: GitHubSingleSelectOption[] } | undefined;
  if (body.statusField !== undefined) {
    const sf = record(body.statusField);
    if (!sf || typeof sf.id !== 'string' || typeof sf.name !== 'string' || !Array.isArray(sf.options))
      return { ok: false, error: 'Invalid GitHub status field.' };
    const options: GitHubSingleSelectOption[] = [];
    for (const opt of sf.options) {
      const parsed = parseOption(opt);
      if (!parsed) return { ok: false, error: 'Invalid GitHub status option.' };
      options.push(parsed);
    }
    statusField = { id: sf.id, name: sf.name, options };
  }
  return {
    ok: true,
    value: { ok: true, projectId: body.projectId, ...(statusField ? { statusField } : {}), fields }
  };
}

export function parseGitHubRefreshResponse(
  input: unknown
): { ok: true; value: GitHubRefreshResponse } | { ok: false; error: string } {
  const body = record(input);
  if (!body || typeof body.ok !== 'boolean') return { ok: false, error: 'Invalid GitHub refresh response.' };
  if (!body.ok) {
    const error = parseErrorBody(body.error);
    return error ? { ok: true, value: { ok: false, error } } : { ok: false, error: 'Invalid GitHub error body.' };
  }
  const rawResults = record(body.results);
  if (typeof body.projectId !== 'string' || typeof body.revision !== 'string' || !rawResults)
    return { ok: false, error: 'Invalid GitHub refresh payload.' };
  const results: Record<string, GitHubReferenceResult[]> = {};
  for (const [itemId, list] of Object.entries(rawResults)) {
    if (!Array.isArray(list)) return { ok: false, error: 'Invalid GitHub refresh item results.' };
    const parsedList: GitHubReferenceResult[] = [];
    for (const entry of list) {
      const obj = record(entry);
      const ref = obj ? parseRef(obj.ref) : undefined;
      if (!obj || !ref || typeof obj.ok !== 'boolean') return { ok: false, error: 'Invalid GitHub reference result.' };
      if (obj.ok) {
        const issue = parseOverlay(obj.issue);
        if (!issue) return { ok: false, error: 'Invalid GitHub overlay.' };
        parsedList.push({ ref, ok: true, issue });
      } else {
        const error = parseErrorBody(obj.error);
        if (!error) return { ok: false, error: 'Invalid GitHub reference error.' };
        parsedList.push({ ref, ok: false, error });
      }
    }
    results[itemId] = parsedList;
  }
  return { ok: true, value: { ok: true, projectId: body.projectId, revision: body.revision, results } };
}

function parseReconcileEntry(value: unknown): GitHubReconcileEntry | undefined {
  const obj = record(value);
  if (!obj) return undefined;
  const issue = parseOverlay(obj.issue);
  if (
    !issue ||
    !Array.isArray(obj.linkedWbsItemIds) ||
    !obj.linkedWbsItemIds.every((id) => typeof id === 'string') ||
    typeof obj.inProject !== 'boolean'
  )
    return undefined;
  return { issue, linkedWbsItemIds: obj.linkedWbsItemIds, inProject: obj.inProject };
}

export function parseGitHubReconcileResponse(
  input: unknown
): { ok: true; value: GitHubReconcileResponse } | { ok: false; error: string } {
  const body = record(input);
  if (!body || typeof body.ok !== 'boolean') return { ok: false, error: 'Invalid GitHub reconcile response.' };
  if (!body.ok) {
    const error = parseErrorBody(body.error);
    return error ? { ok: true, value: { ok: false, error } } : { ok: false, error: 'Invalid GitHub error body.' };
  }
  const bucketsObj = record(body.buckets);
  if (
    typeof body.projectId !== 'string' ||
    typeof body.revision !== 'string' ||
    typeof body.activeFixVersion !== 'string' ||
    (body.fixVersionFieldType !== 'single-select' && body.fixVersionFieldType !== 'text') ||
    !Array.isArray(body.fixVersionOptions) ||
    !bucketsObj
  )
    return { ok: false, error: 'Invalid GitHub reconcile payload.' };
  const fixVersionOptions: GitHubSingleSelectOption[] = [];
  for (const opt of body.fixVersionOptions) {
    const parsed = parseOption(opt);
    if (!parsed) return { ok: false, error: 'Invalid Fix Version option.' };
    fixVersionOptions.push(parsed);
  }
  const parseBucket = (raw: unknown): GitHubReconcileEntry[] | undefined => {
    if (!Array.isArray(raw)) return undefined;
    const entries: GitHubReconcileEntry[] = [];
    for (const entry of raw) {
      const parsed = parseReconcileEntry(entry);
      if (!parsed) return undefined;
      entries.push(parsed);
    }
    return entries;
  };
  const tracked = parseBucket(bucketsObj.tracked);
  const unscheduled = parseBucket(bucketsObj.unscheduled);
  const drift = parseBucket(bucketsObj.drift);
  const unclassified = parseBucket(bucketsObj.unclassified);
  if (!tracked || !unscheduled || !drift || !unclassified)
    return { ok: false, error: 'Invalid reconciliation buckets.' };
  return {
    ok: true,
    value: {
      ok: true,
      projectId: body.projectId,
      revision: body.revision,
      activeFixVersion: body.activeFixVersion,
      fixVersionFieldType: body.fixVersionFieldType,
      fixVersionOptions,
      buckets: { tracked, unscheduled, drift, unclassified }
    }
  };
}

export function parseGitHubMutationItemResponse(
  input: unknown
): { ok: true; value: GitHubMutationItemResponse } | { ok: false; error: string } {
  const body = record(input);
  if (!body || typeof body.ok !== 'boolean') return { ok: false, error: 'Invalid GitHub item mutation response.' };
  if (!body.ok) {
    const error = parseErrorBody(body.error);
    return error ? { ok: true, value: { ok: false, error } } : { ok: false, error: 'Invalid GitHub error body.' };
  }
  const issue = parseOverlay(body.issue);
  if (!issue) return { ok: false, error: 'Invalid GitHub overlay in mutation response.' };
  return { ok: true, value: { ok: true, issue } };
}

function parseActiveNativeTask(value: unknown): ActiveNativeTask | undefined {
  const obj = record(value);
  if (
    !obj ||
    typeof obj.itemId !== 'string' ||
    typeof obj.number !== 'string' ||
    typeof obj.title !== 'string' ||
    !Array.isArray(obj.assigneeIds) ||
    !obj.assigneeIds.every((id) => typeof id === 'string') ||
    !Array.isArray(obj.labels) ||
    !obj.labels.every((label) => typeof label === 'string') ||
    typeof obj.percentComplete !== 'number' ||
    typeof obj.startDate !== 'string' ||
    typeof obj.finishDate !== 'string' ||
    typeof obj.missedDeadline !== 'boolean'
  )
    return undefined;
  return {
    itemId: obj.itemId,
    number: obj.number,
    title: obj.title,
    ...(typeof obj.parentId === 'string' ? { parentId: obj.parentId } : {}),
    ...(typeof obj.parentTitle === 'string' ? { parentTitle: obj.parentTitle } : {}),
    assigneeIds: obj.assigneeIds,
    labels: obj.labels,
    percentComplete: obj.percentComplete,
    startDate: obj.startDate,
    finishDate: obj.finishDate,
    ...(typeof obj.deadline === 'string' ? { deadline: obj.deadline } : {}),
    missedDeadline: obj.missedDeadline
  };
}

function parseExecutionItem(value: unknown): GitHubExecutionItem | undefined {
  const obj = record(value);
  if (!obj) return undefined;
  const issue = parseOverlay(obj.issue);
  if (!issue || !Array.isArray(obj.linkedWbsItems)) return undefined;
  const linkedWbsItems: ExecutionLinkedWbsSummary[] = [];
  for (const entry of obj.linkedWbsItems) {
    const item = record(entry);
    if (
      !item ||
      typeof item.itemId !== 'string' ||
      typeof item.number !== 'string' ||
      typeof item.title !== 'string' ||
      !Array.isArray(item.labels) ||
      !item.labels.every((label) => typeof label === 'string') ||
      typeof item.missedDeadline !== 'boolean'
    )
      return undefined;
    linkedWbsItems.push({
      itemId: item.itemId,
      number: item.number,
      title: item.title,
      ...(typeof item.parentId === 'string' ? { parentId: item.parentId } : {}),
      ...(typeof item.parentTitle === 'string' ? { parentTitle: item.parentTitle } : {}),
      labels: item.labels,
      ...(typeof item.deadline === 'string' ? { deadline: item.deadline } : {}),
      missedDeadline: item.missedDeadline
    });
  }
  return { issue, linkedWbsItems };
}

export function parseGitHubExecutionResponse(
  input: unknown
): { ok: true; value: GitHubExecutionResponse } | { ok: false; error: string } {
  const body = record(input);
  if (!body || typeof body.ok !== 'boolean') return { ok: false, error: 'Invalid GitHub execution response.' };
  if (!body.ok) {
    const error = parseErrorBody(body.error);
    return error ? { ok: true, value: { ok: false, error } } : { ok: false, error: 'Invalid GitHub error body.' };
  }
  if (
    typeof body.projectId !== 'string' ||
    typeof body.revision !== 'string' ||
    typeof body.org !== 'string' ||
    typeof body.activeFixVersion !== 'string' ||
    !Array.isArray(body.statusOptions) ||
    !Array.isArray(body.activeStatusNames) ||
    !body.activeStatusNames.every((s) => typeof s === 'string') ||
    !Array.isArray(body.doneStatusNames) ||
    !body.doneStatusNames.every((s) => typeof s === 'string') ||
    typeof body.defaultDwellThresholdHours !== 'number' ||
    !Array.isArray(body.items) ||
    !Array.isArray(body.activeNativeTasks)
  )
    return { ok: false, error: 'Invalid GitHub execution payload.' };
  const statusOptions: GitHubSingleSelectOption[] = [];
  for (const opt of body.statusOptions) {
    const parsed = parseOption(opt);
    if (!parsed) return { ok: false, error: 'Invalid status option.' };
    statusOptions.push(parsed);
  }
  const items: GitHubExecutionItem[] = [];
  for (const entry of body.items) {
    const parsed = parseExecutionItem(entry);
    if (!parsed) return { ok: false, error: 'Invalid execution item.' };
    items.push(parsed);
  }
  const activeNativeTasks: ActiveNativeTask[] = [];
  for (const entry of body.activeNativeTasks) {
    const parsed = parseActiveNativeTask(entry);
    if (!parsed) return { ok: false, error: 'Invalid active native task.' };
    activeNativeTasks.push(parsed);
  }
  let fixVersionOptions: GitHubSingleSelectOption[] | undefined;
  if (body.fixVersionOptions !== undefined) {
    if (!Array.isArray(body.fixVersionOptions)) return { ok: false, error: 'Invalid fix version options.' };
    fixVersionOptions = [];
    for (const opt of body.fixVersionOptions) {
      const parsed = parseOption(opt);
      if (!parsed) return { ok: false, error: 'Invalid fix version option.' };
      fixVersionOptions.push(parsed);
    }
  }
  let availableFixVersions: string[] | undefined;
  if (body.availableFixVersions !== undefined) {
    if (
      !Array.isArray(body.availableFixVersions) ||
      !body.availableFixVersions.every((entry): entry is string => typeof entry === 'string')
    )
      return { ok: false, error: 'Invalid available fix versions.' };
    availableFixVersions = body.availableFixVersions;
  }
  let selectedFixVersions: string[] | undefined;
  if (body.selectedFixVersions !== undefined) {
    if (
      !Array.isArray(body.selectedFixVersions) ||
      !body.selectedFixVersions.every((entry): entry is string => typeof entry === 'string')
    )
      return { ok: false, error: 'Invalid selected fix versions.' };
    selectedFixVersions = body.selectedFixVersions;
  }
  const fixVersionFieldType =
    body.fixVersionFieldType === 'single-select' || body.fixVersionFieldType === 'text'
      ? body.fixVersionFieldType
      : undefined;
  return {
    ok: true,
    value: {
      ok: true,
      projectId: body.projectId,
      revision: body.revision,
      org: body.org,
      activeFixVersion: body.activeFixVersion,
      ...(fixVersionFieldType ? { fixVersionFieldType } : {}),
      ...(fixVersionOptions ? { fixVersionOptions } : {}),
      ...(availableFixVersions ? { availableFixVersions } : {}),
      ...(selectedFixVersions ? { selectedFixVersions } : {}),
      ...(typeof body.statusFieldId === 'string' ? { statusFieldId: body.statusFieldId } : {}),
      statusOptions,
      activeStatusNames: body.activeStatusNames,
      doneStatusNames: body.doneStatusNames,
      defaultDwellThresholdHours: body.defaultDwellThresholdHours,
      items,
      activeNativeTasks,
      ...(typeof body.fetchedAt === 'string' ? { fetchedAt: body.fetchedAt } : {})
    }
  };
}

export function parseGitHubIssueDetailsResponse(
  input: unknown
): { ok: true; value: GitHubIssueDetailsResponse } | { ok: false; error: string } {
  const body = record(input);
  if (!body || typeof body.ok !== 'boolean') return { ok: false, error: 'Invalid GitHub issue details response.' };
  if (!body.ok) {
    const error = parseErrorBody(body.error);
    return error ? { ok: true, value: { ok: false, error } } : { ok: false, error: 'Invalid GitHub error body.' };
  }
  const issue = parseOverlay(body.issue);
  if (!issue || !Array.isArray(body.transitions) || !Array.isArray(body.pullRequests))
    return { ok: false, error: 'Invalid GitHub issue details payload.' };
  const transitions: GitHubStageTransition[] = [];
  for (const entry of body.transitions) {
    const item = record(entry);
    if (!item || typeof item.toStatus !== 'string' || typeof item.changedAt !== 'string')
      return { ok: false, error: 'Invalid stage transition.' };
    transitions.push({
      ...(typeof item.fromStatus === 'string' ? { fromStatus: item.fromStatus } : {}),
      toStatus: item.toStatus,
      changedAt: item.changedAt,
      ...(typeof item.actor === 'string' ? { actor: item.actor } : {}),
      ...(typeof item.durationHours === 'number' ? { durationHours: item.durationHours } : {})
    });
  }
  const pullRequests: GitHubLinkedPullRequest[] = [];
  for (const entry of body.pullRequests) {
    const parsed = parsePr(entry);
    if (!parsed) return { ok: false, error: 'Invalid linked PR.' };
    pullRequests.push(parsed);
  }
  return { ok: true, value: { ok: true, issue, transitions, pullRequests } };
}

function parseActivityEvent(value: unknown): GitHubActivityEvent | undefined {
  const obj = record(value);
  if (!obj || typeof obj.kind !== 'string' || typeof obj.id !== 'string' || typeof obj.actor !== 'string')
    return undefined;
  if (
    obj.kind === 'commit-group' &&
    typeof obj.repo === 'string' &&
    typeof obj.branch === 'string' &&
    typeof obj.commitCount === 'number' &&
    typeof obj.latestMessage === 'string' &&
    typeof obj.timestamp === 'string' &&
    typeof obj.url === 'string'
  ) {
    return {
      kind: 'commit-group',
      id: obj.id,
      actor: obj.actor,
      repo: obj.repo,
      branch: obj.branch,
      commitCount: obj.commitCount,
      latestMessage: obj.latestMessage,
      timestamp: obj.timestamp,
      url: obj.url
    };
  }
  if (
    obj.kind === 'pr-event' &&
    (obj.action === 'opened' || obj.action === 'merged' || obj.action === 'closed' || obj.action === 'reviewed') &&
    typeof obj.repo === 'string' &&
    typeof obj.number === 'number' &&
    typeof obj.title === 'string' &&
    (obj.state === 'draft' || obj.state === 'open' || obj.state === 'merged' || obj.state === 'closed') &&
    typeof obj.timestamp === 'string' &&
    typeof obj.url === 'string'
  ) {
    return {
      kind: 'pr-event',
      id: obj.id,
      actor: obj.actor,
      action: obj.action,
      repo: obj.repo,
      number: obj.number,
      title: obj.title,
      state: obj.state,
      timestamp: obj.timestamp,
      url: obj.url
    };
  }
  if (
    obj.kind === 'status-change' &&
    typeof obj.issueKey === 'string' &&
    typeof obj.issueTitle === 'string' &&
    typeof obj.toStatus === 'string' &&
    typeof obj.timestamp === 'string' &&
    typeof obj.url === 'string' &&
    Array.isArray(obj.linkedWbsItemIds) &&
    obj.linkedWbsItemIds.every((id) => typeof id === 'string')
  ) {
    return {
      kind: 'status-change',
      id: obj.id,
      actor: obj.actor,
      issueKey: obj.issueKey,
      issueTitle: obj.issueTitle,
      ...(typeof obj.fromStatus === 'string' ? { fromStatus: obj.fromStatus } : {}),
      toStatus: obj.toStatus,
      timestamp: obj.timestamp,
      url: obj.url,
      linkedWbsItemIds: obj.linkedWbsItemIds
    };
  }
  return undefined;
}

export function parseGitHubPeopleSummaryResponse(
  input: unknown
): { ok: true; value: GitHubPeopleSummaryResponse } | { ok: false; error: string } {
  const body = record(input);
  if (!body || typeof body.ok !== 'boolean') return { ok: false, error: 'Invalid GitHub people summary response.' };
  if (!body.ok) {
    const error = parseErrorBody(body.error);
    return error ? { ok: true, value: { ok: false, error } } : { ok: false, error: 'Invalid GitHub error body.' };
  }
  if (
    typeof body.projectId !== 'string' ||
    typeof body.revision !== 'string' ||
    typeof body.org !== 'string' ||
    typeof body.since !== 'string' ||
    typeof body.until !== 'string' ||
    !Array.isArray(body.people) ||
    !Array.isArray(body.unassigned) ||
    !Array.isArray(body.teamActivity)
  )
    return { ok: false, error: 'Invalid GitHub people summary payload.' };

  const people: GitHubPersonSummary[] = [];
  for (const entry of body.people) {
    const p = record(entry);
    if (
      !p ||
      typeof p.name !== 'string' ||
      !Array.isArray(p.activeIssues) ||
      !Array.isArray(p.activeNativeTasks) ||
      !Array.isArray(p.reviewQueue) ||
      typeof p.stalledCount !== 'number' ||
      !Array.isArray(p.activity)
    )
      return { ok: false, error: 'Invalid person summary.' };
    const activeIssues: GitHubExecutionItem[] = [];
    for (const item of p.activeIssues) {
      const parsed = parseExecutionItem(item);
      if (!parsed) return { ok: false, error: 'Invalid active issue.' };
      activeIssues.push(parsed);
    }
    const activeNativeTasks: ActiveNativeTask[] = [];
    for (const task of p.activeNativeTasks) {
      const parsed = parseActiveNativeTask(task);
      if (!parsed) return { ok: false, error: 'Invalid active native task.' };
      activeNativeTasks.push(parsed);
    }
    const reviewQueue: GitHubLinkedPullRequest[] = [];
    for (const pr of p.reviewQueue) {
      const parsed = parsePr(pr);
      if (!parsed) return { ok: false, error: 'Invalid review PR.' };
      reviewQueue.push(parsed);
    }
    const activity: GitHubActivityEvent[] = [];
    for (const event of p.activity) {
      const parsed = parseActivityEvent(event);
      if (!parsed) return { ok: false, error: 'Invalid activity event.' };
      activity.push(parsed);
    }
    people.push({
      ...(typeof p.personId === 'string' ? { personId: p.personId } : {}),
      name: p.name,
      ...(typeof p.githubHandle === 'string' ? { githubHandle: p.githubHandle } : {}),
      activeIssues,
      activeNativeTasks,
      reviewQueue,
      stalledCount: p.stalledCount,
      activity
    });
  }
  const unassigned: GitHubExecutionItem[] = [];
  for (const item of body.unassigned) {
    const parsed = parseExecutionItem(item);
    if (!parsed) return { ok: false, error: 'Invalid unassigned execution item.' };
    unassigned.push(parsed);
  }
  const teamActivity: GitHubActivityEvent[] = [];
  for (const event of body.teamActivity) {
    const parsed = parseActivityEvent(event);
    if (!parsed) return { ok: false, error: 'Invalid team activity event.' };
    teamActivity.push(parsed);
  }
  return {
    ok: true,
    value: {
      ok: true,
      projectId: body.projectId,
      revision: body.revision,
      org: body.org,
      since: body.since,
      until: body.until,
      people,
      unassigned,
      teamActivity,
      ...(typeof body.fetchedAt === 'string' ? { fetchedAt: body.fetchedAt } : {})
    }
  };
}
