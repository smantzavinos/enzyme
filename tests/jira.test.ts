import { describe, expect, it, vi } from 'vitest';
import {
  filterUnlinkedJiraIssues,
  jiraIssueTypeFilter,
  parseJiraRefreshRequest,
  parseJiraRefreshResponse,
  parseJiraSprintIssuesResponse,
  parseJiraSprintsResponse,
  rankJiraSprints,
  normalizeJiraIssueKey
} from '../src/lib/jira';
import {
  JiraClient,
  JiraClientError,
  jiraBoardId,
  jiraConfiguration,
  jiraProjectKey
} from '../src/lib/server/jira-client';

const issue = (key: string, issueType: string, status: string, subtasks = 0, complete = 0) => ({
  key,
  fields: {
    summary: `${key} summary`,
    issuetype: { name: issueType },
    status: { name: status },
    subtasks: Array.from({ length: subtasks }, (_, index) => ({
      key: `${key}-${index + 1}`,
      fields: {
        summary: `${key} subtask ${index + 1}`,
        status: {
          name: index < complete ? 'Done' : 'Open',
          statusCategory: { key: index < complete ? 'done' : 'new' }
        }
      }
    }))
  }
});

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('Jira contracts', () => {
  it('normalizes keys and browse URLs without accepting arbitrary URLs', () => {
    expect(normalizeJiraIssueKey(' proj-123 ')).toBe('PROJ-123');
    expect(normalizeJiraIssueKey('https://jira.example.com/browse/proj-456?focused=true')).toBe('PROJ-456');
    expect(normalizeJiraIssueKey('https://jira.example.com/issues/PROJ-1')).toBeUndefined();
    expect(normalizeJiraIssueKey('not an issue')).toBeUndefined();
  });

  it('validates exact bounded refresh requests', () => {
    expect(parseJiraRefreshRequest({ itemIds: ['one', 'two'] })).toEqual({
      ok: true,
      value: { itemIds: ['one', 'two'] }
    });
    expect(parseJiraRefreshRequest({ itemIds: [] }).ok).toBe(false);
    expect(parseJiraRefreshRequest({ itemIds: ['one', 'one'] }).ok).toBe(false);
    expect(parseJiraRefreshRequest({ itemIds: ['one'], extra: true }).ok).toBe(false);
  });

  it('rejects malformed server responses before they reach overlay state', () => {
    expect(parseJiraRefreshResponse({ ok: true, projectId: 'project', revision: 'revision', results: {} }).ok).toBe(
      true
    );
    expect(
      parseJiraRefreshResponse({
        ok: true,
        projectId: 'project',
        revision: 'revision',
        results: { item: { ok: true, issueKey: 'PROJ-1', issue: { status: 'Open' } } }
      }).ok
    ).toBe(false);
  });

  it('classifies issue types, ranks sprints, and isolates unlinked issues', () => {
    expect(jiraIssueTypeFilter('Sub-task')).toBe('task');
    expect(jiraIssueTypeFilter('Improvement')).toBe('other');
    expect(
      rankJiraSprints([
        { id: 3, name: 'Closed old', state: 'closed', startDate: '2026-01-01' },
        { id: 1, name: 'Active', state: 'active', startDate: '2026-04-01' },
        { id: 2, name: 'Future', state: 'future', startDate: '2026-04-20' },
        { id: 1, name: 'Active duplicate', state: 'active' }
      ]).map((sprint) => sprint.id)
    ).toEqual([1, 2, 3]);
    expect(
      filterUnlinkedJiraIssues(
        [
          {
            key: 'PROJ-1',
            url: 'https://jira.example.com/browse/PROJ-1',
            summary: 'Linked',
            issueType: 'Story',
            status: 'Open'
          },
          {
            key: 'PROJ-2',
            url: 'https://jira.example.com/browse/PROJ-2',
            summary: 'Bug',
            issueType: 'Bug',
            status: 'Open'
          },
          {
            key: 'PROJ-3',
            url: 'https://jira.example.com/browse/PROJ-3',
            summary: 'Epic',
            issueType: 'Epic',
            status: 'Open'
          }
        ],
        ['PROJ-1'],
        ['bug']
      ).map((issue) => issue.key)
    ).toEqual(['PROJ-2']);
  });

  it('validates sprint list and sprint issue responses', () => {
    expect(
      parseJiraSprintsResponse({
        ok: true,
        projectId: 'project',
        revision: 'revision',
        sprints: [{ id: 42, name: 'Sprint 42', state: 'active' }]
      }).ok
    ).toBe(true);
    expect(
      parseJiraSprintsResponse({ ok: true, projectId: 'project', revision: 'revision', sprints: [{ id: 0 }] }).ok
    ).toBe(false);
    expect(
      parseJiraSprintIssuesResponse({
        ok: true,
        projectId: 'project',
        revision: 'revision',
        sprintId: 42,
        issues: [
          {
            key: 'PROJ-1',
            url: 'https://jira.example.com/browse/PROJ-1',
            summary: 'Work',
            issueType: 'Story',
            status: 'Open'
          }
        ]
      }).ok
    ).toBe(true);
  });

  it('requires a valid HTTP Jira URL and PAT', () => {
    expect(jiraConfiguration({ ENZYME_JIRA_BASE_URL: 'https://jira.example.com/', ENZYME_JIRA_PAT: 'secret' })).toEqual(
      { baseUrl: 'https://jira.example.com', pat: 'secret' }
    );
    expect(jiraConfiguration({ ENZYME_JIRA_BASE_URL: 'file:///tmp/jira', ENZYME_JIRA_PAT: 'secret' })).toBeUndefined();
    expect(
      jiraConfiguration({ ENZYME_JIRA_BASE_URL: 'http://jira.example.com', ENZYME_JIRA_PAT: 'secret' })
    ).toBeUndefined();
    expect(
      jiraConfiguration({ ENZYME_JIRA_BASE_URL: 'https://user:password@jira.example.com', ENZYME_JIRA_PAT: 'secret' })
    ).toBeUndefined();
    expect(jiraConfiguration({ ENZYME_JIRA_BASE_URL: 'https://jira.example.com' })).toBeUndefined();
    expect(jiraBoardId({ ENZYME_JIRA_BOARD_ID: '42' })).toBe(42);
    expect(jiraBoardId({ ENZYME_JIRA_BOARD_ID: '0' })).toBeUndefined();
    expect(jiraProjectKey({ ENZYME_JIRA_PROJECT_KEY: 'proj' })).toBe('PROJ');
    expect(jiraProjectKey({ ENZYME_JIRA_PROJECT_KEY: 'bad key' })).toBeUndefined();
  });
});

describe('Jira Data Center client', () => {
  it('batches base fields and derives paginated Epic counts', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST')
        return response({ issues: [issue('PROJ-1', 'Epic', 'In Progress')], startAt: 0, total: 1 });
      return response({
        issues: [
          issue('PROJ-2', 'Story', 'Open', 3, 2),
          issue('PROJ-3', 'Task', 'Done'),
          issue('PROJ-4', 'Bug', 'Open')
        ],
        startAt: 0,
        total: 3
      });
    });
    const client = new JiraClient({ baseUrl: 'https://jira.example.com', pat: 'secret' }, fetcher, 1_000);

    const issues = await client.issues(['PROJ-1']);
    const epic = issues.get('PROJ-1');
    expect(epic).toBeDefined();
    if (!epic) return;
    expect(await client.overlay(epic)).toEqual({
      key: 'PROJ-1',
      url: 'https://jira.example.com/browse/PROJ-1',
      summary: 'PROJ-1 summary',
      issueType: 'Epic',
      status: 'In Progress',
      details: {
        kind: 'epic',
        stories: 1,
        tasks: 1,
        bugs: 1,
        storySubtasks: {
          total: 3,
          complete: 2,
          items: [
            {
              key: 'PROJ-2-1',
              url: 'https://jira.example.com/browse/PROJ-2-1',
              summary: 'PROJ-2 subtask 1',
              status: 'Done',
              complete: true,
              parentKey: 'PROJ-2'
            },
            {
              key: 'PROJ-2-2',
              url: 'https://jira.example.com/browse/PROJ-2-2',
              summary: 'PROJ-2 subtask 2',
              status: 'Done',
              complete: true,
              parentKey: 'PROJ-2'
            },
            {
              key: 'PROJ-2-3',
              url: 'https://jira.example.com/browse/PROJ-2-3',
              summary: 'PROJ-2 subtask 3',
              status: 'Open',
              complete: false,
              parentKey: 'PROJ-2'
            }
          ]
        }
      }
    });
    const searchRequest = fetcher.mock.calls[0];
    expect(searchRequest?.[0]).toBe('https://jira.example.com/rest/api/2/search');
    expect(searchRequest?.[1]?.headers).toMatchObject({ authorization: 'Bearer secret' });
  });

  it('reports direct subtasks for Story and Improvement issue types', async () => {
    const client = new JiraClient(
      { baseUrl: 'https://jira.example.com', pat: 'secret' },
      async () =>
        response({
          issues: [issue('PROJ-2', 'Story', 'Open', 2, 1), issue('PROJ-3', 'Improvement', 'In Progress', 4, 3)],
          startAt: 0,
          total: 2
        }),
      1_000
    );
    const issues = await client.issues(['PROJ-2', 'PROJ-3']);
    const story = issues.get('PROJ-2');
    const improvement = issues.get('PROJ-3');
    expect(story && (await client.overlay(story)).details).toMatchObject({
      kind: 'story',
      subtasks: { total: 2, complete: 1 }
    });
    expect(improvement && (await client.overlay(improvement)).details).toMatchObject({
      kind: 'improvement',
      subtasks: { total: 4, complete: 3 }
    });
  });

  it('maps Jira authentication failures without exposing response bodies', async () => {
    const client = new JiraClient(
      { baseUrl: 'https://jira.example.com', pat: 'secret' },
      async () => response({ message: 'sensitive' }, 401),
      1_000
    );
    await expect(client.issues(['PROJ-1'])).rejects.toEqual(
      new JiraClientError('jira-authentication-failed', 'Jira rejected the configured personal access token.')
    );
  });

  it('lists boards, skips kanban sprint endpoints, and pages sprint issues', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/rest/agile/1.0/board?') && url.includes('projectKeyOrId=PROJ'))
        return response({ values: [{ id: 7, name: 'PROJ board' }], startAt: 0, isLast: true });
      if (url.includes('/rest/agile/1.0/board/7/sprint')) return response({}, 400);
      if (url.includes('/rest/agile/1.0/board/8/sprint'))
        return response({
          values: [{ id: 42, name: 'Sprint 42', state: 'active', startDate: '2026-04-01T00:00:00.000Z' }],
          startAt: 0,
          isLast: true
        });
      if (url.includes('/rest/agile/1.0/sprint/42/issue'))
        return response({ issues: [issue('PROJ-9', 'Story', 'Open')], startAt: 0, total: 1 });
      return response({}, 500);
    });
    const client = new JiraClient({ baseUrl: 'https://jira.example.com', pat: 'secret' }, fetcher, 1_000);
    expect(await client.boards('PROJ')).toEqual([{ id: 7, name: 'PROJ board' }]);
    expect(await client.boardSprints(7)).toEqual([]);
    expect(await client.boardSprints(8)).toEqual([
      { id: 42, name: 'Sprint 42', state: 'active', startDate: '2026-04-01T00:00:00.000Z' }
    ]);
    expect(await client.sprintIssues(42)).toEqual([
      {
        key: 'PROJ-9',
        url: 'https://jira.example.com/browse/PROJ-9',
        summary: 'PROJ-9 summary',
        issueType: 'Story',
        status: 'Open'
      }
    ]);
  });
});
