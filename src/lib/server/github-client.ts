import {
  formatGitHubIssueRef,
  normalizeGitHubHandle,
  normalizeGitHubRepo,
  type GitHubFixVersionFieldType,
  type GitHubIssueReference,
  type GitHubLinkedPullRequest,
  type GitHubPrCheckState,
  type GitHubPrCheck,
  type GitHubPrCheckSummary,
  type GitHubPrMergeableState,
  type GitHubPrMergeStatus,
  type GitHubPrReviewEntry,
  type GitHubPrReviewerDecision,
  type GitHubPrReviewState,
  type GitHubPrState,
  type GitHubProjectField,
  type GitHubProjectSummary,
  type GitHubSingleSelectOption,
  type GitHubStageTransition
} from '$lib/github';
import type { BacklogMeta } from '$lib/backlog';
import { nativeFetch } from '$lib/server/native-fetch';

export const DEFAULT_GITHUB_API_URL = 'https://api.github.com';

export interface GitHubConfiguration {
  token: string;
  apiUrl: string;
}

export type GitHubFetch = typeof fetch;

export type GitHubClientErrorCode =
  | 'github-not-configured'
  | 'github-auth-failed'
  | 'github-rate-limited'
  | 'github-not-found'
  | 'github-mutation-failed'
  | 'github-unavailable';

export class GitHubClientError extends Error {
  readonly code: GitHubClientErrorCode;
  readonly status?: number;

  constructor(code: GitHubClientErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'GitHubClientError';
    this.code = code;
    this.status = status;
  }
}

export interface RawGitHubProjectItem {
  backlog?: BacklogMeta;
  /** Fresh label data for manual assistance; never used for takeover. */
  linkedPrLabels?: Map<string, 'paused' | 'enabled' | 'unknown'>;
  projectItemId?: string;
  issueNodeId: string;
  ref: GitHubIssueReference;
  url: string;
  title: string;
  state: 'open' | 'closed';
  createdAt: string;
  updatedAt: string;
  assignees: string[];
  status?: string;
  statusOptionId?: string;
  fixVersion?: string;
  addedToProjectAt?: string;
  transitions: GitHubStageTransition[];
  pullRequests: GitHubLinkedPullRequest[];
}

export interface RawGitHubOpenIssue {
  nodeId: string;
  ref: GitHubIssueReference;
  url: string;
  title: string;
  state: 'open' | 'closed';
  createdAt: string;
  updatedAt: string;
  assignees: string[];
}

export interface RawGitHubPushEvent {
  id: string;
  actor: string;
  repo: string;
  branch: string;
  commitCount: number;
  latestMessage: string;
  timestamp: string;
  url: string;
}

export interface RawGitHubPrActivity {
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

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function normalizeGitHubApiUrl(raw?: string): string | undefined {
  const candidate = (raw ?? DEFAULT_GITHUB_API_URL).trim();
  if (!candidate) return DEFAULT_GITHUB_API_URL;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return undefined;
  }
  const isLoopbackHttp = parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname);
  if (parsed.protocol !== 'https:' && !isLoopbackHttp) return undefined;
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return undefined;
  return parsed.toString().replace(/\/+$/, '');
}

export function githubConfiguration(environment: Record<string, string | undefined>): GitHubConfiguration | undefined {
  const token = environment.ENZYME_GITHUB_TOKEN?.trim();
  if (!token) return undefined;
  const apiUrl = normalizeGitHubApiUrl(environment.ENZYME_GITHUB_API_URL);
  if (!apiUrl) return undefined;
  return { token, apiUrl };
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function mapPrState(rawState: string | undefined, isDraft: boolean): GitHubPrState {
  const upper = (rawState ?? '').toUpperCase();
  if (upper === 'MERGED') return 'merged';
  if (upper === 'CLOSED') return 'closed';
  return isDraft ? 'draft' : 'open';
}

function mapCheckState(rollupState: string | undefined): GitHubPrCheckState {
  const upper = (rollupState ?? '').toUpperCase();
  if (upper === 'SUCCESS') return 'passing';
  if (upper === 'FAILURE' || upper === 'ERROR') return 'failing';
  if (upper === 'PENDING' || upper === 'EXPECTED') return 'pending';
  return 'none';
}

function mapReviewState(decision: string | undefined): GitHubPrReviewState {
  const upper = (decision ?? '').toUpperCase();
  if (upper === 'APPROVED') return 'approved';
  if (upper === 'CHANGES_REQUESTED') return 'changes-requested';
  if (upper === 'REVIEW_REQUIRED') return 'review-required';
  return 'none';
}

function mapReviewerDecision(state: string | undefined): GitHubPrReviewerDecision | undefined {
  const upper = (state ?? '').toUpperCase();
  if (upper === 'APPROVED') return 'approved';
  if (upper === 'CHANGES_REQUESTED') return 'changes-requested';
  if (upper === 'COMMENTED') return 'commented';
  if (upper === 'DISMISSED') return 'dismissed';
  return undefined;
}

function mapMergeableState(value: string | undefined): GitHubPrMergeableState | undefined {
  const upper = (value ?? '').toUpperCase();
  if (upper === 'MERGEABLE') return 'mergeable';
  if (upper === 'CONFLICTING') return 'conflicting';
  if (upper === 'UNKNOWN') return 'unknown';
  return undefined;
}

function mapMergeStatus(value: string | undefined): GitHubPrMergeStatus | undefined {
  const upper = (value ?? '').toUpperCase();
  if (upper === 'CLEAN') return 'clean';
  if (upper === 'BLOCKED') return 'blocked';
  if (upper === 'BEHIND') return 'behind';
  if (upper === 'DIRTY') return 'dirty';
  if (upper === 'UNSTABLE') return 'unstable';
  if (upper === 'DRAFT') return 'draft';
  if (upper === 'HAS_HOOKS') return 'has-hooks';
  if (upper === 'UNKNOWN') return 'unknown';
  return undefined;
}

function parseChecks(contexts: Record<string, unknown> | undefined): GitHubPrCheck[] {
  const checks: GitHubPrCheck[] = [];
  for (const entry of asArray(contexts?.nodes)) {
    const node = record(entry);
    if (!node) continue;
    const name = str(node.name) ?? str(node.context);
    const status = str(node.status)?.toUpperCase();
    const state =
      (status === 'COMPLETED' ? str(node.conclusion) : (status ?? str(node.state)))?.toUpperCase() ?? 'PENDING';
    if (!name) continue;
    let result: GitHubPrCheck['result'] = 'pending';
    if (state === 'SUCCESS') result = 'passing';
    else if (state === 'SKIPPED') result = 'skipped';
    else if (state === 'NEUTRAL') result = 'neutral';
    else if (
      ['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE'].includes(state)
    )
      result = 'failing';
    checks.push({ name, result, detail: state.toLowerCase().replaceAll('_', ' ') });
  }
  return checks;
}

function summarizeChecks(checks: GitHubPrCheck[]): GitHubPrCheckSummary {
  const failed = checks.filter((c) => c.result === 'failing');
  const pending = checks.filter((c) => c.result === 'pending').length;
  // As in GitHub's rollup, skipped and neutral runs don't block a successful check suite.
  return {
    total: checks.length,
    passing: checks.length - failed.length - pending,
    failing: failed.length,
    pending,
    ...(failed.length ? { failingNames: [...new Set(failed.map((c) => c.name))] } : {})
  };
}

function headCommit(pr: Record<string, unknown>) {
  return record(record(asArray(record(pr.commits)?.nodes)[0])?.commit);
}

function parseGraphqlPr(node: unknown): GitHubLinkedPullRequest | undefined {
  const obj = record(node);
  if (!obj) return undefined;
  const repoObj = record(obj.repository);
  const repo = normalizeGitHubRepo(str(repoObj?.nameWithOwner) ?? '');
  const number = num(obj.number);
  const title = str(obj.title);
  const url = str(obj.url);
  if (!repo || number === undefined || !title || !url) return undefined;
  const nodeId = str(obj.id);
  const authorObj = record(obj.author);
  const author = normalizeGitHubHandle(str(authorObj?.login) ?? '') ?? str(authorObj?.login) ?? 'unknown';
  const isDraft = obj.isDraft === true;
  const state = mapPrState(str(obj.state), isDraft);

  const commitDetail = headCommit(obj);
  const rollup = record(commitDetail?.statusCheckRollup);
  const checkState = mapCheckState(str(rollup?.state));
  const contexts = record(rollup?.contexts);
  const checks = parseChecks(contexts);
  const checksIncomplete = record(contexts?.pageInfo)?.hasNextPage === true;
  const reviewState = mapReviewState(str(obj.reviewDecision));

  const requestsObj = record(obj.reviewRequests);
  const requestedReviewers: string[] = [];
  const requestedTeams: string[] = [];
  for (const reqNode of asArray(requestsObj?.nodes)) {
    const req = record(reqNode);
    const reviewer = record(req?.requestedReviewer);
    const login = normalizeGitHubHandle(str(reviewer?.login) ?? '');
    if (login) {
      if (!requestedReviewers.includes(login)) requestedReviewers.push(login);
      continue;
    }
    const teamLabel = str(reviewer?.slug) ?? str(reviewer?.name);
    if (teamLabel && !requestedTeams.includes(teamLabel)) {
      requestedTeams.push(teamLabel);
    }
  }

  const latestReviewsObj = record(obj.latestOpinionatedReviews);
  const reviews: GitHubPrReviewEntry[] = [];
  for (const revNode of asArray(latestReviewsObj?.nodes)) {
    const rev = record(revNode);
    const revAuthor = normalizeGitHubHandle(str(record(rev?.author)?.login) ?? '');
    const revState = mapReviewerDecision(str(rev?.state));
    if (!revAuthor || !revState) continue;
    const submittedAt = str(rev?.submittedAt);
    reviews.push({
      author: revAuthor,
      state: revState,
      ...(submittedAt ? { submittedAt } : {})
    });
  }

  const reviewThreadsObj = record(obj.reviewThreads);
  let unresolvedThreadCount: number | undefined;
  if (reviewThreadsObj) {
    const threadNodes = asArray(reviewThreadsObj.nodes);
    unresolvedThreadCount = threadNodes.filter((entry) => record(entry)?.isResolved === false).length;
  }

  const mergeable = mapMergeableState(str(obj.mergeable));
  const mergeStateStatus = mapMergeStatus(str(obj.mergeStateStatus));
  const autoMergeEnabled = Boolean(str(record(obj.autoMergeRequest)?.enabledAt));
  const baseRefName = str(obj.baseRefName);
  const additions = num(obj.additions);
  const deletions = num(obj.deletions);
  const mergedAt = str(obj.mergedAt);

  return {
    ...(nodeId ? { nodeId } : {}),
    repo,
    number,
    title,
    url,
    author,
    state,
    checkState,
    reviewState,
    requestedReviewers,
    ...(requestedTeams.length > 0 ? { requestedTeams } : {}),
    ...(reviews.length > 0 ? { reviews } : {}),
    ...(checks.length ? { checks } : {}),
    ...(checksIncomplete ? { checksIncomplete: true } : checks.length ? { checkSummary: summarizeChecks(checks) } : {}),
    ...(mergeable ? { mergeable } : {}),
    ...(mergeStateStatus ? { mergeStateStatus } : {}),
    ...(unresolvedThreadCount !== undefined ? { unresolvedThreadCount } : {}),
    ...(autoMergeEnabled ? { autoMergeEnabled: true } : {}),
    ...(baseRefName ? { baseRefName } : {}),
    ...(additions !== undefined && additions >= 0 ? { additions } : {}),
    ...(deletions !== undefined && deletions >= 0 ? { deletions } : {}),
    ...(mergedAt ? { mergedAt } : {}),
    updatedAt: str(obj.updatedAt) ?? str(obj.createdAt) ?? new Date(0).toISOString()
  };
}

function parseIssueDetails(
  issueNode: unknown,
  targetProjectId: string,
  fixVersionFieldId: string,
  projectItemOverride?: {
    projectItemId?: string;
    createdAt?: string;
    updatedAt?: string;
    fieldValueNodes?: unknown[];
  }
): RawGitHubProjectItem | undefined {
  const issue = record(issueNode);
  if (!issue) return undefined;
  const issueNodeId = str(issue.id);
  const repoObj = record(issue.repository);
  const repo = normalizeGitHubRepo(str(repoObj?.nameWithOwner) ?? '');
  const number = num(issue.number);
  const title = str(issue.title);
  const url = str(issue.url);
  if (!issueNodeId || !repo || number === undefined || !title || !url) return undefined;

  const state: 'open' | 'closed' = (str(issue.state) ?? '').toUpperCase() === 'CLOSED' ? 'closed' : 'open';
  const createdAt = str(issue.createdAt) ?? new Date(0).toISOString();
  const updatedAt = str(issue.updatedAt) ?? createdAt;

  const assignees: string[] = [];
  const assigneesObj = record(issue.assignees);
  for (const node of asArray(assigneesObj?.nodes)) {
    const login = normalizeGitHubHandle(str(record(node)?.login) ?? '');
    if (login && !assignees.includes(login)) assignees.push(login);
  }

  let projectItemId = projectItemOverride?.projectItemId;
  let fieldValueNodes = projectItemOverride?.fieldValueNodes;
  let addedToProjectAt = projectItemOverride?.createdAt;

  if (!projectItemId) {
    const projectItemsObj = record(issue.projectItems);
    for (const pi of asArray(projectItemsObj?.nodes)) {
      const piObj = record(pi);
      const proj = record(piObj?.project);
      if (str(proj?.id) === targetProjectId) {
        projectItemId = str(piObj?.id);
        addedToProjectAt = str(piObj?.createdAt) ?? addedToProjectAt;
        fieldValueNodes = asArray(record(piObj?.fieldValues)?.nodes);
        break;
      }
    }
  }

  let status: string | undefined;
  let statusOptionId: string | undefined;
  let fixVersion: string | undefined;
  for (const fv of fieldValueNodes ?? []) {
    const fvObj = record(fv);
    const field = record(fvObj?.field);
    const fieldId = str(field?.id);
    const fieldName = str(field?.name);
    if (fieldName === 'Status') {
      const name = str(fvObj?.name);
      if (name) status = name;
      const optionId = str(fvObj?.optionId);
      if (optionId) statusOptionId = optionId;
    }
    if (fieldId === fixVersionFieldId) {
      const val = str(fvObj?.name) ?? str(fvObj?.text);
      if (val?.trim()) fixVersion = val.trim();
    }
  }

  const transitions: GitHubStageTransition[] = [];
  const prsByKey = new Map<string, GitHubLinkedPullRequest>();

  const timelineObj = record(issue.timelineItems);
  for (const eventNode of asArray(timelineObj?.nodes)) {
    const ev = record(eventNode);
    const typename = str(ev?.__typename);
    if (typename === 'ProjectV2ItemStatusChangedEvent') {
      const proj = record(ev?.project);
      const projId = str(proj?.id);
      if (projId && projId !== targetProjectId) continue;
      const toStatus = str(ev?.status);
      const changedAt = str(ev?.createdAt);
      if (toStatus && changedAt) {
        const fromStatus = str(ev?.previousStatus);
        const actor = normalizeGitHubHandle(str(record(ev?.actor)?.login) ?? '');
        transitions.push({
          ...(fromStatus ? { fromStatus } : {}),
          toStatus,
          changedAt,
          ...(actor ? { actor } : {})
        });
      }
    } else if (typename === 'AddedToProjectV2Event') {
      const proj = record(ev?.project);
      if (str(proj?.id) === targetProjectId) {
        const at = str(ev?.createdAt);
        if (at && (!addedToProjectAt || at < addedToProjectAt)) addedToProjectAt = at;
      }
    } else if (typename === 'CrossReferencedEvent') {
      const pr = parseGraphqlPr(ev?.source);
      if (pr) prsByKey.set(`${pr.repo}#${pr.number}`, pr);
    } else if (typename === 'ConnectedEvent') {
      const pr = parseGraphqlPr(ev?.subject);
      if (pr) prsByKey.set(`${pr.repo}#${pr.number}`, pr);
    }
  }

  const closedByObj = record(issue.closedByPullRequestsReferences);
  for (const prNode of asArray(closedByObj?.nodes)) {
    const pr = parseGraphqlPr(prNode);
    if (pr) prsByKey.set(`${pr.repo}#${pr.number}`, pr);
  }

  transitions.sort((a, b) => a.changedAt.localeCompare(b.changedAt));
  for (let i = 0; i < transitions.length - 1; i += 1) {
    const startMs = Date.parse(transitions[i].changedAt);
    const endMs = Date.parse(transitions[i + 1].changedAt);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
      transitions[i].durationHours = Math.round(((endMs - startMs) / 3_600_000) * 10) / 10;
    }
  }

  const pullRequests = [...prsByKey.values()].sort((a, b) =>
    a.repo === b.repo ? a.number - b.number : a.repo.localeCompare(b.repo)
  );

  return {
    ...(projectItemId ? { projectItemId } : {}),
    issueNodeId,
    ref: { repo, number },
    url,
    title,
    state,
    createdAt,
    updatedAt: projectItemOverride?.updatedAt ?? updatedAt,
    assignees,
    ...(status ? { status } : {}),
    ...(statusOptionId ? { statusOptionId } : {}),
    ...(fixVersion ? { fixVersion } : {}),
    ...(addedToProjectAt ? { addedToProjectAt } : {}),
    transitions,
    pullRequests
  };
}

const PR_LIGHT_FRAGMENT = `
  id
  number
  title
  url
  state
  isDraft
  createdAt
  updatedAt
  mergedAt
  reviewDecision
  repository { nameWithOwner }
  author { login }
`;

const PR_CLOSING_FRAGMENT = `
  ${PR_LIGHT_FRAGMENT}
  commits(last: 1) {
    nodes {
      commit {
        statusCheckRollup { state }
      }
    }
  }
`;

const PR_REVIEW_QUEUE_FRAGMENT = `
  ${PR_LIGHT_FRAGMENT}
  reviewRequests(first: 10) {
    nodes {
      requestedReviewer {
        ... on User { login }
        ... on Team { slug name }
      }
    }
  }
`;

const PR_DETAIL_FRAGMENT = `
  ${PR_REVIEW_QUEUE_FRAGMENT}
  commits(last: 1) {
    nodes {
      commit {
        statusCheckRollup { state }
      }
    }
  }
`;

const CHECK_CONTEXTS = `
  pageInfo { hasNextPage endCursor }
  nodes {
    __typename
    ... on CheckRun { name status conclusion }
    ... on StatusContext { context state }
  }
`;

const PR_READINESS_FRAGMENT = `
  id
  number
  title
  url
  state
  isDraft
  createdAt
  updatedAt
  mergedAt
  reviewDecision
  mergeable
  mergeStateStatus
  baseRefName
  additions
  deletions
  autoMergeRequest { enabledAt }
  repository { nameWithOwner }
  author { login }
  reviewRequests(first: 10) {
    nodes {
      requestedReviewer {
        ... on User { login }
        ... on Team { slug name }
      }
    }
  }
  latestOpinionatedReviews(first: 10) {
    nodes {
      state
      submittedAt
      author { login }
    }
  }
  reviewThreads(first: 30) {
    nodes { isResolved }
  }
  commits(last: 1) {
    nodes {
      commit {
        id
        statusCheckRollup {
          state
          contexts(first: 100) { ${CHECK_CONTEXTS} }
        }
      }
    }
  }
`;

const PR_ACTIVITY_FIELDS = `
  number
  title
  url
  state
  isDraft
  createdAt
  mergedAt
  closedAt
  updatedAt
  repository { nameWithOwner }
  author { login }
  reviews(last: 10) {
    nodes {
      submittedAt
      author { login }
    }
  }
`;

const BACKLOG_FRAGMENT = `
  author { login } body parent { id } issueType { name }
  subIssuesSummary { total completed }
  labels(first: 100) { nodes { name } }
  comments(last: 4) { nodes { author { login } body } }
  closedByPullRequestsReferences(first: 10) { nodes {
    number state repository { nameWithOwner }
  } }
`;
function parseBacklog(issue: Record<string, unknown>, item: RawGitHubProjectItem, values: unknown[]): BacklogMeta {
  const nodes = (v: unknown) => asArray(record(v)?.nodes).map(record);
  const labels = (v: unknown) => nodes(v).map((n) => str(n?.name)?.toLowerCase() ?? '');
  const comments = nodes(issue.comments);
  const latest = comments.at(-1);
  const fields: Record<string, string> = {};
  for (const value of values) {
    const v = record(value);
    const name = str(record(v?.field)?.name);
    if (name) fields[name] = str(v?.name) ?? str(v?.text) ?? String(num(v?.number) ?? '');
  }
  const closingPrs: string[] = [],
    closingLinks: string[] = [];
  for (const p of nodes(issue.closedByPullRequestsReferences)) {
    const repo = normalizeGitHubRepo(str(record(p?.repository)?.nameWithOwner) ?? '');
    const number = num(p?.number);
    if (repo && number) {
      const key = formatGitHubIssueRef({ repo, number });
      closingLinks.push(key);
      if (p?.state === 'OPEN') closingPrs.push(key);
    }
  }
  const summary = record(issue.subIssuesSummary);
  return {
    id: item.issueNodeId,
    parent: str(record(issue.parent)?.id) ?? '',
    author: str(record(issue.author)?.login) ?? '',
    created: item.createdAt,
    type: str(record(issue.issueType)?.name) ?? '',
    childCount: num(summary?.total) ?? 0,
    closedChildren: num(summary?.completed) ?? 0,
    labels: labels(issue.labels),
    comment: str(latest?.body) ?? '',
    commenter: str(record(latest?.author)?.login) ?? '',
    recommendation:
      comments
        .reverse()
        .map((c) =>
          str(c?.body)
            ?.split('\n')
            .find((line) => line.includes('⭐'))
        )
        .find(Boolean)
        ?.slice(0, 180) ?? '',
    jira: `${item.title} ${str(issue.body) ?? ''}`.match(/\bSPINE-\d+\b/i)?.[0]?.toUpperCase() ?? '',
    fields,
    closingPrs,
    closingLinks
  };
}

const ISSUE_METADATA_FRAGMENT = `
  id
  number
  title
  url
  state
  createdAt
  updatedAt
  repository { nameWithOwner }
  assignees(first: 10) { nodes { login } }
`;

const PR_LABELS = `labels(first: 100) { nodes { name } pageInfo { hasNextPage } }`;

function linkedPrLabels(issue: Record<string, unknown>) {
  const result = new Map<string, 'paused' | 'enabled' | 'unknown'>();
  const events = asArray(record(issue.timelineItems)?.nodes);
  const references = events.map((entry) => {
    const event = record(entry);
    return event?.__typename === 'CrossReferencedEvent'
      ? event.source
      : event?.__typename === 'ConnectedEvent'
        ? event.subject
        : undefined;
  });
  for (const entry of [...references, ...asArray(record(issue.closedByPullRequestsReferences)?.nodes)]) {
    const pr = record(entry);
    const repo = normalizeGitHubRepo(str(record(pr?.repository)?.nameWithOwner) ?? '');
    const number = num(pr?.number);
    if (!repo || !number || pr?.state !== 'OPEN') continue;
    const labels = record(pr.labels);
    const paused = asArray(labels?.nodes).some((label) => str(record(label)?.name)?.toLowerCase() === 'fix-bot:paused');
    const known = Array.isArray(labels?.nodes) && record(labels?.pageInfo)?.hasNextPage === false;
    result.set(formatGitHubIssueRef({ repo, number }), paused ? 'paused' : known ? 'enabled' : 'unknown');
  }
  return result;
}

function issueHydrateFragment(backlog: boolean, includeLabels: boolean) {
  const labels = includeLabels ? PR_LABELS : '';
  return `
  id
  closedByPullRequestsReferences(first: ${backlog ? 10 : 5}) {
    nodes { ${PR_CLOSING_FRAGMENT} ${labels} }
  }
  timelineItems(
    last: 25
    itemTypes: [PROJECT_V2_ITEM_STATUS_CHANGED_EVENT, ADDED_TO_PROJECT_V2_EVENT, CROSS_REFERENCED_EVENT, CONNECTED_EVENT]
  ) {
    nodes {
      __typename
      ... on ProjectV2ItemStatusChangedEvent {
        createdAt
        previousStatus
        status
        actor { login }
        project { id }
      }
      ... on AddedToProjectV2Event {
        createdAt
        project { id }
      }
      ... on CrossReferencedEvent {
        source {
          ... on PullRequest { ${PR_LIGHT_FRAGMENT} ${labels} }
        }
      }
      ... on ConnectedEvent {
        subject {
          ... on PullRequest { ${PR_LIGHT_FRAGMENT} ${labels} }
        }
      }
    }
  }
`;
}

const ISSUE_DETAIL_FRAGMENT = `
  id
  number
  title
  url
  state
  createdAt
  updatedAt
  repository { nameWithOwner }
  assignees(first: 20) { nodes { login } }
  closedByPullRequestsReferences(first: 20) {
    nodes { ${PR_DETAIL_FRAGMENT} }
  }
  timelineItems(
    last: 50
    itemTypes: [PROJECT_V2_ITEM_STATUS_CHANGED_EVENT, ADDED_TO_PROJECT_V2_EVENT, CROSS_REFERENCED_EVENT, CONNECTED_EVENT]
  ) {
    nodes {
      __typename
      ... on ProjectV2ItemStatusChangedEvent {
        createdAt
        previousStatus
        status
        actor { login }
        project { id }
      }
      ... on AddedToProjectV2Event {
        createdAt
        project { id }
      }
      ... on CrossReferencedEvent {
        source {
          ... on PullRequest { ${PR_DETAIL_FRAGMENT} }
        }
      }
      ... on ConnectedEvent {
        subject {
          ... on PullRequest { ${PR_DETAIL_FRAGMENT} }
        }
      }
    }
  }
`;

const TRANSIENT_HTTP_STATUSES = new Set([502, 503, 504]);
const MAX_READ_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 150;
const PROJECT_ITEMS_METADATA_PAGE_SIZE = 100;
const MAX_PROJECT_ITEM_METADATA_PAGES = 5;
const HYDRATE_BATCH_SIZE = 20;

function extractIssueTimelineAndPrs(
  issue: Record<string, unknown>,
  targetProjectId: string,
  initialAddedAt?: string
): {
  addedToProjectAt?: string;
  transitions: GitHubStageTransition[];
  pullRequests: GitHubLinkedPullRequest[];
} {
  let addedToProjectAt = initialAddedAt;
  const transitions: GitHubStageTransition[] = [];
  const prsByKey = new Map<string, GitHubLinkedPullRequest>();

  const timelineObj = record(issue.timelineItems);
  for (const eventNode of asArray(timelineObj?.nodes)) {
    const ev = record(eventNode);
    const typename = str(ev?.__typename);
    if (typename === 'ProjectV2ItemStatusChangedEvent') {
      const proj = record(ev?.project);
      const projId = str(proj?.id);
      if (projId && projId !== targetProjectId) continue;
      const toStatus = str(ev?.status);
      const changedAt = str(ev?.createdAt);
      if (toStatus && changedAt) {
        const fromStatus = str(ev?.previousStatus);
        const actor = normalizeGitHubHandle(str(record(ev?.actor)?.login) ?? '');
        transitions.push({
          ...(fromStatus ? { fromStatus } : {}),
          toStatus,
          changedAt,
          ...(actor ? { actor } : {})
        });
      }
    } else if (typename === 'AddedToProjectV2Event') {
      const proj = record(ev?.project);
      if (str(proj?.id) === targetProjectId) {
        const at = str(ev?.createdAt);
        if (at && (!addedToProjectAt || at < addedToProjectAt)) addedToProjectAt = at;
      }
    } else if (typename === 'CrossReferencedEvent') {
      const pr = parseGraphqlPr(ev?.source);
      if (pr) prsByKey.set(`${pr.repo}#${pr.number}`, pr);
    } else if (typename === 'ConnectedEvent') {
      const pr = parseGraphqlPr(ev?.subject);
      if (pr) prsByKey.set(`${pr.repo}#${pr.number}`, pr);
    }
  }

  const closedByObj = record(issue.closedByPullRequestsReferences);
  for (const prNode of asArray(closedByObj?.nodes)) {
    const pr = parseGraphqlPr(prNode);
    if (pr) prsByKey.set(`${pr.repo}#${pr.number}`, pr);
  }

  transitions.sort((a, b) => a.changedAt.localeCompare(b.changedAt));
  for (let i = 0; i < transitions.length - 1; i += 1) {
    const startMs = Date.parse(transitions[i].changedAt);
    const endMs = Date.parse(transitions[i + 1].changedAt);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
      transitions[i].durationHours = Math.round(((endMs - startMs) / 3_600_000) * 10) / 10;
    }
  }

  const pullRequests = [...prsByKey.values()].sort((a, b) =>
    a.repo === b.repo ? a.number - b.number : a.repo.localeCompare(b.repo)
  );

  return { ...(addedToProjectAt ? { addedToProjectAt } : {}), transitions, pullRequests };
}

function extractPrActivityEvents(
  prNodes: readonly unknown[],
  handleSet: ReadonlySet<string>,
  sinceIso: string,
  untilIso: string
): RawGitHubPrActivity[] {
  const sinceMs = Date.parse(sinceIso);
  const untilMs = Date.parse(untilIso);
  const inRange = (iso?: string): boolean => {
    if (!iso) return false;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) && ms >= sinceMs && ms <= untilMs;
  };

  const eventsById = new Map<string, RawGitHubPrActivity>();
  const seenPrKeys = new Set<string>();
  for (const node of prNodes) {
    const pr = record(node);
    if (!pr) continue;
    const repo = normalizeGitHubRepo(str(record(pr.repository)?.nameWithOwner) ?? '');
    const number = num(pr.number);
    const title = str(pr.title);
    const url = str(pr.url);
    if (!repo || number === undefined || !title || !url) continue;
    const prKey = `${repo}#${number}`;
    if (seenPrKeys.has(prKey)) continue;
    seenPrKeys.add(prKey);

    const state = mapPrState(str(pr.state), pr.isDraft === true);
    const author = normalizeGitHubHandle(str(record(pr.author)?.login) ?? '');
    const createdAt = str(pr.createdAt);
    const mergedAt = str(pr.mergedAt);
    const closedAt = str(pr.closedAt);

    if (author && handleSet.has(author)) {
      if (createdAt && inRange(createdAt)) {
        const id = `pr-open:${repo}#${number}:${createdAt}`;
        eventsById.set(id, {
          id,
          actor: author,
          action: 'opened',
          repo,
          number,
          title,
          state,
          timestamp: createdAt,
          url
        });
      }
      if (mergedAt && inRange(mergedAt)) {
        const id = `pr-merge:${repo}#${number}:${mergedAt}`;
        eventsById.set(id, {
          id,
          actor: author,
          action: 'merged',
          repo,
          number,
          title,
          state,
          timestamp: mergedAt,
          url
        });
      } else if (closedAt && !mergedAt && inRange(closedAt)) {
        const id = `pr-close:${repo}#${number}:${closedAt}`;
        eventsById.set(id, {
          id,
          actor: author,
          action: 'closed',
          repo,
          number,
          title,
          state,
          timestamp: closedAt,
          url
        });
      }
    }

    for (const reviewNode of asArray(record(pr.reviews)?.nodes)) {
      const rev = record(reviewNode);
      const reviewer = normalizeGitHubHandle(str(record(rev?.author)?.login) ?? '');
      const submittedAt = str(rev?.submittedAt);
      if (reviewer && handleSet.has(reviewer) && submittedAt && inRange(submittedAt)) {
        const id = `pr-review:${repo}#${number}:${reviewer}:${submittedAt}`;
        eventsById.set(id, {
          id,
          actor: reviewer,
          action: 'reviewed',
          repo,
          number,
          title,
          state,
          timestamp: submittedAt,
          url
        });
      }
    }
  }
  return [...eventsById.values()];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractGraphqlOperation(query: string): { isMutation: boolean; name: string } {
  const match = /\b(query|mutation)\s+(\w+)/.exec(query);
  return {
    isMutation: match?.[1] === 'mutation' || /^\s*mutation\b/.test(query),
    name: match?.[2] ?? 'anonymous'
  };
}

async function mapConcurrent<T, R>(values: readonly T[], limit: number, visit: (value: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array<R>(values.length);
  let index = 0;
  const worker = async () => {
    while (index < values.length) {
      const current = index++;
      results[current] = await visit(values[current]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, worker));
  return results;
}

export class GitHubClient {
  private readonly config: GitHubConfiguration;
  private readonly fetcher: GitHubFetch;

  constructor(config: GitHubConfiguration, fetcher: GitHubFetch = nativeFetch) {
    this.config = config;
    this.fetcher = fetcher;
  }

  private headers(): Record<string, string> {
    return {
      authorization: `Bearer ${this.config.token}`,
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'Enzyme-WBS'
    };
  }

  private async graphql(query: string, variables: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const operation = extractGraphqlOperation(query);
    const maxAttempts = operation.isMutation ? 1 : MAX_READ_RETRIES + 1;
    let response: Response | undefined;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        response = await this.fetcher(`${this.config.apiUrl}/graphql`, {
          method: 'POST',
          headers: this.headers(),
          body: JSON.stringify({ query, variables })
        });
      } catch {
        if (attempt + 1 < maxAttempts) {
          await sleep(RETRY_BASE_DELAY_MS * (attempt + 1));
          continue;
        }
        throw new GitHubClientError('github-unavailable', 'Could not reach the GitHub API.');
      }
      if (TRANSIENT_HTTP_STATUSES.has(response.status) && attempt + 1 < maxAttempts) {
        await sleep(RETRY_BASE_DELAY_MS * (attempt + 1));
        continue;
      }
      break;
    }
    if (!response) throw new GitHubClientError('github-unavailable', 'Could not reach the GitHub API.');
    if (response.status === 401 || response.status === 403) {
      const remaining = response.headers.get('x-ratelimit-remaining');
      if (remaining === '0')
        throw new GitHubClientError('github-rate-limited', 'GitHub API rate limit exceeded.', response.status);
      throw new GitHubClientError(
        'github-auth-failed',
        'GitHub rejected the configured token or required permissions.',
        response.status
      );
    }
    if (!response.ok) {
      throw new GitHubClientError(
        'github-unavailable',
        `GitHub GraphQL (${operation.name}) failed with HTTP ${response.status}.`,
        response.status
      );
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new GitHubClientError('github-unavailable', 'GitHub returned malformed JSON.');
    }
    const body = record(payload);
    if (!body) throw new GitHubClientError('github-unavailable', 'GitHub returned an unexpected response.');
    const errors = asArray(body.errors);
    if (errors.length) {
      const first = record(errors[0]);
      const message = str(first?.message) ?? 'GitHub GraphQL error.';
      const type = str(first?.type) ?? '';
      if (type === 'NOT_FOUND' || /could not resolve/i.test(message))
        throw new GitHubClientError('github-not-found', message);
      if (type === 'FORBIDDEN' || /forbidden|permission|scope/i.test(message))
        throw new GitHubClientError('github-auth-failed', message);
      throw new GitHubClientError('github-mutation-failed', message);
    }
    const data = record(body.data);
    if (!data) throw new GitHubClientError('github-unavailable', 'GitHub response did not include data.');
    return data;
  }

  private async rest(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<unknown> {
    const maxAttempts = method === 'GET' ? MAX_READ_RETRIES + 1 : 1;
    let response: Response | undefined;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        response = await this.fetcher(`${this.config.apiUrl}${path}`, {
          method,
          headers: this.headers(),
          ...(body !== undefined ? { body: JSON.stringify(body) } : {})
        });
      } catch {
        if (attempt + 1 < maxAttempts) {
          await sleep(RETRY_BASE_DELAY_MS * (attempt + 1));
          continue;
        }
        throw new GitHubClientError('github-unavailable', 'Could not reach the GitHub API.');
      }
      if (TRANSIENT_HTTP_STATUSES.has(response.status) && attempt + 1 < maxAttempts) {
        await sleep(RETRY_BASE_DELAY_MS * (attempt + 1));
        continue;
      }
      break;
    }
    if (!response) throw new GitHubClientError('github-unavailable', 'Could not reach the GitHub API.');
    if (response.status === 401 || response.status === 403) {
      const remaining = response.headers.get('x-ratelimit-remaining');
      if (remaining === '0')
        throw new GitHubClientError('github-rate-limited', 'GitHub API rate limit exceeded.', response.status);
      throw new GitHubClientError(
        'github-auth-failed',
        'GitHub rejected the configured token or required permissions.',
        response.status
      );
    }
    if (response.status === 404) {
      throw new GitHubClientError('github-not-found', `GitHub resource not found (${path}).`, 404);
    }
    if (!response.ok) {
      let detail = `GitHub REST request failed with HTTP ${response.status}.`;
      try {
        const errBody = record(await response.json());
        if (typeof errBody?.message === 'string') detail = errBody.message;
      } catch {
        // ignore parse failure
      }
      throw new GitHubClientError(
        method === 'GET' ? 'github-unavailable' : 'github-mutation-failed',
        detail,
        response.status
      );
    }
    try {
      return await response.json();
    } catch {
      throw new GitHubClientError('github-unavailable', 'GitHub returned malformed JSON.');
    }
  }

  async listOrgProjects(org: string): Promise<{ projects: GitHubProjectSummary[]; repos: string[] }> {
    const data = await this.graphql(
      `
      query ListOrgProjects($org: String!) {
        organization(login: $org) {
          projectsV2(first: 50) {
            nodes { id number title url closed }
          }
          repositories(first: 100, orderBy: { field: UPDATED_AT, direction: DESC }) {
            nodes { nameWithOwner isArchived }
          }
        }
      }
      `,
      { org }
    );
    const orgNode = record(data.organization);
    if (!orgNode) throw new GitHubClientError('github-not-found', `GitHub organization “${org}” was not found.`);

    const projects: GitHubProjectSummary[] = [];
    for (const node of asArray(record(orgNode.projectsV2)?.nodes)) {
      const item = record(node);
      if (!item || item.closed === true) continue;
      const id = str(item.id);
      const number = num(item.number);
      const title = str(item.title);
      const url = str(item.url);
      if (id && number !== undefined && title && url) projects.push({ id, number, title, url });
    }

    const repos: string[] = [];
    for (const node of asArray(record(orgNode.repositories)?.nodes)) {
      const item = record(node);
      if (!item || item.isArchived === true) continue;
      const normalized = normalizeGitHubRepo(str(item.nameWithOwner) ?? '');
      if (normalized && !repos.includes(normalized)) repos.push(normalized);
    }
    repos.sort((a, b) => a.localeCompare(b));
    return { projects, repos };
  }

  async getProjectSchema(projectId: string): Promise<{
    statusField?: { id: string; name: string; options: GitHubSingleSelectOption[] };
    fields: GitHubProjectField[];
  }> {
    const data = await this.graphql(
      `
      query GetProjectSchema($projectId: ID!) {
        node(id: $projectId) {
          ... on ProjectV2 {
            id
            title
            fields(first: 50) {
              nodes {
                ... on ProjectV2Field {
                  id
                  name
                  dataType
                }
                ... on ProjectV2SingleSelectField {
                  id
                  name
                  dataType
                  options { id name color }
                }
              }
            }
          }
        }
      }
      `,
      { projectId }
    );
    const projectNode = record(data.node);
    if (!projectNode || !str(projectNode.id))
      throw new GitHubClientError('github-not-found', `GitHub Project “${projectId}” was not found.`);

    const fields: GitHubProjectField[] = [];
    let statusField: { id: string; name: string; options: GitHubSingleSelectOption[] } | undefined;

    for (const node of asArray(record(projectNode.fields)?.nodes)) {
      const field = record(node);
      const id = str(field?.id);
      const name = str(field?.name);
      const rawType = (str(field?.dataType) ?? '').toUpperCase();
      if (!id || !name) continue;
      const dataType: GitHubProjectField['dataType'] =
        rawType === 'SINGLE_SELECT' ? 'single-select' : rawType === 'TEXT' ? 'text' : 'other';
      const options: GitHubSingleSelectOption[] = [];
      for (const optNode of asArray(field?.options)) {
        const opt = record(optNode);
        const optId = str(opt?.id);
        const optName = str(opt?.name);
        if (optId && optName) {
          const color = str(opt?.color);
          options.push({ id: optId, name: optName, ...(color ? { color } : {}) });
        }
      }
      fields.push({ id, name, dataType, ...(dataType === 'single-select' ? { options } : {}) });
      if (name === 'Status' && dataType === 'single-select') {
        statusField = { id, name, options };
      }
    }
    return { ...(statusField ? { statusField } : {}), fields };
  }

  async backlogContext(repo: string) {
    const [owner, name] = repo.split('/');
    const data = await this.graphql(
      `query BacklogContext($owner:String!,$name:String!){viewer{login} repository(owner:$owner,name:$name){milestones(first:100,states:[OPEN]){nodes{title dueOn}}}}`,
      { owner, name }
    );
    const dates: Record<string, string> = {};
    for (const entry of asArray(record(record(data.repository)?.milestones)?.nodes)) {
      const m = record(entry);
      const title = str(m?.title),
        date = str(m?.dueOn);
      if (title && date) dates[title] = date;
    }
    return { viewer: str(record(data.viewer)?.login)?.toLowerCase() ?? '', dates };
  }
  async attachSubIssue(issueId: string, subIssueId: string) {
    await this.graphql(
      `mutation AttachSubIssue($issueId:ID!,$subIssueId:ID!){ addSubIssue(input:{issueId:$issueId,subIssueId:$subIssueId}){issue{id}} }`,
      { issueId, subIssueId }
    );
  }
  async comment(ref: GitHubIssueReference, body: string) {
    await this.rest('POST', `/repos/${ref.repo}/issues/${ref.number}/comments`, { body });
  }
  async setLabel(ref: GitHubIssueReference, label: 'blocked' | 'fix-bot:paused', enabled: boolean) {
    const path = `/repos/${ref.repo}/issues/${ref.number}/labels`;
    if (enabled) await this.rest('POST', path, { labels: [label] });
    else await this.rest('DELETE', `${path}/${encodeURIComponent(label)}`);
  }
  async closeEpic(ref: GitHubIssueReference) {
    await this.rest('PATCH', `/repos/${ref.repo}/issues/${ref.number}`, { state: 'closed', state_reason: 'completed' });
  }

  /** Phase 1: fetch lightweight Project v2 metadata without timeline/PR fan-out. */
  async listProjectItemsMetadata(
    projectId: string,
    fixVersionFieldId: string,
    backlog = false
  ): Promise<RawGitHubProjectItem[]> {
    const items: RawGitHubProjectItem[] = [];
    let cursor: string | null = null;

    for (let page = 0; page < MAX_PROJECT_ITEM_METADATA_PAGES; page += 1) {
      const data = await this.graphql(
        `
        query ListProjectItemsMetadata($projectId: ID!, $first: Int!, $after: String) {
          node(id: $projectId) {
            ... on ProjectV2 {
              items(first: $first, after: $after) {
                pageInfo {
                  hasNextPage
                  endCursor
                }
                nodes {
                  id
                  createdAt
                  updatedAt
                  fieldValues(first: ${backlog ? 50 : 20}) {
                    nodes {
                      ${backlog ? '... on ProjectV2ItemFieldNumberValue { number field { ... on ProjectV2FieldCommon { id name } } }' : ''}
                      ... on ProjectV2ItemFieldSingleSelectValue {
                        name
                        optionId
                        field { ... on ProjectV2FieldCommon { id name } }
                      }
                      ... on ProjectV2ItemFieldTextValue {
                        text
                        field { ... on ProjectV2FieldCommon { id name } }
                      }
                    }
                  }
                  content {
                    ... on Issue { ${ISSUE_METADATA_FRAGMENT} ${backlog ? BACKLOG_FRAGMENT : ''} }
                  }
                }
              }
            }
          }
        }
        `,
        { projectId, first: PROJECT_ITEMS_METADATA_PAGE_SIZE, after: cursor }
      );
      const projectNode = record(data.node);
      if (!projectNode) {
        if (page === 0) throw new GitHubClientError('github-not-found', `GitHub Project “${projectId}” was not found.`);
        break;
      }

      const itemsConnection = record(projectNode.items);
      for (const node of asArray(itemsConnection?.nodes)) {
        const pi = record(node);
        const piId = str(pi?.id);
        if (!pi || !piId) continue;
        const parsed = parseIssueDetails(pi.content, projectId, fixVersionFieldId, {
          projectItemId: piId,
          createdAt: str(pi.createdAt),
          updatedAt: str(pi.updatedAt),
          fieldValueNodes: asArray(record(pi.fieldValues)?.nodes)
        });
        if (parsed) {
          const issue = record(pi.content);
          if (backlog && issue) parsed.backlog = parseBacklog(issue, parsed, asArray(record(pi.fieldValues)?.nodes));
          items.push(parsed);
        }
      }

      const pageInfo = record(itemsConnection?.pageInfo);
      const hasNextPage = pageInfo?.hasNextPage === true;
      const endCursor = str(pageInfo?.endCursor);
      if (backlog && hasNextPage && (!endCursor || page + 1 === MAX_PROJECT_ITEM_METADATA_PAGES))
        throw new GitHubClientError(
          'github-unavailable',
          'Backlog exceeds the board page limit. Cannot compute complete rollups.'
        );
      if (!hasNextPage || !endCursor) break;
      cursor = endCursor;
    }

    return items;
  }

  /** Phase 2: hydrate stage transitions and linked PRs for only the selected issues via batched nodes(ids). */
  async hydrateProjectItems(
    projectId: string,
    items: readonly RawGitHubProjectItem[]
  ): Promise<RawGitHubProjectItem[]> {
    if (!items.length) return [];
    const uniqueIds = [...new Set(items.map((item) => item.issueNodeId))];
    const chunks: string[][] = [];
    for (let i = 0; i < uniqueIds.length; i += HYDRATE_BATCH_SIZE) {
      chunks.push(uniqueIds.slice(i, i + HYDRATE_BATCH_SIZE));
    }

    const fragment = issueHydrateFragment(
      items.some((item) => !!item.backlog),
      items.some((item) => item.backlog && item.state === 'open')
    );
    const hydratedById = new Map<string, Record<string, unknown>>();
    const batchResults = await mapConcurrent(chunks, 3, async (ids) => {
      const data = await this.graphql(
        `
        query HydrateProjectIssues($ids: [ID!]!) {
          nodes(ids: $ids) {
            ... on Issue { ${fragment} }
          }
        }
        `,
        { ids }
      );
      return asArray(data.nodes);
    });

    for (const nodes of batchResults) {
      for (const node of nodes) {
        const issue = record(node);
        const id = str(issue?.id);
        if (issue && id) hydratedById.set(id, issue);
      }
    }

    return items.map((item) => {
      const detail = hydratedById.get(item.issueNodeId);
      if (!detail) return item;
      const enriched = extractIssueTimelineAndPrs(detail, projectId, item.addedToProjectAt);
      return {
        ...item,
        ...(enriched.addedToProjectAt ? { addedToProjectAt: enriched.addedToProjectAt } : {}),
        transitions: enriched.transitions,
        ...(item.backlog ? { linkedPrLabels: linkedPrLabels(detail) } : {}),
        pullRequests: enriched.pullRequests
      };
    });
  }

  /** Batch-hydrate merge-readiness metadata for unique PullRequest node IDs without timelineItems multiplication. */
  async hydratePullRequests(prNodeIds: readonly string[]): Promise<GitHubLinkedPullRequest[]> {
    const uniqueIds = [...new Set(prNodeIds.filter((id) => Boolean(id)))];
    if (!uniqueIds.length) return [];
    const chunks: string[][] = [];
    for (let i = 0; i < uniqueIds.length; i += HYDRATE_BATCH_SIZE) {
      chunks.push(uniqueIds.slice(i, i + HYDRATE_BATCH_SIZE));
    }

    const batchResults = await mapConcurrent(chunks, 3, async (ids) => {
      const data = await this.graphql(
        `
        query HydratePullRequests($ids: [ID!]!) {
          nodes(ids: $ids) {
            ... on PullRequest { ${PR_READINESS_FRAGMENT} }
          }
        }
        `,
        { ids }
      );
      return asArray(data.nodes);
    });

    const hydrated = await mapConcurrent(batchResults.flat(), 3, async (node) => {
      const pr = parseGraphqlPr(node);
      if (!pr?.checksIncomplete) return pr;
      const commit = headCommit(record(node) ?? {});
      const commitId = str(commit?.id);
      if (!commitId) return pr;
      // Page by immutable commit, not PR: a push during pagination must not mix two runs.
      let page = record(record(record(commit?.statusCheckRollup)?.contexts)?.pageInfo);
      const seen = new Set<string>();
      const checks = pr.checks ?? [];
      while (page?.hasNextPage === true) {
        const after = str(page.endCursor);
        if (!after || seen.has(after)) return pr;
        seen.add(after);
        try {
          const data = await this.graphql(
            `query PullRequestChecks($commitId: ID!, $after: String!) {
            node(id:$commitId) { ... on Commit { statusCheckRollup { contexts(first:100, after:$after) { ${CHECK_CONTEXTS} } } } }
          }`,
            { commitId, after }
          );
          const contexts = record(record(record(data.node)?.statusCheckRollup)?.contexts);
          page = record(contexts?.pageInfo);
          if (!page || !Array.isArray(contexts?.nodes)) return pr;
          checks.push(...parseChecks(contexts));
        } catch (error) {
          // A secondary page failure must not break the entire execution snapshot.
          if (error instanceof GitHubClientError) return pr;
          throw error;
        }
      }
      delete pr.checksIncomplete;
      return { ...pr, checks, checkSummary: summarizeChecks(checks) };
    });
    return hydrated.filter((pr): pr is GitHubLinkedPullRequest => pr !== undefined);
  }

  async listProjectItems(
    projectId: string,
    fixVersionFieldId: string,
    options?: { filterForDetails?: (item: RawGitHubProjectItem) => boolean }
  ): Promise<RawGitHubProjectItem[]> {
    const metadata = await this.listProjectItemsMetadata(projectId, fixVersionFieldId);
    if (!options?.filterForDetails) return this.hydrateProjectItems(projectId, metadata);
    const toHydrate = metadata.filter(options.filterForDetails);
    const hydrated = await this.hydrateProjectItems(projectId, toHydrate);
    const hydratedById = new Map(hydrated.map((entry) => [entry.issueNodeId, entry]));
    return metadata.map((entry) => hydratedById.get(entry.issueNodeId) ?? entry);
  }

  async getIssueByRef(
    ref: GitHubIssueReference,
    targetProjectId: string,
    fixVersionFieldId: string
  ): Promise<RawGitHubProjectItem> {
    const [owner, name] = ref.repo.split('/');
    if (!owner || !name) throw new GitHubClientError('github-not-found', `Invalid repo ${ref.repo}.`);
    const data = await this.graphql(
      `
      query GetIssueByRef($owner: String!, $name: String!, $number: Int!) {
        repository(owner: $owner, name: $name) {
          issue(number: $number) {
            ${ISSUE_DETAIL_FRAGMENT}
            projectItems(first: 10) {
              nodes {
                id
                createdAt
                updatedAt
                project { id }
                fieldValues(first: 20) {
                  nodes {
                    ... on ProjectV2ItemFieldSingleSelectValue {
                      name
                      optionId
                      field { ... on ProjectV2FieldCommon { id name } }
                    }
                    ... on ProjectV2ItemFieldTextValue {
                      text
                      field { ... on ProjectV2FieldCommon { id name } }
                    }
                  }
                }
              }
            }
          }
        }
      }
      `,
      { owner, name, number: ref.number }
    );
    const issue = record(record(data.repository)?.issue);
    const parsed = parseIssueDetails(issue, targetProjectId, fixVersionFieldId);
    if (!parsed) {
      throw new GitHubClientError(
        'github-not-found',
        `GitHub issue ${formatGitHubIssueRef(ref)} was not found or is not accessible.`
      );
    }
    return parsed;
  }

  async listOpenTrackingRepoIssues(repo: string): Promise<RawGitHubOpenIssue[]> {
    const [owner, name] = repo.split('/');
    if (!owner || !name) return [];
    const payload = await this.rest(
      'GET',
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues?state=open&per_page=100`
    );
    const issues: RawGitHubOpenIssue[] = [];
    for (const entry of asArray(payload)) {
      const obj = record(entry);
      if (!obj || obj.pull_request !== undefined) continue;
      const nodeId = str(obj.node_id);
      const number = num(obj.number);
      const title = str(obj.title);
      const url = str(obj.html_url);
      if (!nodeId || number === undefined || !title || !url) continue;
      const assignees: string[] = [];
      for (const assignee of asArray(obj.assignees)) {
        const login = normalizeGitHubHandle(str(record(assignee)?.login) ?? '');
        if (login && !assignees.includes(login)) assignees.push(login);
      }
      issues.push({
        nodeId,
        ref: { repo: repo.toLowerCase(), number },
        url,
        title,
        state: 'open',
        createdAt: str(obj.created_at) ?? new Date(0).toISOString(),
        updatedAt: str(obj.updated_at) ?? str(obj.created_at) ?? new Date(0).toISOString(),
        assignees
      });
    }
    return issues;
  }

  async createIssue(
    repo: string,
    input: { title: string; body?: string; assignees?: string[] }
  ): Promise<RawGitHubOpenIssue> {
    const [owner, name] = repo.split('/');
    if (!owner || !name) throw new GitHubClientError('github-mutation-failed', `Invalid repository ${repo}.`);
    const payload = await this.rest('POST', `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues`, {
      title: input.title,
      ...(input.body ? { body: input.body } : {}),
      ...(input.assignees?.length ? { assignees: input.assignees } : {})
    });
    const obj = record(payload);
    const nodeId = str(obj?.node_id);
    const number = num(obj?.number);
    const title = str(obj?.title);
    const url = str(obj?.html_url);
    if (!nodeId || number === undefined || !title || !url) {
      throw new GitHubClientError('github-mutation-failed', 'GitHub returned an incomplete created issue.');
    }
    const assignees: string[] = [];
    for (const assignee of asArray(obj?.assignees)) {
      const login = normalizeGitHubHandle(str(record(assignee)?.login) ?? '');
      if (login && !assignees.includes(login)) assignees.push(login);
    }
    return {
      nodeId,
      ref: { repo: repo.toLowerCase(), number },
      url,
      title,
      state: 'open',
      createdAt: str(obj?.created_at) ?? new Date().toISOString(),
      updatedAt: str(obj?.updated_at) ?? new Date().toISOString(),
      assignees
    };
  }

  async addIssueToProject(projectId: string, contentId: string): Promise<string> {
    const data = await this.graphql(
      `
      mutation AddIssueToProject($projectId: ID!, $contentId: ID!) {
        addProjectV2ItemById(input: { projectId: $projectId, contentId: $contentId }) {
          item { id }
        }
      }
      `,
      { projectId, contentId }
    );
    const itemId = str(record(record(data.addProjectV2ItemById)?.item)?.id);
    if (!itemId) throw new GitHubClientError('github-mutation-failed', 'Could not add issue to GitHub Project.');
    return itemId;
  }

  async updateProjectFieldValue(
    projectId: string,
    itemId: string,
    fieldId: string,
    fieldType: GitHubFixVersionFieldType,
    value: string | null
  ): Promise<void> {
    if (value === null || !value.trim()) {
      await this.graphql(
        `
        mutation ClearProjectField($projectId: ID!, $itemId: ID!, $fieldId: ID!) {
          clearProjectV2ItemFieldValue(input: { projectId: $projectId, itemId: $itemId, fieldId: $fieldId }) {
            projectV2Item { id }
          }
        }
        `,
        { projectId, itemId, fieldId }
      );
      return;
    }
    if (fieldType === 'single-select') {
      await this.graphql(
        `
        mutation UpdateSingleSelectField($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) {
          updateProjectV2ItemFieldValue(
            input: { projectId: $projectId, itemId: $itemId, fieldId: $fieldId, value: { singleSelectOptionId: $optionId } }
          ) {
            projectV2Item { id }
          }
        }
        `,
        { projectId, itemId, fieldId, optionId: value }
      );
    } else {
      await this.graphql(
        `
        mutation UpdateTextField($projectId: ID!, $itemId: ID!, $fieldId: ID!, $text: String!) {
          updateProjectV2ItemFieldValue(
            input: { projectId: $projectId, itemId: $itemId, fieldId: $fieldId, value: { text: $text } }
          ) {
            projectV2Item { id }
          }
        }
        `,
        { projectId, itemId, fieldId, text: value }
      );
    }
  }

  async updateIssueAssignees(repo: string, number: number, assignees: string[]): Promise<string[]> {
    const [owner, name] = repo.split('/');
    if (!owner || !name) throw new GitHubClientError('github-mutation-failed', `Invalid repository ${repo}.`);
    const payload = await this.rest(
      'PATCH',
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues/${number}`,
      { assignees }
    );
    const obj = record(payload);
    const updated: string[] = [];
    for (const assignee of asArray(obj?.assignees)) {
      const login = normalizeGitHubHandle(str(record(assignee)?.login) ?? '');
      if (login && !updated.includes(login)) updated.push(login);
    }
    return updated;
  }

  async listOrgOpenPullRequests(org: string, handles?: readonly string[]): Promise<GitHubLinkedPullRequest[]> {
    const uniqueHandles = handles
      ? [...new Set(handles.map((handle) => handle.toLowerCase()).filter(Boolean))]
      : undefined;
    if (uniqueHandles && uniqueHandles.length === 0) return [];

    const queryDoc = `
      query ListOrgOpenPRs($query: String!, $first: Int!) {
        search(query: $query, type: ISSUE, first: $first) {
          nodes {
            ... on PullRequest { ${PR_REVIEW_QUEUE_FRAGMENT} }
          }
        }
      }
    `;

    const prsByKey = new Map<string, GitHubLinkedPullRequest>();

    if (uniqueHandles) {
      const batches = await mapConcurrent(uniqueHandles, 3, async (handle) => {
        const data = await this.graphql(queryDoc, {
          query: `org:${org} is:pr is:open review-requested:${handle}`,
          first: 30
        });
        return { handle, nodes: asArray(record(data.search)?.nodes) };
      });
      for (const { handle, nodes } of batches) {
        for (const node of nodes) {
          const pr = parseGraphqlPr(node);
          if (!pr) continue;
          const key = `${pr.repo}#${pr.number}`;
          const existing = prsByKey.get(key);
          if (existing) {
            if (!existing.requestedReviewers.includes(handle)) existing.requestedReviewers.push(handle);
          } else {
            if (!pr.requestedReviewers.includes(handle)) pr.requestedReviewers.push(handle);
            prsByKey.set(key, pr);
          }
        }
      }
      return [...prsByKey.values()];
    }

    const data = await this.graphql(queryDoc, { query: `org:${org} is:pr is:open`, first: 50 });
    for (const node of asArray(record(data.search)?.nodes)) {
      const pr = parseGraphqlPr(node);
      if (pr) prsByKey.set(`${pr.repo}#${pr.number}`, pr);
    }
    return [...prsByKey.values()];
  }

  /** Direct per-repository open PR lookup (avoids GitHub Search API rate limits when activeRepos are configured). */
  async listRepoOpenPullRequests(repos: readonly string[]): Promise<GitHubLinkedPullRequest[]> {
    const uniqueRepos = [...new Set(repos.map((r) => normalizeGitHubRepo(r)).filter((r): r is string => Boolean(r)))];
    if (!uniqueRepos.length) return [];

    const queryDoc = `
      query ListRepoOpenPRs($owner: String!, $name: String!) {
        repository(owner: $owner, name: $name) {
          pullRequests(states: [OPEN], first: 50, orderBy: { field: UPDATED_AT, direction: DESC }) {
            nodes { ${PR_REVIEW_QUEUE_FRAGMENT} }
          }
        }
      }
    `;

    const batches = await mapConcurrent(uniqueRepos, 4, async (repo) => {
      const [owner, name] = repo.split('/');
      if (!owner || !name) return [];
      try {
        const data = await this.graphql(queryDoc, { owner, name });
        return asArray(record(record(data.repository)?.pullRequests)?.nodes);
      } catch (error) {
        if (error instanceof GitHubClientError && error.code === 'github-not-found') return [];
        throw error;
      }
    });

    const prsByKey = new Map<string, GitHubLinkedPullRequest>();
    for (const nodes of batches) {
      for (const node of nodes) {
        const pr = parseGraphqlPr(node);
        if (pr) prsByKey.set(`${pr.repo}#${pr.number}`, pr);
      }
    }
    return [...prsByKey.values()];
  }

  /** Direct per-repository PR activity lookup (avoids Search API rate limits when activeRepos are configured). */
  async listRepoPrActivity(
    repos: readonly string[],
    handles: readonly string[],
    sinceIso: string,
    untilIso: string
  ): Promise<RawGitHubPrActivity[]> {
    const uniqueRepos = [...new Set(repos.map((r) => normalizeGitHubRepo(r)).filter((r): r is string => Boolean(r)))];
    const uniqueHandles = [...new Set(handles.map((handle) => handle.toLowerCase()).filter(Boolean))];
    if (!uniqueRepos.length || !uniqueHandles.length) return [];
    const handleSet = new Set(uniqueHandles);

    const queryDoc = `
      query ListRepoRecentPRs($owner: String!, $name: String!) {
        repository(owner: $owner, name: $name) {
          pullRequests(first: 40, orderBy: { field: UPDATED_AT, direction: DESC }) {
            nodes { ${PR_ACTIVITY_FIELDS} }
          }
        }
      }
    `;

    const batches = await mapConcurrent(uniqueRepos, 4, async (repo) => {
      const [owner, name] = repo.split('/');
      if (!owner || !name) return [];
      try {
        const data = await this.graphql(queryDoc, { owner, name });
        return asArray(record(record(data.repository)?.pullRequests)?.nodes);
      } catch (error) {
        if (error instanceof GitHubClientError && error.code === 'github-not-found') return [];
        throw error;
      }
    });

    return extractPrActivityEvents(batches.flat(), handleSet, sinceIso, untilIso);
  }

  /**
   * Direct per-repository push & commit activity for mapped handles across private and public repos.
   * Uses /repos/{owner}/{repo}/events (captures feature-branch pushes in private repos for all collaborators)
   * and supplements with /repos/{owner}/{repo}/commits for older windows or pushes without inline commits.
   */
  async listRepoCommitActivity(
    repos: readonly string[],
    handles: readonly string[],
    sinceIso: string,
    untilIso: string
  ): Promise<RawGitHubPushEvent[]> {
    const uniqueRepos = [...new Set(repos.map((r) => normalizeGitHubRepo(r)).filter((r): r is string => Boolean(r)))];
    const uniqueHandles = [...new Set(handles.map((handle) => handle.toLowerCase()).filter(Boolean))];
    if (!uniqueRepos.length || !uniqueHandles.length) return [];
    const handleSet = new Set(uniqueHandles);
    const sinceMs = Date.parse(sinceIso);
    const untilMs = Date.parse(untilIso);

    const grouped = new Map<string, RawGitHubPushEvent>();
    const seenShas = new Set<string>();

    await mapConcurrent(uniqueRepos, 4, async (repo) => {
      const [owner, name] = repo.split('/');
      if (!owner || !name) return;

      // 1) Repo events: captures feature-branch & default-branch pushes in private repos for all teammates.
      try {
        const eventsPayload = await this.rest(
          'GET',
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/events?per_page=100`
        );
        for (const entry of asArray(eventsPayload)) {
          const ev = record(entry);
          if (!ev || str(ev.type) !== 'PushEvent') continue;
          const actor = normalizeGitHubHandle(str(record(ev.actor)?.login) ?? '');
          if (!actor || !handleSet.has(actor)) continue;
          const timestamp = str(ev.created_at);
          if (!timestamp) continue;
          const ms = Date.parse(timestamp);
          if (!Number.isFinite(ms) || ms < sinceMs || ms > untilMs) continue;
          const evPayload = record(ev.payload);
          const ref = str(evPayload?.ref) ?? 'refs/heads/main';
          const branch = ref.replace(/^refs\/heads\//, '');
          const commits = asArray(evPayload?.commits);
          const count = num(evPayload?.size) ?? commits.length;
          if (count <= 0) continue;
          const headSha = str(evPayload?.head);
          if (headSha) seenShas.add(headSha);
          for (const commitNode of commits) {
            const sha = str(record(commitNode)?.sha);
            if (sha) seenShas.add(sha);
          }
          const lastCommit = record(commits[commits.length - 1]);
          const latestMessage = (str(lastCommit?.message) ?? 'Pushed commits').split('\n')[0] ?? 'Pushed commits';
          const url = headSha
            ? `https://github.com/${repo}/commit/${headSha}`
            : `https://github.com/${repo}/tree/${encodeURIComponent(branch)}`;
          const key = `${actor}:${repo}:${branch}`;
          const existing = grouped.get(key);
          if (!existing) {
            grouped.set(key, {
              id: `push:${key}:${timestamp}`,
              actor,
              repo,
              branch,
              commitCount: count,
              latestMessage,
              timestamp,
              url
            });
          } else {
            existing.commitCount += count;
            if (timestamp > existing.timestamp) {
              existing.timestamp = timestamp;
              existing.latestMessage = latestMessage;
              existing.url = url;
            }
          }
        }
      } catch {
        // Repo events unavailable; fall through to commits API below.
      }

      // 2) Repo commits API: covers private repos and longer time ranges (>recent events buffer).
      try {
        const commitsPayload = await this.rest(
          'GET',
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/commits?since=${encodeURIComponent(sinceIso)}&until=${encodeURIComponent(untilIso)}&per_page=100`
        );
        for (const entry of asArray(commitsPayload)) {
          const item = record(entry);
          const sha = str(item?.sha);
          if (!item || (sha && seenShas.has(sha))) continue;
          const actor = normalizeGitHubHandle(str(record(item.author)?.login) ?? '');
          if (!actor || !handleSet.has(actor)) continue;
          const commitObj = record(item.commit);
          const timestamp = str(record(commitObj?.committer)?.date) ?? str(record(commitObj?.author)?.date);
          if (!timestamp) continue;
          const ms = Date.parse(timestamp);
          if (!Number.isFinite(ms) || ms < sinceMs || ms > untilMs) continue;
          const message = (str(commitObj?.message) ?? 'Committed changes').split('\n')[0] ?? 'Committed changes';
          const url =
            str(item.html_url) ?? (sha ? `https://github.com/${repo}/commit/${sha}` : `https://github.com/${repo}`);
          if (sha) seenShas.add(sha);
          const key = `${actor}:${repo}:default`;
          const existing = grouped.get(key);
          if (!existing) {
            grouped.set(key, {
              id: `commit:${key}:${timestamp}`,
              actor,
              repo,
              branch: 'default',
              commitCount: 1,
              latestMessage: message,
              timestamp,
              url
            });
          } else {
            existing.commitCount += 1;
            if (timestamp > existing.timestamp) {
              existing.timestamp = timestamp;
              existing.latestMessage = message;
              existing.url = url;
            }
          }
        }
      } catch {
        // Ignore empty/inaccessible repo commit listing so remaining repos still load.
      }
    });

    return [...grouped.values()];
  }

  async listOrgPrActivity(
    org: string,
    handles: string[],
    sinceIso: string,
    untilIso: string
  ): Promise<RawGitHubPrActivity[]> {
    const uniqueHandles = [...new Set(handles.map((handle) => handle.toLowerCase()).filter(Boolean))];
    if (!uniqueHandles.length) return [];
    const sinceDate = sinceIso.slice(0, 10);
    const handleSet = new Set(uniqueHandles);

    const queryDoc = `
      query ListOrgRecentPRs($query: String!) {
        search(query: $query, type: ISSUE, first: 30) {
          nodes {
            ... on PullRequest { ${PR_ACTIVITY_FIELDS} }
          }
        }
      }
    `;

    const batches = await mapConcurrent(uniqueHandles, 3, async (handle) => {
      const data = await this.graphql(queryDoc, {
        query: `org:${org} is:pr involves:${handle} updated:>=${sinceDate}`
      });
      return asArray(record(data.search)?.nodes);
    });

    return extractPrActivityEvents(batches.flat(), handleSet, sinceIso, untilIso);
  }

  async listUserOrgPushEvents(
    handle: string,
    org: string,
    sinceIso: string,
    untilIso: string
  ): Promise<RawGitHubPushEvent[]> {
    const payload = await this.rest('GET', `/users/${encodeURIComponent(handle)}/events?per_page=100`);
    const orgPrefix = `${org.toLowerCase()}/`;
    const sinceMs = Date.parse(sinceIso);
    const untilMs = Date.parse(untilIso);
    const grouped = new Map<string, RawGitHubPushEvent>();

    for (const entry of asArray(payload)) {
      const ev = record(entry);
      if (!ev || str(ev.type) !== 'PushEvent') continue;
      const timestamp = str(ev.created_at);
      if (!timestamp) continue;
      const ms = Date.parse(timestamp);
      if (!Number.isFinite(ms) || ms < sinceMs || ms > untilMs) continue;
      const repo = normalizeGitHubRepo(str(record(ev.repo)?.name) ?? '');
      if (!repo || !repo.startsWith(orgPrefix)) continue;
      const evPayload = record(ev.payload);
      const ref = str(evPayload?.ref) ?? 'refs/heads/main';
      const branch = ref.replace(/^refs\/heads\//, '');
      const commits = asArray(evPayload?.commits);
      const count = num(evPayload?.size) ?? commits.length;
      if (count <= 0) continue;
      const lastCommit = record(commits[commits.length - 1]);
      const latestMessage = (str(lastCommit?.message) ?? 'Pushed commits').split('\n')[0] ?? 'Pushed commits';
      const headSha = str(evPayload?.head);
      const url = headSha
        ? `https://github.com/${repo}/commit/${headSha}`
        : `https://github.com/${repo}/tree/${encodeURIComponent(branch)}`;
      const key = `${handle.toLowerCase()}:${repo}:${branch}`;
      const existing = grouped.get(key);
      if (!existing) {
        grouped.set(key, {
          id: `push:${key}:${timestamp}`,
          actor: handle.toLowerCase(),
          repo,
          branch,
          commitCount: count,
          latestMessage,
          timestamp,
          url
        });
      } else {
        existing.commitCount += count;
        if (timestamp > existing.timestamp) {
          existing.timestamp = timestamp;
          existing.latestMessage = latestMessage;
          existing.url = url;
        }
      }
    }
    return [...grouped.values()];
  }
}
