import { env } from '$env/dynamic/private';
import {
  rankJiraSprints,
  type JiraItemResult,
  type JiraRefreshResponse,
  type JiraSprintIssuesResponse,
  type JiraSprintsResponse
} from '$lib/jira';
import { allItems } from '$lib/wbs';
import {
  JiraClient,
  JiraClientError,
  jiraBoardId,
  jiraConfiguration,
  jiraProjectKey,
  type JiraConfiguration,
  type JiraFetch
} from './jira-client';
import { loadProject } from './project-service';

export interface JiraServiceDependencies {
  configuration?: JiraConfiguration;
  fetcher?: JiraFetch;
  environment?: Record<string, string | undefined>;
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

export async function refreshJira(
  projectFile: string,
  itemIds: string[],
  dependencies: JiraServiceDependencies = {}
): Promise<JiraRefreshResponse> {
  const loaded = await loadProject(projectFile);
  if (!loaded.ok)
    return {
      ok: false,
      error: { code: 'project-not-found', message: loaded.error.message, details: loaded.error.details }
    };
  const configuration = dependencies.configuration ?? jiraConfiguration(env);
  if (!configuration)
    return {
      ok: false,
      error: {
        code: 'jira-not-configured',
        message: 'Set ENZYME_JIRA_BASE_URL and ENZYME_JIRA_PAT before refreshing Jira.'
      }
    };

  const byId = new Map(allItems(loaded.snapshot.project).map((item) => [item.id, item]));
  const results: Record<string, JiraItemResult> = {};
  const idsByIssueKey = new Map<string, string[]>();
  itemIds.forEach((itemId) => {
    const item = byId.get(itemId);
    if (!item) {
      results[itemId] = { ok: false, error: { code: 'item-not-found', message: 'Work item no longer exists.' } };
      return;
    }
    if (!item.jira) {
      results[itemId] = {
        ok: false,
        error: { code: 'jira-link-not-found', message: 'Work item is not linked to Jira.' }
      };
      return;
    }
    const ids = idsByIssueKey.get(item.jira.issueKey) ?? [];
    ids.push(itemId);
    idsByIssueKey.set(item.jira.issueKey, ids);
  });

  const client = new JiraClient(configuration, dependencies.fetcher);
  let issues: Awaited<ReturnType<JiraClient['issues']>>;
  try {
    issues = await client.issues([...idsByIssueKey.keys()]);
  } catch (error) {
    const failure =
      error instanceof JiraClientError
        ? error
        : new JiraClientError('jira-unavailable', 'Jira refresh failed unexpectedly.');
    return { ok: false, error: { code: failure.code, message: failure.message } };
  }

  await mapConcurrent([...idsByIssueKey.entries()], 4, async ([issueKey, linkedItemIds]) => {
    const issue = issues.get(issueKey);
    if (!issue) {
      linkedItemIds.forEach((itemId) => {
        results[itemId] = {
          ok: false,
          issueKey,
          error: { code: 'jira-issue-not-found', message: `Jira issue ${issueKey} was not found or is not visible.` }
        };
      });
      return;
    }
    try {
      const overlay = await client.overlay(issue);
      linkedItemIds.forEach((itemId) => {
        results[itemId] = { ok: true, issueKey, issue: overlay };
      });
    } catch (error) {
      const failure =
        error instanceof JiraClientError
          ? error
          : new JiraClientError('jira-unavailable', `Jira issue ${issueKey} could not be refreshed.`);
      linkedItemIds.forEach((itemId) => {
        results[itemId] = { ok: false, issueKey, error: { code: failure.code, message: failure.message } };
      });
    }
  });

  return {
    ok: true,
    projectId: loaded.snapshot.project.projectId,
    revision: loaded.snapshot.revision,
    results
  };
}

function jiraFailure(error: unknown): { code: string; message: string } {
  const failure =
    error instanceof JiraClientError
      ? error
      : new JiraClientError('jira-unavailable', 'Jira request failed unexpectedly.');
  return { code: failure.code, message: failure.message };
}

function linkedProjectKeys(projectFileItems: ReturnType<typeof allItems>): string[] {
  const keys = new Set<string>();
  projectFileItems.forEach((item) => {
    const issueKey = item.jira?.issueKey;
    const projectKey = issueKey?.split('-')[0];
    if (projectKey) keys.add(projectKey);
  });
  return [...keys];
}

async function configuredClient(
  projectFile: string,
  dependencies: JiraServiceDependencies
): Promise<
  | { ok: true; client: JiraClient; projectId: string; revision: string; projectKeys: string[] }
  | { ok: false; error: { code: string; message: string; details?: string[] } }
> {
  const loaded = await loadProject(projectFile);
  if (!loaded.ok)
    return {
      ok: false,
      error: { code: 'project-not-found', message: loaded.error.message, details: loaded.error.details }
    };
  const environment = dependencies.environment ?? env;
  const configuration = dependencies.configuration ?? jiraConfiguration(environment);
  if (!configuration)
    return {
      ok: false,
      error: {
        code: 'jira-not-configured',
        message: 'Set ENZYME_JIRA_BASE_URL and ENZYME_JIRA_PAT before querying Jira sprints.'
      }
    };
  return {
    ok: true,
    client: new JiraClient(configuration, dependencies.fetcher),
    projectId: loaded.snapshot.project.projectId,
    revision: loaded.snapshot.revision,
    projectKeys: linkedProjectKeys(allItems(loaded.snapshot.project))
  };
}

export async function listJiraSprints(
  projectFile: string,
  dependencies: JiraServiceDependencies = {}
): Promise<JiraSprintsResponse> {
  const prepared = await configuredClient(projectFile, dependencies);
  if (!prepared.ok) return prepared;
  const environment = dependencies.environment ?? env;
  const boardId = jiraBoardId(environment);
  const projectKey = jiraProjectKey(environment);
  const boardIds = new Set<number>();
  try {
    if (boardId) boardIds.add(boardId);
    else {
      const keys = [...new Set([...prepared.projectKeys, ...(projectKey ? [projectKey] : [])])];
      if (!keys.length)
        return {
          ok: false,
          error: {
            code: 'jira-board-not-found',
            message:
              'Set ENZYME_JIRA_BOARD_ID or ENZYME_JIRA_PROJECT_KEY, or link a Jira issue so Enzyme can find a board.'
          }
        };
      await mapConcurrent(keys, 4, async (key) => {
        const boards = await prepared.client.boards(key);
        boards.forEach((board) => boardIds.add(board.id));
      });
    }
    if (!boardIds.size)
      return {
        ok: false,
        error: {
          code: 'jira-board-not-found',
          message: 'No Jira Software board was found for the configured project.'
        }
      };
    const collected: Awaited<ReturnType<JiraClient['boardSprints']>> = [];
    await mapConcurrent([...boardIds].slice(0, 20), 4, async (id) => {
      collected.push(...(await prepared.client.boardSprints(id)));
    });
    return {
      ok: true,
      projectId: prepared.projectId,
      revision: prepared.revision,
      sprints: rankJiraSprints(collected)
    };
  } catch (error) {
    return { ok: false, error: jiraFailure(error) };
  }
}

export async function listJiraSprintIssues(
  projectFile: string,
  sprintId: number,
  dependencies: JiraServiceDependencies = {}
): Promise<JiraSprintIssuesResponse> {
  const prepared = await configuredClient(projectFile, dependencies);
  if (!prepared.ok) return prepared;
  try {
    const issues = await prepared.client.sprintIssues(sprintId);
    return {
      ok: true,
      projectId: prepared.projectId,
      revision: prepared.revision,
      sprintId,
      issues
    };
  } catch (error) {
    return { ok: false, error: jiraFailure(error) };
  }
}
