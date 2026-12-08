import type {
  JiraIssueDetails,
  JiraIssueOverlay,
  JiraSprint,
  JiraSprintIssue,
  JiraSprintState,
  JiraSubtask,
  JiraSubtaskSummary
} from '$lib/jira';
import { nativeFetch } from '$lib/server/native-fetch';

export interface JiraConfiguration {
  baseUrl: string;
  pat: string;
}

export type JiraFetch = typeof fetch;

interface RawSubtask {
  key: string;
  summary: string;
  status: string;
  complete: boolean;
}

interface RawIssue {
  key: string;
  summary: string;
  issueType: string;
  status: string;
  subtasks: RawSubtask[];
}

export class JiraClientError extends Error {
  constructor(
    readonly code: 'jira-authentication-failed' | 'jira-unavailable' | 'jira-invalid-response',
    message: string
  ) {
    super(message);
  }
}

export function jiraBoardId(environment: Record<string, string | undefined> = process.env): number | undefined {
  const raw = environment.ENZYME_JIRA_BOARD_ID?.trim();
  if (!raw || !/^\d+$/.test(raw)) return undefined;
  const id = Number(raw);
  return id > 0 ? id : undefined;
}

export function jiraProjectKey(environment: Record<string, string | undefined> = process.env): string | undefined {
  const raw = environment.ENZYME_JIRA_PROJECT_KEY?.trim().toUpperCase();
  return raw && /^[A-Z][A-Z0-9_]*$/.test(raw) ? raw : undefined;
}

export function jiraConfiguration(
  environment: Record<string, string | undefined> = process.env
): JiraConfiguration | undefined {
  const baseUrl = environment.ENZYME_JIRA_BASE_URL?.trim();
  const pat = environment.ENZYME_JIRA_PAT?.trim();
  if (!baseUrl || !pat) return undefined;
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return undefined;
    return { baseUrl: url.toString().replace(/\/$/, ''), pat };
  } catch {
    return undefined;
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function parseSubtask(value: unknown): RawSubtask | undefined {
  const subtask = record(value);
  const fields = record(subtask?.fields);
  const status = record(fields?.status);
  const statusCategory = record(status?.statusCategory);
  if (
    typeof subtask?.key !== 'string' ||
    typeof fields?.summary !== 'string' ||
    typeof status?.name !== 'string' ||
    typeof statusCategory?.key !== 'string'
  )
    return undefined;
  return {
    key: subtask.key.toUpperCase(),
    summary: fields.summary,
    status: status.name,
    complete: statusCategory.key.toLowerCase() === 'done'
  };
}

function parseIssue(value: unknown): RawIssue | undefined {
  const issue = record(value);
  const fields = record(issue?.fields);
  const issueType = record(fields?.issuetype);
  const status = record(fields?.status);
  if (
    typeof issue?.key !== 'string' ||
    typeof fields?.summary !== 'string' ||
    typeof issueType?.name !== 'string' ||
    typeof status?.name !== 'string'
  )
    return undefined;
  const rawSubtasks: unknown[] = Array.isArray(fields.subtasks) ? fields.subtasks : [];
  const subtasks: RawSubtask[] = [];
  for (const value of rawSubtasks) {
    const subtask = parseSubtask(value);
    if (!subtask) return undefined;
    subtasks.push(subtask);
  }
  return {
    key: issue.key.toUpperCase(),
    summary: fields.summary,
    issueType: issueType.name,
    status: status.name,
    subtasks
  };
}

function parseBoard(value: unknown): { id: number; name: string } | undefined {
  const board = record(value);
  if (!board || typeof board.id !== 'number' || !Number.isInteger(board.id) || board.id <= 0) return undefined;
  if (typeof board.name !== 'string') return undefined;
  return { id: board.id, name: board.name };
}

function parseSprintState(value: unknown): JiraSprintState {
  return value === 'active' || value === 'future' || value === 'closed' ? value : 'unknown';
}

function parseSprint(value: unknown): JiraSprint | undefined {
  const sprint = record(value);
  if (!sprint || typeof sprint.id !== 'number' || !Number.isInteger(sprint.id) || sprint.id <= 0) return undefined;
  if (typeof sprint.name !== 'string' || !sprint.name.trim()) return undefined;
  return {
    id: sprint.id,
    name: sprint.name,
    state: parseSprintState(sprint.state),
    ...(typeof sprint.startDate === 'string' && sprint.startDate ? { startDate: sprint.startDate } : {}),
    ...(typeof sprint.endDate === 'string' && sprint.endDate ? { endDate: sprint.endDate } : {})
  };
}

function parseValuesPage<T>(
  value: unknown,
  parseValue: (entry: unknown) => T | undefined
): { values: T[]; startAt: number; isLast: boolean } | undefined {
  const page = record(value);
  if (!page || !Array.isArray(page.values)) return undefined;
  const values: T[] = [];
  for (const entry of page.values) {
    const parsed = parseValue(entry);
    if (!parsed) return undefined;
    values.push(parsed);
  }
  return {
    values,
    startAt: typeof page.startAt === 'number' ? page.startAt : 0,
    isLast: page.isLast === true || !values.length
  };
}

function parseIssuePage(value: unknown): { issues: RawIssue[]; startAt: number; total: number } | undefined {
  const page = record(value);
  if (!page || !Array.isArray(page.issues)) return undefined;
  const issues: RawIssue[] = [];
  for (const value of page.issues) {
    const issue = parseIssue(value);
    if (!issue) return undefined;
    issues.push(issue);
  }
  const startAt = typeof page.startAt === 'number' ? page.startAt : 0;
  const total = typeof page.total === 'number' ? page.total : issues.length;
  return { issues, startAt, total };
}

export class JiraClient {
  readonly #baseUrl: string;

  constructor(
    private readonly configuration: JiraConfiguration,
    private readonly fetcher: JiraFetch = nativeFetch,
    private readonly timeoutMs = 10_000
  ) {
    this.#baseUrl = configuration.baseUrl.replace(/\/$/, '');
  }

  async #request(path: string, init?: RequestInit, options?: { allowStatuses?: readonly number[] }): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetcher(`${this.#baseUrl}${path}`, {
        ...init,
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${this.configuration.pat}`,
          ...init?.headers
        },
        signal: AbortSignal.timeout(this.timeoutMs)
      });
    } catch {
      throw new JiraClientError('jira-unavailable', 'Jira could not be reached before the request timed out.');
    }
    if (response.status === 401 || response.status === 403)
      throw new JiraClientError('jira-authentication-failed', 'Jira rejected the configured personal access token.');
    if (options?.allowStatuses?.includes(response.status)) return undefined;
    if (!response.ok) throw new JiraClientError('jira-unavailable', `Jira returned HTTP ${response.status}.`);
    try {
      const input: unknown = await response.json();
      return input;
    } catch {
      throw new JiraClientError('jira-invalid-response', 'Jira returned malformed JSON.');
    }
  }

  async issues(issueKeys: string[]): Promise<Map<string, RawIssue>> {
    if (!issueKeys.length) return new Map();
    const input = await this.#request('/rest/api/2/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jql: `key in (${issueKeys.join(',')})`,
        fields: ['summary', 'issuetype', 'status', 'subtasks'],
        maxResults: issueKeys.length
      })
    });
    const page = parseIssuePage(input);
    if (!page) throw new JiraClientError('jira-invalid-response', 'Jira returned an unexpected issue search response.');
    return new Map(page.issues.map((issue) => [issue.key, issue]));
  }

  async boards(projectKey?: string): Promise<{ id: number; name: string }[]> {
    const boards: { id: number; name: string }[] = [];
    let startAt = 0;
    const query = projectKey ? `projectKeyOrId=${encodeURIComponent(projectKey)}` : 'type=scrum';
    while (boards.length < 20) {
      const input = await this.#request(`/rest/agile/1.0/board?${query}&startAt=${startAt}&maxResults=50`);
      const page = parseValuesPage(input, parseBoard);
      if (!page) throw new JiraClientError('jira-invalid-response', 'Jira returned an unexpected board list.');
      boards.push(...page.values);
      startAt = page.startAt + page.values.length;
      if (page.isLast || !page.values.length) break;
    }
    return boards.slice(0, 20);
  }

  async boardSprints(boardId: number): Promise<JiraSprint[]> {
    const sprints: JiraSprint[] = [];
    let startAt = 0;
    while (sprints.length < 100) {
      const input = await this.#request(
        `/rest/agile/1.0/board/${boardId}/sprint?state=active,future,closed&startAt=${startAt}&maxResults=50`,
        undefined,
        { allowStatuses: [400, 404] }
      );
      if (input === undefined) return [];
      const page = parseValuesPage(input, parseSprint);
      if (!page) throw new JiraClientError('jira-invalid-response', 'Jira returned an unexpected sprint list.');
      sprints.push(...page.values);
      startAt = page.startAt + page.values.length;
      if (page.isLast || !page.values.length) break;
    }
    return sprints;
  }

  async sprintIssues(sprintId: number): Promise<JiraSprintIssue[]> {
    const issues: JiraSprintIssue[] = [];
    let startAt = 0;
    while (issues.length < 500) {
      const input = await this.#request(
        `/rest/agile/1.0/sprint/${sprintId}/issue?fields=summary,issuetype,status&startAt=${startAt}&maxResults=50`
      );
      const page = parseIssuePage(input);
      if (!page) throw new JiraClientError('jira-invalid-response', 'Jira returned an unexpected sprint issue list.');
      for (const issue of page.issues) {
        issues.push({
          key: issue.key,
          url: `${this.#baseUrl}/browse/${encodeURIComponent(issue.key)}`,
          summary: issue.summary,
          issueType: issue.issueType,
          status: issue.status
        });
      }
      startAt = page.startAt + page.issues.length;
      if (!page.issues.length || startAt >= page.total || issues.length >= 500) break;
    }
    return issues.slice(0, 500);
  }

  #subtaskSummary(subtasks: RawSubtask[], parentKey?: string): JiraSubtaskSummary {
    const items: JiraSubtask[] = subtasks.map((subtask) => ({
      ...subtask,
      url: `${this.#baseUrl}/browse/${encodeURIComponent(subtask.key)}`,
      ...(parentKey ? { parentKey } : {})
    }));
    return { total: items.length, complete: items.filter((item) => item.complete).length, items };
  }

  async epicDetails(issueKey: string): Promise<Extract<JiraIssueDetails, { kind: 'epic' }>> {
    const counts: Extract<JiraIssueDetails, { kind: 'epic' }> = {
      kind: 'epic',
      stories: 0,
      tasks: 0,
      bugs: 0,
      storySubtasks: { total: 0, complete: 0, items: [] }
    };
    let startAt = 0;
    while (true) {
      const input = await this.#request(
        `/rest/agile/1.0/epic/${encodeURIComponent(issueKey)}/issue?fields=summary,issuetype,status,subtasks&startAt=${startAt}&maxResults=100`
      );
      const page = parseIssuePage(input);
      if (!page)
        throw new JiraClientError('jira-invalid-response', 'Jira returned an unexpected Epic children response.');
      page.issues.forEach((issue) => {
        const type = issue.issueType.toLowerCase();
        if (type === 'story') {
          counts.stories += 1;
          const subtasks = this.#subtaskSummary(issue.subtasks, issue.key);
          counts.storySubtasks.total += subtasks.total;
          counts.storySubtasks.complete += subtasks.complete;
          counts.storySubtasks.items.push(...subtasks.items);
        } else if (type === 'task') counts.tasks += 1;
        else if (type === 'bug') counts.bugs += 1;
      });
      startAt = page.startAt + page.issues.length;
      if (!page.issues.length || startAt >= page.total) return counts;
    }
  }

  async overlay(issue: RawIssue): Promise<JiraIssueOverlay> {
    const type = issue.issueType.toLowerCase();
    const details: JiraIssueDetails =
      type === 'epic'
        ? await this.epicDetails(issue.key)
        : type === 'story' || type === 'improvement'
          ? { kind: type, subtasks: this.#subtaskSummary(issue.subtasks) }
          : { kind: 'other' };
    return {
      key: issue.key,
      url: `${this.#baseUrl}/browse/${encodeURIComponent(issue.key)}`,
      summary: issue.summary,
      issueType: issue.issueType,
      status: issue.status,
      details
    };
  }
}
