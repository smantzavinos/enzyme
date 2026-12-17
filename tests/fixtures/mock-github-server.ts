import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export interface MockPrCheckContext {
  name: string;
  status?: 'COMPLETED' | 'IN_PROGRESS' | 'QUEUED';
  conclusion?: 'SUCCESS' | 'FAILURE' | 'NEUTRAL' | 'SKIPPED' | null;
}

export interface MockPrRecord {
  nodeId?: string;
  referenceOnly?: boolean;
  labels?: string[];
  comments?: string[];
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string;
  state: 'OPEN' | 'MERGED' | 'CLOSED';
  isDraft: boolean;
  reviewDecision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null;
  checkState: 'SUCCESS' | 'FAILURE' | 'PENDING' | null;
  checkContexts?: MockPrCheckContext[];
  requestedReviewers: string[];
  requestedTeams?: string[];
  mergeable?: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  mergeStateStatus?: 'CLEAN' | 'BLOCKED' | 'BEHIND' | 'DIRTY' | 'UNSTABLE' | 'DRAFT' | 'HAS_HOOKS' | 'UNKNOWN';
  unresolvedThreadCount?: number;
  autoMergeEnabled?: boolean;
  baseRefName?: string;
  additions?: number;
  deletions?: number;
  createdAt: string;
  mergedAt?: string;
  closedAt?: string;
  updatedAt: string;
  reviews: {
    author: string;
    state?: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED';
    submittedAt: string;
  }[];
}

export interface MockTransition {
  createdAt: string;
  previousStatus?: string;
  status: string;
  actor: string;
  projectId: string;
}

export interface MockIssueRecord {
  fields?: Record<string, string>;
  parentId?: string;
  labels?: string[];
  comments?: string[];
  nodeId: string;
  repo: string;
  number: number;
  title: string;
  body?: string;
  url: string;
  state: 'OPEN' | 'CLOSED';
  createdAt: string;
  updatedAt: string;
  assignees: string[];
  projectItemId?: string;
  addedToProjectAt?: string;
  statusOptionId?: string;
  fixVersionOptionId?: string;
  fixVersionText?: string;
  transitions: MockTransition[];
  pullRequests: MockPrRecord[];
}

export interface MockPushEvent {
  id: string;
  actor: string;
  repo: string;
  ref: string;
  head: string;
  size: number;
  commits: { message: string }[];
  created_at: string;
}

export interface MockRepoCommit {
  repo: string;
  sha: string;
  author: string;
  message: string;
  timestamp: string;
  url: string;
}

export interface MockRequestLogEntry {
  method: string;
  path: string;
  operation?: string;
  hydratedIds?: string[];
}

export interface MockGitHubState {
  token: string;
  org: string;
  projectId: string;
  projectNumber: number;
  projectTitle: string;
  repos: string[];
  statusFieldId: string;
  statusOptions: { id: string; name: string; color: string }[];
  fixVersionFieldId: string;
  fixVersionFieldName: string;
  fixVersionOptions: { id: string; name: string; color: string }[];
  issues: MockIssueRecord[];
  extraPrs: MockPrRecord[];
  pushEvents: MockPushEvent[];
  repoCommits?: MockRepoCommit[];
  requestLog?: MockRequestLogEntry[];
  nextIssueNumber: number;
  nextProjectItemSeq: number;
  failNextMutation?: string;
  failStatusCode?: number;
  transientFailures?: { status: number; remaining: number };
}

export function createDefaultMockGitHubState(nowIso = '2026-08-10T12:00:00.000Z'): MockGitHubState {
  const nowMs = Date.parse(nowIso);
  const hoursAgo = (hours: number) => new Date(nowMs - hours * 3_600_000).toISOString();

  const prAuthMerged: MockPrRecord = {
    nodeId: 'PR_auth_41',
    repo: 'acme/auth-svc',
    number: 41,
    title: 'Add OIDC token validation middleware',
    url: 'https://github.com/acme/auth-svc/pull/41',
    author: 'ada',
    state: 'MERGED',
    isDraft: false,
    reviewDecision: 'APPROVED',
    checkState: 'SUCCESS',
    requestedReviewers: [],
    baseRefName: 'main',
    additions: 142,
    deletions: 38,
    createdAt: hoursAgo(20),
    mergedAt: hoursAgo(5),
    updatedAt: hoursAgo(5),
    reviews: [{ author: 'grace', state: 'APPROVED', submittedAt: hoursAgo(6) }]
  };

  const prUiOpen: MockPrRecord = {
    nodeId: 'PR_ui_88',
    repo: 'acme/ui-web',
    number: 88,
    title: 'Wire SSO sign-in flow',
    url: 'https://github.com/acme/ui-web/pull/88',
    author: 'ada',
    state: 'OPEN',
    isDraft: false,
    reviewDecision: 'REVIEW_REQUIRED',
    checkState: 'FAILURE',
    checkContexts: [
      { name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS' },
      { name: 'unit-tests', status: 'COMPLETED', conclusion: 'FAILURE' },
      { name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS' }
    ],
    requestedReviewers: ['grace'],
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'UNSTABLE',
    unresolvedThreadCount: 2,
    baseRefName: 'main',
    additions: 88,
    deletions: 19,
    createdAt: hoursAgo(10),
    updatedAt: hoursAgo(2),
    reviews: []
  };

  const prBillingDraft: MockPrRecord = {
    nodeId: 'PR_billing_19',
    repo: 'acme/billing-svc',
    number: 19,
    title: 'Draft invoice webhook handler',
    url: 'https://github.com/acme/billing-svc/pull/19',
    author: 'grace',
    state: 'OPEN',
    isDraft: true,
    reviewDecision: null,
    checkState: 'PENDING',
    checkContexts: [{ name: 'ci', status: 'IN_PROGRESS', conclusion: null }],
    requestedReviewers: ['ada'],
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'DRAFT',
    baseRefName: 'main',
    additions: 54,
    deletions: 4,
    createdAt: hoursAgo(8),
    updatedAt: hoursAgo(1),
    reviews: []
  };

  return {
    token: 'ghp_test_token',
    org: 'acme',
    projectId: 'PVT_acme_1',
    projectNumber: 1,
    projectTitle: 'Q3 Platform Roadmap',
    repos: ['acme/platform', 'acme/auth-svc', 'acme/billing-svc', 'acme/ui-web'],
    statusFieldId: 'PVTSSF_status',
    statusOptions: [
      { id: 'opt_backlog', name: 'Backlog', color: 'GRAY' },
      { id: 'opt_design', name: 'Needs Design', color: 'PURPLE' },
      { id: 'opt_ready', name: 'Ready', color: 'BLUE' },
      { id: 'opt_up_next', name: 'Up Next', color: 'ORANGE' },
      { id: 'opt_in_progress', name: 'In Progress', color: 'YELLOW' },
      { id: 'opt_in_review', name: 'In Review', color: 'PINK' },
      { id: 'opt_done', name: 'Done', color: 'GREEN' }
    ],
    fixVersionFieldId: 'PVTSSF_fix_version',
    fixVersionFieldName: 'Fix Version',
    fixVersionOptions: [
      { id: 'fv_2_4', name: 'v2.4', color: 'GREEN' },
      { id: 'fv_2_5', name: 'v2.5', color: 'BLUE' }
    ],
    issues: [
      {
        nodeId: 'I_10',
        repo: 'acme/platform',
        number: 10,
        title: 'Unified SSO authentication',
        url: 'https://github.com/acme/platform/issues/10',
        state: 'OPEN',
        createdAt: hoursAgo(120),
        updatedAt: hoursAgo(2),
        assignees: ['ada'],
        projectItemId: 'PVTI_10',
        addedToProjectAt: hoursAgo(110),
        statusOptionId: 'opt_in_review',
        fixVersionOptionId: 'fv_2_4',
        transitions: [
          {
            createdAt: hoursAgo(100),
            previousStatus: 'Ready',
            status: 'In Progress',
            actor: 'ada',
            projectId: 'PVT_acme_1'
          },
          {
            createdAt: hoursAgo(60),
            previousStatus: 'In Progress',
            status: 'In Review',
            actor: 'ada',
            projectId: 'PVT_acme_1'
          }
        ],
        pullRequests: [prAuthMerged, prUiOpen]
      },
      {
        nodeId: 'I_11',
        repo: 'acme/platform',
        number: 11,
        title: 'Billing webhook retry queue',
        url: 'https://github.com/acme/platform/issues/11',
        state: 'OPEN',
        createdAt: hoursAgo(30),
        updatedAt: hoursAgo(3),
        assignees: ['grace'],
        projectItemId: 'PVTI_11',
        addedToProjectAt: hoursAgo(24),
        statusOptionId: 'opt_ready',
        fixVersionOptionId: 'fv_2_4',
        transitions: [
          {
            createdAt: hoursAgo(6),
            previousStatus: 'Needs Design',
            status: 'Ready',
            actor: 'grace',
            projectId: 'PVT_acme_1'
          }
        ],
        pullRequests: [prBillingDraft]
      },
      {
        nodeId: 'I_12',
        repo: 'acme/platform',
        number: 12,
        title: 'Legacy audit export cleanup',
        url: 'https://github.com/acme/platform/issues/12',
        state: 'OPEN',
        createdAt: hoursAgo(80),
        updatedAt: hoursAgo(12),
        assignees: [],
        projectItemId: 'PVTI_12',
        addedToProjectAt: hoursAgo(75),
        statusOptionId: 'opt_backlog',
        fixVersionOptionId: 'fv_2_5',
        transitions: [],
        pullRequests: []
      },
      {
        nodeId: 'I_13',
        repo: 'acme/platform',
        number: 13,
        title: 'Rate limiter container contract',
        url: 'https://github.com/acme/platform/issues/13',
        state: 'OPEN',
        createdAt: hoursAgo(20),
        updatedAt: hoursAgo(4),
        assignees: [],
        projectItemId: 'PVTI_13',
        addedToProjectAt: hoursAgo(18),
        statusOptionId: 'opt_design',
        transitions: [],
        pullRequests: []
      },
      {
        nodeId: 'I_14',
        repo: 'acme/platform',
        number: 14,
        title: 'Untriaged tracking repo issue',
        url: 'https://github.com/acme/platform/issues/14',
        state: 'OPEN',
        createdAt: hoursAgo(10),
        updatedAt: hoursAgo(1),
        assignees: [],
        transitions: [],
        pullRequests: []
      }
    ],
    extraPrs: [],
    pushEvents: [
      {
        id: 'ev_push_1',
        actor: 'ada',
        repo: 'acme/ui-web',
        ref: 'refs/heads/feat/sso-login',
        head: 'abc1234',
        size: 3,
        commits: [{ message: 'Add OIDC callback route' }, { message: 'Fix token refresh test' }],
        created_at: hoursAgo(3)
      },
      {
        id: 'ev_push_2',
        actor: 'grace',
        repo: 'acme/billing-svc',
        ref: 'refs/heads/feat/webhook-retry',
        head: 'def5678',
        size: 2,
        commits: [{ message: 'Scaffold retry queue worker' }],
        created_at: hoursAgo(4)
      }
    ],
    nextIssueNumber: 15,
    nextProjectItemSeq: 15
  };
}

function prNodeId(pr: MockPrRecord): string {
  return pr.nodeId ?? `PR_${pr.repo.replace(/[^a-zA-Z0-9]/g, '_')}_${pr.number}`;
}

function checkPage(checks: MockPrCheckContext[], start = 0) {
  const end = start + 100;
  return {
    pageInfo: { hasNextPage: checks.length > end, endCursor: `check:${end}` },
    nodes: checks.slice(start, end).map((ctx) => ({
      __typename: 'CheckRun',
      name: ctx.name,
      status: ctx.status ?? 'COMPLETED',
      conclusion: ctx.conclusion ?? null
    }))
  };
}

function formatPrGraphql(pr: MockPrRecord) {
  const unresolvedCount = pr.unresolvedThreadCount ?? 0;
  return {
    id: prNodeId(pr),
    number: pr.number,
    title: pr.title,
    url: pr.url,
    state: pr.state,
    isDraft: pr.isDraft,
    labels: { nodes: (pr.labels ?? []).map((name) => ({ name })), pageInfo: { hasNextPage: false } },
    createdAt: pr.createdAt,
    mergedAt: pr.mergedAt ?? null,
    closedAt: pr.closedAt ?? null,
    updatedAt: pr.updatedAt,
    reviewDecision: pr.reviewDecision,
    mergeable: pr.mergeable ?? 'MERGEABLE',
    mergeStateStatus: pr.mergeStateStatus ?? (pr.isDraft ? 'DRAFT' : 'CLEAN'),
    baseRefName: pr.baseRefName ?? 'main',
    additions: pr.additions ?? 0,
    deletions: pr.deletions ?? 0,
    autoMergeRequest: pr.autoMergeEnabled ? { enabledAt: pr.updatedAt } : null,
    repository: { nameWithOwner: pr.repo },
    author: { login: pr.author },
    reviewRequests: {
      nodes: [
        ...pr.requestedReviewers.map((login) => ({ requestedReviewer: { login } })),
        ...(pr.requestedTeams ?? []).map((slug) => ({ requestedReviewer: { slug, name: slug } }))
      ]
    },
    latestOpinionatedReviews: {
      nodes: pr.reviews.map((review) => ({
        state: review.state ?? 'APPROVED',
        submittedAt: review.submittedAt,
        author: { login: review.author }
      }))
    },
    reviewThreads: {
      nodes: Array.from({ length: unresolvedCount }, () => ({ isResolved: false }))
    },
    commits: {
      nodes:
        pr.checkState || pr.checkContexts
          ? [
              {
                commit: {
                  id: `commit:${prNodeId(pr)}`,
                  statusCheckRollup: {
                    state: pr.checkState ?? 'SUCCESS',
                    ...(pr.checkContexts ? { contexts: checkPage(pr.checkContexts) } : {})
                  }
                }
              }
            ]
          : []
    },
    reviews: {
      nodes: pr.reviews.map((review) => ({
        submittedAt: review.submittedAt,
        author: { login: review.author }
      }))
    }
  };
}

function buildFieldValues(state: MockGitHubState, issue: MockIssueRecord) {
  const nodes: Record<string, unknown>[] = Object.entries(issue.fields ?? {}).map(([name, value]) => ({
    field: { id: name, name },
    name: value
  }));
  if (issue.statusOptionId) {
    const opt = state.statusOptions.find((entry) => entry.id === issue.statusOptionId);
    if (opt) {
      nodes.push({
        name: opt.name,
        optionId: opt.id,
        field: { id: state.statusFieldId, name: 'Status' }
      });
    }
  }
  if (issue.fixVersionOptionId) {
    const opt = state.fixVersionOptions.find((entry) => entry.id === issue.fixVersionOptionId);
    if (opt) {
      nodes.push({
        name: opt.name,
        optionId: opt.id,
        field: { id: state.fixVersionFieldId, name: state.fixVersionFieldName }
      });
    }
  } else if (issue.fixVersionText) {
    nodes.push({
      text: issue.fixVersionText,
      field: { id: state.fixVersionFieldId, name: state.fixVersionFieldName }
    });
  }
  return nodes;
}

function formatIssueMetadataGraphql(issue: MockIssueRecord, issues: MockIssueRecord[]) {
  const children = issues.filter((x) => x.parentId === issue.nodeId);
  return {
    body: issue.body,
    parent: issue.parentId ? { id: issue.parentId } : null,
    labels: { nodes: issue.labels?.map((name) => ({ name })) ?? [] },
    comments: { nodes: issue.comments?.map((body) => ({ author: { login: 'devbot' }, body })) ?? [] },
    subIssuesSummary: { total: children.length, completed: children.filter((c) => c.state === 'CLOSED').length },
    closedByPullRequestsReferences: {
      nodes: issue.pullRequests.filter((pr) => !pr.referenceOnly).map(formatPrGraphql)
    },
    id: issue.nodeId,
    number: issue.number,
    title: issue.title,
    url: issue.url,
    state: issue.state,
    createdAt: issue.createdAt,
    updatedAt: issue.updatedAt,
    repository: { nameWithOwner: issue.repo },
    assignees: { nodes: issue.assignees.map((login) => ({ login })) }
  };
}

function formatIssueGraphql(state: MockGitHubState, issue: MockIssueRecord) {
  const timelineNodes: Record<string, unknown>[] = [];
  if (issue.addedToProjectAt) {
    timelineNodes.push({
      __typename: 'AddedToProjectV2Event',
      createdAt: issue.addedToProjectAt,
      project: { id: state.projectId }
    });
  }
  for (const tr of issue.transitions) {
    timelineNodes.push({
      __typename: 'ProjectV2ItemStatusChangedEvent',
      createdAt: tr.createdAt,
      previousStatus: tr.previousStatus ?? null,
      status: tr.status,
      actor: { login: tr.actor },
      project: { id: tr.projectId }
    });
  }
  for (const pr of issue.pullRequests) {
    timelineNodes.push({
      __typename: 'CrossReferencedEvent',
      source: formatPrGraphql(pr)
    });
  }
  return {
    id: issue.nodeId,
    number: issue.number,
    title: issue.title,
    url: issue.url,
    state: issue.state,
    createdAt: issue.createdAt,
    updatedAt: issue.updatedAt,
    repository: { nameWithOwner: issue.repo },
    assignees: { nodes: issue.assignees.map((login) => ({ login })) },
    closedByPullRequestsReferences: {
      nodes: issue.pullRequests.filter((pr) => !pr.referenceOnly).map(formatPrGraphql)
    },
    timelineItems: { nodes: timelineNodes },
    projectItems: {
      nodes: issue.projectItemId
        ? [
            {
              id: issue.projectItemId,
              createdAt: issue.addedToProjectAt ?? issue.createdAt,
              updatedAt: issue.updatedAt,
              project: { id: state.projectId },
              fieldValues: { nodes: buildFieldValues(state, issue) }
            }
          ]
        : []
    }
  };
}

function strVar(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function handleRequest(
  state: MockGitHubState,
  method: string,
  pathWithQuery: string,
  authHeader: string | undefined,
  body: unknown
): { status: number; json: unknown } {
  if (state.failStatusCode) {
    return { status: state.failStatusCode, json: { message: 'Simulated HTTP error' } };
  }
  if (state.transientFailures && state.transientFailures.remaining > 0) {
    state.transientFailures.remaining -= 1;
    return { status: state.transientFailures.status, json: { message: 'Simulated transient HTTP error' } };
  }
  if (authHeader !== `Bearer ${state.token}`) {
    return { status: 401, json: { message: 'Bad credentials' } };
  }

  const parsedUrl = new URL(pathWithQuery, 'http://127.0.0.1');
  const pathname = parsedUrl.pathname;

  if (method === 'POST' && pathname === '/graphql') {
    const req = body as { query?: string; variables?: Record<string, unknown> };
    const query = req.query ?? '';
    const vars = req.variables ?? {};
    const opMatch = /\b(?:query|mutation)\s+(\w+)/.exec(query);
    if (state.requestLog) {
      state.requestLog.push({
        method,
        path: pathname,
        ...(opMatch?.[1] ? { operation: opMatch[1] } : {}),
        ...(Array.isArray(vars.ids)
          ? { hydratedIds: vars.ids.filter((id): id is string => typeof id === 'string') }
          : {})
      });
    }

    if (query.includes('ListOrgProjects')) {
      if (vars.org !== state.org) return { status: 200, json: { data: { organization: null } } };
      return {
        status: 200,
        json: {
          data: {
            organization: {
              projectsV2: {
                nodes: [
                  {
                    id: state.projectId,
                    number: state.projectNumber,
                    title: state.projectTitle,
                    url: `https://github.com/orgs/${state.org}/projects/${state.projectNumber}`,
                    closed: false
                  }
                ]
              },
              repositories: {
                nodes: state.repos.map((nameWithOwner) => ({ nameWithOwner, isArchived: false }))
              }
            }
          }
        }
      };
    }

    if (query.includes('BacklogContext'))
      return {
        status: 200,
        json: {
          data: {
            viewer: { login: 'Ada' },
            repository: { milestones: { nodes: [{ title: 'v2.4', dueOn: '2026-09-01T00:00:00Z' }] } }
          }
        }
      };
    if (query.includes('GetProjectSchema')) {
      if (vars.projectId !== state.projectId) return { status: 200, json: { data: { node: null } } };
      return {
        status: 200,
        json: {
          data: {
            node: {
              id: state.projectId,
              title: state.projectTitle,
              fields: {
                nodes: [
                  { id: state.statusFieldId, name: 'Status', dataType: 'SINGLE_SELECT', options: state.statusOptions },
                  {
                    id: state.fixVersionFieldId,
                    name: state.fixVersionFieldName,
                    dataType: 'SINGLE_SELECT',
                    options: state.fixVersionOptions
                  }
                ]
              }
            }
          }
        }
      };
    }

    if (query.includes('ListProjectItemsMetadata') || query.includes('ListProjectItems')) {
      if (vars.projectId !== state.projectId) return { status: 200, json: { data: { node: null } } };
      const metadataOnly = query.includes('ListProjectItemsMetadata');
      const allProjectItems = state.issues
        .filter((issue) => Boolean(issue.projectItemId))
        .map((issue) => ({
          id: issue.projectItemId,
          createdAt: issue.addedToProjectAt ?? issue.createdAt,
          updatedAt: issue.updatedAt,
          fieldValues: { nodes: buildFieldValues(state, issue) },
          content: metadataOnly ? formatIssueMetadataGraphql(issue, state.issues) : formatIssueGraphql(state, issue)
        }));
      const first = typeof vars.first === 'number' && vars.first > 0 ? vars.first : allProjectItems.length;
      const startIndex =
        typeof vars.after === 'string' && /^cursor:(\d+)$/.test(vars.after)
          ? Number(vars.after.slice('cursor:'.length))
          : 0;
      const slice = allProjectItems.slice(startIndex, startIndex + first);
      const nextIndex = startIndex + slice.length;
      const hasNextPage = nextIndex < allProjectItems.length;
      return {
        status: 200,
        json: {
          data: {
            node: {
              items: {
                pageInfo: { hasNextPage, endCursor: hasNextPage ? `cursor:${nextIndex}` : null },
                nodes: slice
              }
            }
          }
        }
      };
    }

    if (query.includes('HydrateProjectIssues')) {
      const requestedIds = Array.isArray(vars.ids) ? vars.ids.filter((id): id is string => typeof id === 'string') : [];
      const nodes = requestedIds
        .map((id) => state.issues.find((entry) => entry.nodeId === id))
        .filter((issue): issue is MockIssueRecord => Boolean(issue))
        .map((issue) => formatIssueGraphql(state, issue));
      return { status: 200, json: { data: { nodes } } };
    }

    if (query.includes('PullRequestChecks')) {
      const pr = state.issues.flatMap((i) => i.pullRequests).find((p) => `commit:${prNodeId(p)}` === vars.commitId);
      const start = Number(strVar(vars.after).split(':')[1]);
      if (!pr?.checkContexts || !start) return { status: 200, json: { data: { node: null } } };
      return {
        status: 200,
        json: { data: { node: { statusCheckRollup: { contexts: checkPage(pr.checkContexts, start) } } } }
      };
    }

    if (query.includes('HydratePullRequests')) {
      const requestedIds = Array.isArray(vars.ids) ? vars.ids.filter((id): id is string => typeof id === 'string') : [];
      const allPrs: MockPrRecord[] = [...state.issues.flatMap((issue) => issue.pullRequests), ...state.extraPrs];
      const byId = new Map(allPrs.map((pr) => [prNodeId(pr), pr]));
      const nodes = requestedIds
        .map((id) => byId.get(id))
        .filter((pr): pr is MockPrRecord => Boolean(pr))
        .map((pr) => formatPrGraphql(pr));
      return { status: 200, json: { data: { nodes } } };
    }

    if (query.includes('GetIssueByRef')) {
      const repo = `${strVar(vars.owner)}/${strVar(vars.name)}`.toLowerCase();
      const num = Number(vars.number);
      const found = state.issues.find((entry) => entry.repo.toLowerCase() === repo && entry.number === num);
      if (!found) {
        return {
          status: 200,
          json: { errors: [{ type: 'NOT_FOUND', message: `Could not resolve issue ${repo}#${num}` }] }
        };
      }
      return {
        status: 200,
        json: { data: { repository: { issue: formatIssueGraphql(state, found) } } }
      };
    }

    if (query.includes('AddIssueToProject')) {
      if (state.failNextMutation) {
        const msg = state.failNextMutation;
        state.failNextMutation = undefined;
        return { status: 200, json: { errors: [{ type: 'FORBIDDEN', message: msg }] } };
      }
      const contentId = strVar(vars.contentId);
      const issue = state.issues.find((entry) => entry.nodeId === contentId);
      if (!issue) return { status: 200, json: { errors: [{ type: 'NOT_FOUND', message: 'Issue not found.' }] } };
      if (!issue.projectItemId) {
        issue.projectItemId = `PVTI_${state.nextProjectItemSeq++}`;
        issue.addedToProjectAt = new Date().toISOString();
      }
      return { status: 200, json: { data: { addProjectV2ItemById: { item: { id: issue.projectItemId } } } } };
    }

    if (
      query.includes('UpdateSingleSelectField') ||
      query.includes('UpdateTextField') ||
      query.includes('ClearProjectField')
    ) {
      if (state.failNextMutation) {
        const msg = state.failNextMutation;
        state.failNextMutation = undefined;
        return { status: 200, json: { errors: [{ type: 'FORBIDDEN', message: msg }] } };
      }
      const itemId = strVar(vars.itemId);
      const fieldId = strVar(vars.fieldId);
      const issue = state.issues.find((entry) => entry.projectItemId === itemId);
      if (!issue) return { status: 200, json: { errors: [{ type: 'NOT_FOUND', message: 'Project item not found.' }] } };

      if (fieldId === state.statusFieldId) {
        const optionId = typeof vars.optionId === 'string' ? vars.optionId : undefined;
        const previousName = state.statusOptions.find((o) => o.id === issue.statusOptionId)?.name;
        const nextOpt = state.statusOptions.find((o) => o.id === optionId);
        issue.statusOptionId = optionId;
        if (nextOpt) {
          issue.transitions.push({
            createdAt: new Date().toISOString(),
            ...(previousName ? { previousStatus: previousName } : {}),
            status: nextOpt.name,
            actor: 'ada',
            projectId: state.projectId
          });
        }
      } else if (fieldId === state.fixVersionFieldId) {
        if (query.includes('ClearProjectField')) {
          issue.fixVersionOptionId = undefined;
          issue.fixVersionText = undefined;
        } else if (typeof vars.optionId === 'string') {
          issue.fixVersionOptionId = vars.optionId;
        } else if (typeof vars.text === 'string') {
          issue.fixVersionText = vars.text;
        }
      }
      issue.updatedAt = new Date().toISOString();
      const key = query.includes('ClearProjectField')
        ? 'clearProjectV2ItemFieldValue'
        : 'updateProjectV2ItemFieldValue';
      return { status: 200, json: { data: { [key]: { projectV2Item: { id: issue.projectItemId } } } } };
    }

    if (query.includes('ListRepoOpenPRs') || query.includes('ListRepoRecentPRs')) {
      const repo = `${strVar(vars.owner)}/${strVar(vars.name)}`.toLowerCase();
      const allPrs = [...state.issues.flatMap((issue) => issue.pullRequests), ...state.extraPrs].filter(
        (pr) => pr.repo.toLowerCase() === repo
      );
      const filtered = query.includes('ListRepoOpenPRs') ? allPrs.filter((pr) => pr.state === 'OPEN') : allPrs;
      return {
        status: 200,
        json: { data: { repository: { pullRequests: { nodes: filtered.map(formatPrGraphql) } } } }
      };
    }

    if (query.includes('ListOrgOpenPRs') || query.includes('ListOrgRecentPRs')) {
      const allPrs = [...state.issues.flatMap((issue) => issue.pullRequests), ...state.extraPrs];
      const searchQuery = strVar(vars.query);
      let filtered = query.includes('ListOrgOpenPRs') ? allPrs.filter((pr) => pr.state === 'OPEN') : allPrs;
      const reviewRequestedMatch = /\breview-requested:([^\s]+)/.exec(searchQuery);
      if (reviewRequestedMatch) {
        const handle = reviewRequestedMatch[1].toLowerCase();
        filtered = filtered.filter((pr) => pr.requestedReviewers.some((r) => r.toLowerCase() === handle));
      }
      const involvesMatch = /\binvolves:([^\s]+)/.exec(searchQuery);
      if (involvesMatch) {
        const handle = involvesMatch[1].toLowerCase();
        filtered = filtered.filter(
          (pr) =>
            pr.author.toLowerCase() === handle ||
            pr.requestedReviewers.some((r) => r.toLowerCase() === handle) ||
            pr.reviews.some((rev) => rev.author.toLowerCase() === handle)
        );
      }
      return { status: 200, json: { data: { search: { nodes: filtered.map(formatPrGraphql) } } } };
    }
  }

  if (state.requestLog) {
    state.requestLog.push({ method, path: pathname });
  }

  // REST: repo events (includes private-repo PushEvents for all teammates)
  const repoEventsMatch = /^\/repos\/([^/]+)\/([^/]+)\/events$/.exec(pathname);
  if (method === 'GET' && repoEventsMatch) {
    const repo = `${decodeURIComponent(repoEventsMatch[1])}/${decodeURIComponent(repoEventsMatch[2])}`.toLowerCase();
    const events = state.pushEvents
      .filter((ev) => ev.repo.toLowerCase() === repo)
      .map((ev) => ({
        id: ev.id,
        type: 'PushEvent',
        actor: { login: ev.actor },
        repo: { name: ev.repo },
        payload: { ref: ev.ref, head: ev.head, size: ev.size, commits: ev.commits },
        created_at: ev.created_at
      }));
    return { status: 200, json: events };
  }

  // REST: repo commits (covers private repos and longer date windows)
  const repoCommitsMatch = /^\/repos\/([^/]+)\/([^/]+)\/commits$/.exec(pathname);
  if (method === 'GET' && repoCommitsMatch) {
    const repo = `${decodeURIComponent(repoCommitsMatch[1])}/${decodeURIComponent(repoCommitsMatch[2])}`.toLowerCase();
    const commits = (state.repoCommits ?? [])
      .filter((entry) => entry.repo.toLowerCase() === repo)
      .map((entry) => ({
        sha: entry.sha,
        html_url: entry.url,
        author: { login: entry.author },
        commit: { message: entry.message, committer: { date: entry.timestamp }, author: { date: entry.timestamp } }
      }));
    return { status: 200, json: commits };
  }

  // REST: list open issues in a repo
  const listIssuesMatch = /^\/repos\/([^/]+)\/([^/]+)\/issues$/.exec(pathname);
  if (method === 'GET' && listIssuesMatch) {
    const repo = `${decodeURIComponent(listIssuesMatch[1])}/${decodeURIComponent(listIssuesMatch[2])}`.toLowerCase();
    const list = state.issues
      .filter((issue) => issue.repo.toLowerCase() === repo && issue.state === 'OPEN')
      .map((issue) => ({
        node_id: issue.nodeId,
        number: issue.number,
        title: issue.title,
        html_url: issue.url,
        state: 'open',
        created_at: issue.createdAt,
        updated_at: issue.updatedAt,
        assignees: issue.assignees.map((login) => ({ login }))
      }));
    return { status: 200, json: list };
  }

  const commentMatch = /^\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)\/comments$/.exec(pathname);
  if (
    method === 'POST' &&
    commentMatch &&
    body &&
    typeof body === 'object' &&
    'body' in body &&
    typeof body.body === 'string'
  ) {
    const issue = [...state.issues, ...state.issues.flatMap((i) => i.pullRequests)].find(
      (i) => i.repo === commentMatch[1] && i.number === Number(commentMatch[2])
    );
    if (!issue) return { status: 404, json: { message: 'Not Found' } };
    (issue.comments ??= []).push(body.body);
    return { status: 201, json: { body: body.body } };
  }

  // REST: create issue
  if (method === 'POST' && listIssuesMatch) {
    if (state.failNextMutation) {
      const msg = state.failNextMutation;
      state.failNextMutation = undefined;
      return { status: 403, json: { message: msg } };
    }
    const repo = `${decodeURIComponent(listIssuesMatch[1])}/${decodeURIComponent(listIssuesMatch[2])}`.toLowerCase();
    const req = body as { title?: string; body?: string; assignees?: string[] };
    const number = state.nextIssueNumber++;
    const nowIso = new Date().toISOString();
    const created: MockIssueRecord = {
      nodeId: `I_${number}`,
      repo,
      number,
      title: req.title ?? 'Untitled',
      body: req.body,
      url: `https://github.com/${repo}/issues/${number}`,
      state: 'OPEN',
      createdAt: nowIso,
      updatedAt: nowIso,
      assignees: req.assignees ?? [],
      transitions: [],
      pullRequests: []
    };
    state.issues.push(created);
    return {
      status: 201,
      json: {
        node_id: created.nodeId,
        number: created.number,
        title: created.title,
        html_url: created.url,
        state: 'open',
        created_at: created.createdAt,
        updated_at: created.updatedAt,
        assignees: created.assignees.map((login) => ({ login }))
      }
    };
  }

  // REST: patch issue assignees
  const patchIssueMatch = /^\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+)$/.exec(pathname);
  if (method === 'PATCH' && patchIssueMatch) {
    if (state.failNextMutation) {
      const msg = state.failNextMutation;
      state.failNextMutation = undefined;
      return { status: 403, json: { message: msg } };
    }
    const repo = `${decodeURIComponent(patchIssueMatch[1])}/${decodeURIComponent(patchIssueMatch[2])}`.toLowerCase();
    const number = Number(patchIssueMatch[3]);
    const issue = state.issues.find((entry) => entry.repo.toLowerCase() === repo && entry.number === number);
    if (!issue) return { status: 404, json: { message: 'Not Found' } };
    const req = body as { assignees?: string[] };
    if (Array.isArray(req.assignees)) issue.assignees = [...req.assignees];
    issue.updatedAt = new Date().toISOString();
    return {
      status: 200,
      json: {
        node_id: issue.nodeId,
        number: issue.number,
        title: issue.title,
        html_url: issue.url,
        state: issue.state.toLowerCase(),
        assignees: issue.assignees.map((login) => ({ login }))
      }
    };
  }

  // REST: user events
  const eventsMatch = /^\/users\/([^/]+)\/events$/.exec(pathname);
  if (method === 'GET' && eventsMatch) {
    const handle = decodeURIComponent(eventsMatch[1]).toLowerCase();
    const events = state.pushEvents
      .filter((ev) => ev.actor.toLowerCase() === handle)
      .map((ev) => ({
        id: ev.id,
        type: 'PushEvent',
        actor: { login: ev.actor },
        repo: { name: ev.repo },
        payload: { ref: ev.ref, head: ev.head, size: ev.size, commits: ev.commits },
        created_at: ev.created_at
      }));
    return { status: 200, json: events };
  }

  return { status: 404, json: { message: `Unhandled mock GitHub route: ${method} ${pathname}` } };
}

export function createMockGitHubFetch(state: MockGitHubState): typeof fetch {
  return async (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(rawUrl);
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init?.headers);
    const authHeader = headers.get('authorization') ?? undefined;
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    const result = handleRequest(state, method, `${url.pathname}${url.search}`, authHeader, body);
    return new Response(JSON.stringify(result.json), {
      status: result.status,
      headers: { 'content-type': 'application/json' }
    });
  };
}

export async function startMockGitHubHttpServer(
  state: MockGitHubState
): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const parsedBody = rawBody ? (JSON.parse(rawBody) as unknown) : undefined;
      const result = handleRequest(
        state,
        (req.method ?? 'GET').toUpperCase(),
        req.url ?? '/',
        req.headers.authorization,
        parsedBody
      );
      res.writeHead(result.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(result.json));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Failed to bind mock GitHub server.');
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())))
  };
}
