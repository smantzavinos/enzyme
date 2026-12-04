export const JIRA_ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]*-\d+$/;

export interface JiraReference {
  issueKey: string;
}

export interface JiraSubtask {
  key: string;
  url: string;
  summary: string;
  status: string;
  complete: boolean;
  /** Present when an Epic aggregates subtasks from its directly associated Stories. */
  parentKey?: string;
}

export interface JiraSubtaskSummary {
  total: number;
  complete: number;
  items: JiraSubtask[];
}

export type JiraIssueDetails =
  | { kind: 'epic'; stories: number; tasks: number; bugs: number; storySubtasks: JiraSubtaskSummary }
  | { kind: 'story'; subtasks: JiraSubtaskSummary }
  | { kind: 'improvement'; subtasks: JiraSubtaskSummary }
  | { kind: 'other' };

export interface JiraIssueOverlay {
  key: string;
  url: string;
  summary: string;
  issueType: string;
  status: string;
  details: JiraIssueDetails;
}

export type JiraItemResult =
  | { ok: true; issueKey: string; issue: JiraIssueOverlay }
  | { ok: false; issueKey?: string; error: { code: string; message: string } };

export type JiraRefreshResponse =
  | {
      ok: true;
      projectId: string;
      revision: string;
      results: Record<string, JiraItemResult>;
    }
  | { ok: false; error: { code: string; message: string; details?: string[] } };

export type JiraOverlayState =
  | { state: 'loading'; issueKey: string }
  | { state: 'ready'; issueKey: string; issue: JiraIssueOverlay }
  | { state: 'error'; issueKey?: string; message: string };

export const JIRA_ISSUE_TYPE_FILTERS = ['epic', 'story', 'task', 'bug'] as const;
export type JiraIssueTypeFilter = (typeof JIRA_ISSUE_TYPE_FILTERS)[number];
export const MAX_CLOSED_JIRA_SPRINTS = 20;

export type JiraSprintState = 'active' | 'future' | 'closed' | 'unknown';

export interface JiraSprint {
  id: number;
  name: string;
  state: JiraSprintState;
  startDate?: string;
  endDate?: string;
}

export interface JiraSprintIssue {
  key: string;
  url: string;
  summary: string;
  issueType: string;
  status: string;
}

export type JiraSprintsResponse =
  | { ok: true; projectId: string; revision: string; sprints: JiraSprint[] }
  | { ok: false; error: { code: string; message: string; details?: string[] } };

export type JiraSprintIssuesResponse =
  | { ok: true; projectId: string; revision: string; sprintId: number; issues: JiraSprintIssue[] }
  | { ok: false; error: { code: string; message: string; details?: string[] } };

/** Accept a raw issue key or a Jira browse URL, but persist only the normalized key. */
export function normalizeJiraIssueKey(value: string): string | undefined {
  const trimmed = value.trim();
  let candidate = trimmed;
  try {
    const url = new URL(trimmed);
    const match = /\/browse\/([^/?#]+)/i.exec(url.pathname);
    if (!match?.[1]) return undefined;
    candidate = decodeURIComponent(match[1]);
  } catch {
    // A plain issue key is expected to fail URL parsing.
  }
  const normalized = candidate.toUpperCase();
  return JIRA_ISSUE_KEY_PATTERN.test(normalized) ? normalized : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function jiraSubtask(value: unknown): JiraSubtask | undefined {
  const subtask = record(value);
  if (
    !subtask ||
    typeof subtask.key !== 'string' ||
    typeof subtask.url !== 'string' ||
    typeof subtask.summary !== 'string' ||
    typeof subtask.status !== 'string' ||
    typeof subtask.complete !== 'boolean' ||
    (subtask.parentKey !== undefined && typeof subtask.parentKey !== 'string')
  )
    return undefined;
  return {
    key: subtask.key,
    url: subtask.url,
    summary: subtask.summary,
    status: subtask.status,
    complete: subtask.complete,
    parentKey: subtask.parentKey
  };
}

function jiraSubtaskSummary(value: unknown): JiraSubtaskSummary | undefined {
  const summary = record(value);
  if (
    !summary ||
    typeof summary.total !== 'number' ||
    typeof summary.complete !== 'number' ||
    !Array.isArray(summary.items)
  )
    return undefined;
  const items: JiraSubtask[] = [];
  for (const value of summary.items) {
    const item = jiraSubtask(value);
    if (!item) return undefined;
    items.push(item);
  }
  if (summary.total !== items.length || summary.complete !== items.filter((item) => item.complete).length)
    return undefined;
  return { total: summary.total, complete: summary.complete, items };
}

function jiraDetails(value: unknown): JiraIssueDetails | undefined {
  const details = record(value);
  if (!details || typeof details.kind !== 'string') return undefined;
  if (details.kind === 'other') return { kind: 'other' };
  if (details.kind === 'story' || details.kind === 'improvement') {
    const subtasks = jiraSubtaskSummary(details.subtasks);
    return subtasks ? { kind: details.kind, subtasks } : undefined;
  }
  const storySubtasks = jiraSubtaskSummary(details.storySubtasks);
  if (
    details.kind === 'epic' &&
    typeof details.stories === 'number' &&
    typeof details.tasks === 'number' &&
    typeof details.bugs === 'number' &&
    storySubtasks
  )
    return {
      kind: 'epic',
      stories: details.stories,
      tasks: details.tasks,
      bugs: details.bugs,
      storySubtasks
    };
  return undefined;
}

function jiraIssue(value: unknown): JiraIssueOverlay | undefined {
  const issue = record(value);
  const details = jiraDetails(issue?.details);
  if (
    !issue ||
    typeof issue.key !== 'string' ||
    typeof issue.url !== 'string' ||
    typeof issue.summary !== 'string' ||
    typeof issue.issueType !== 'string' ||
    typeof issue.status !== 'string' ||
    !details
  )
    return undefined;
  return {
    key: issue.key,
    url: issue.url,
    summary: issue.summary,
    issueType: issue.issueType,
    status: issue.status,
    details
  };
}

/** Runtime-validate the transient server response before adding it to browser overlay state. */
export function parseJiraRefreshResponse(
  input: unknown
): { ok: true; value: JiraRefreshResponse } | { ok: false; error: string } {
  const response = record(input);
  if (!response || typeof response.ok !== 'boolean') return { ok: false, error: 'Invalid Jira refresh response.' };
  if (!response.ok) {
    const error = record(response.error);
    if (!error || typeof error.code !== 'string' || typeof error.message !== 'string')
      return { ok: false, error: 'Invalid Jira refresh error response.' };
    return { ok: true, value: { ok: false, error: { code: error.code, message: error.message } } };
  }
  const rawResults = record(response.results);
  if (typeof response.projectId !== 'string' || typeof response.revision !== 'string' || !rawResults)
    return { ok: false, error: 'Invalid Jira refresh success response.' };
  const results: Record<string, JiraItemResult> = {};
  for (const [itemId, value] of Object.entries(rawResults)) {
    const result = record(value);
    if (!result || typeof result.ok !== 'boolean') return { ok: false, error: 'Invalid Jira item result.' };
    if (result.ok) {
      const issue = jiraIssue(result.issue);
      if (typeof result.issueKey !== 'string' || !issue) return { ok: false, error: 'Invalid Jira issue result.' };
      results[itemId] = { ok: true, issueKey: result.issueKey, issue };
    } else {
      const error = record(result.error);
      if (!error || typeof error.code !== 'string' || typeof error.message !== 'string')
        return { ok: false, error: 'Invalid Jira item error.' };
      results[itemId] = {
        ok: false,
        issueKey: typeof result.issueKey === 'string' ? result.issueKey : undefined,
        error: { code: error.code, message: error.message }
      };
    }
  }
  return {
    ok: true,
    value: { ok: true, projectId: response.projectId, revision: response.revision, results }
  };
}

export function parseJiraRefreshRequest(
  input: unknown
): { ok: true; value: { itemIds: string[] } } | { ok: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return { ok: false, error: 'Request must be an object.' };
  const request = input as Record<string, unknown>;
  if (Object.keys(request).some((key) => key !== 'itemIds'))
    return { ok: false, error: 'Request contains unknown properties.' };
  if (!Array.isArray(request.itemIds) || !request.itemIds.length || request.itemIds.length > 100)
    return { ok: false, error: 'itemIds must contain between 1 and 100 item IDs.' };
  const itemIds: unknown[] = request.itemIds;
  if (!itemIds.every((id): id is string => typeof id === 'string' && id.length > 0))
    return { ok: false, error: 'Every item ID must be a non-empty string.' };
  if (new Set(itemIds).size !== itemIds.length) return { ok: false, error: 'itemIds must be unique.' };
  return { ok: true, value: { itemIds } };
}

export function jiraIssueTypeFilter(issueType: string): JiraIssueTypeFilter | 'other' {
  const key = issueType.trim().toLowerCase();
  if (key === 'epic' || key === 'story' || key === 'bug') return key;
  if (key === 'task' || key === 'sub-task' || key === 'subtask') return 'task';
  return 'other';
}

export function rankJiraSprints(sprints: JiraSprint[]): JiraSprint[] {
  const unique = [...new Map(sprints.map((sprint) => [sprint.id, sprint])).values()];
  const rank = (state: JiraSprintState) =>
    state === 'active' ? 0 : state === 'future' ? 1 : state === 'closed' ? 2 : 3;
  unique.sort((left, right) => {
    const byState = rank(left.state) - rank(right.state);
    if (byState) return byState;
    return (right.startDate ?? '').localeCompare(left.startDate ?? '');
  });
  const open = unique.filter((sprint) => sprint.state !== 'closed');
  const closed = unique.filter((sprint) => sprint.state === 'closed').slice(0, MAX_CLOSED_JIRA_SPRINTS);
  return [...open, ...closed];
}

export function filterUnlinkedJiraIssues(
  issues: JiraSprintIssue[],
  linkedKeys: Iterable<string>,
  types?: readonly JiraIssueTypeFilter[]
): JiraSprintIssue[] {
  const linked = new Set(linkedKeys);
  const allowed = types?.length ? new Set(types) : undefined;
  return issues.filter((issue) => {
    if (linked.has(issue.key)) return false;
    if (!allowed) return true;
    const kind = jiraIssueTypeFilter(issue.issueType);
    return kind !== 'other' && allowed.has(kind);
  });
}

function jiraError(value: unknown): { code: string; message: string; details?: string[] } | undefined {
  const error = record(value);
  if (!error || typeof error.code !== 'string' || typeof error.message !== 'string') return undefined;
  const details = error.details;
  if (details !== undefined && (!Array.isArray(details) || details.some((entry) => typeof entry !== 'string')))
    return undefined;
  return {
    code: error.code,
    message: error.message,
    ...(details ? { details } : {})
  };
}

function jiraSprint(value: unknown): JiraSprint | undefined {
  const sprint = record(value);
  if (!sprint || typeof sprint.id !== 'number' || !Number.isInteger(sprint.id) || sprint.id <= 0) return undefined;
  if (typeof sprint.name !== 'string' || !sprint.name.trim()) return undefined;
  const state =
    sprint.state === 'active' || sprint.state === 'future' || sprint.state === 'closed' ? sprint.state : 'unknown';
  if (sprint.startDate !== undefined && typeof sprint.startDate !== 'string') return undefined;
  if (sprint.endDate !== undefined && typeof sprint.endDate !== 'string') return undefined;
  return {
    id: sprint.id,
    name: sprint.name,
    state,
    ...(sprint.startDate ? { startDate: sprint.startDate } : {}),
    ...(sprint.endDate ? { endDate: sprint.endDate } : {})
  };
}

function jiraSprintIssue(value: unknown): JiraSprintIssue | undefined {
  const issue = record(value);
  if (
    !issue ||
    typeof issue.key !== 'string' ||
    typeof issue.url !== 'string' ||
    typeof issue.summary !== 'string' ||
    typeof issue.issueType !== 'string' ||
    typeof issue.status !== 'string'
  )
    return undefined;
  return {
    key: issue.key,
    url: issue.url,
    summary: issue.summary,
    issueType: issue.issueType,
    status: issue.status
  };
}

function parseJiraReadError(
  input: unknown
):
  | { ok: true; value: { ok: false; error: { code: string; message: string; details?: string[] } } }
  | { ok: false; error: string } {
  const response = record(input);
  if (!response || response.ok !== false) return { ok: false, error: 'Invalid Jira error response.' };
  const error = jiraError(response.error);
  if (!error) return { ok: false, error: 'Invalid Jira error response.' };
  return { ok: true, value: { ok: false, error } };
}

/** Runtime-validate the transient sprint list before using it as view state. */
export function parseJiraSprintsResponse(
  input: unknown
): { ok: true; value: JiraSprintsResponse } | { ok: false; error: string } {
  const response = record(input);
  if (!response || typeof response.ok !== 'boolean') return { ok: false, error: 'Invalid Jira sprints response.' };
  if (!response.ok) return parseJiraReadError(response);
  if (
    typeof response.projectId !== 'string' ||
    typeof response.revision !== 'string' ||
    !Array.isArray(response.sprints)
  )
    return { ok: false, error: 'Invalid Jira sprints success response.' };
  const sprints: JiraSprint[] = [];
  for (const value of response.sprints) {
    const sprint = jiraSprint(value);
    if (!sprint) return { ok: false, error: 'Invalid Jira sprint.' };
    sprints.push(sprint);
  }
  return { ok: true, value: { ok: true, projectId: response.projectId, revision: response.revision, sprints } };
}

/** Runtime-validate the transient sprint issue list before using it as view state. */
export function parseJiraSprintIssuesResponse(
  input: unknown
): { ok: true; value: JiraSprintIssuesResponse } | { ok: false; error: string } {
  const response = record(input);
  if (!response || typeof response.ok !== 'boolean')
    return { ok: false, error: 'Invalid Jira sprint issues response.' };
  if (!response.ok) return parseJiraReadError(response);
  if (
    typeof response.projectId !== 'string' ||
    typeof response.revision !== 'string' ||
    typeof response.sprintId !== 'number' ||
    !Number.isInteger(response.sprintId) ||
    response.sprintId <= 0 ||
    !Array.isArray(response.issues)
  )
    return { ok: false, error: 'Invalid Jira sprint issues success response.' };
  const issues: JiraSprintIssue[] = [];
  for (const value of response.issues) {
    const issue = jiraSprintIssue(value);
    if (!issue) return { ok: false, error: 'Invalid Jira sprint issue.' };
    issues.push(issue);
  }
  return {
    ok: true,
    value: { ok: true, projectId: response.projectId, revision: response.revision, sprintId: response.sprintId, issues }
  };
}
