import { parseBoard } from './backlog';
import type { PlanApplication } from './plan-view';
import {
  parseGitHubExecutionResponse,
  parseGitHubIssueDetailsResponse,
  parseGitHubMutationItemResponse,
  parseGitHubOrgProjectsResponse,
  parseGitHubPeopleSummaryResponse,
  parseGitHubProjectSchemaResponse,
  parseGitHubReconcileResponse,
  parseGitHubRefreshResponse,
  parseGitHubStatusResponse
} from './github';
import { parseJiraRefreshResponse, parseJiraSprintIssuesResponse, parseJiraSprintsResponse } from './jira';
import { validateProject } from './validation';

function record(input: unknown): Record<string, unknown> {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid server response.');
  return input as Record<string, unknown>;
}

async function requestJson(url: string, options?: RequestInit): Promise<unknown> {
  const response = await fetch(url, options);
  const input: unknown = await response.json();
  const body = record(input);
  if (!response.ok || body.ok === false) {
    const error = record(body.error);
    throw new Error(typeof error.message === 'string' ? error.message : 'Request failed.');
  }
  return input;
}

const post = (body: unknown, signal?: AbortSignal): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
  ...(signal ? { signal } : {})
});

/** Live-app transport only. The offline entry point must not import this module. */
export function createPlanApplication(selectedProject: () => string): PlanApplication {
  const query = () => `project=${encodeURIComponent(selectedProject())}`;
  return {
    async execute(command, expectedRevision) {
      const body = record(await requestJson(`/api/project?${query()}`, post({ expectedRevision, command })));
      const project = validateProject(body.project);
      if (
        body.ok !== true ||
        !project.ok ||
        typeof body.revision !== 'string' ||
        (body.affectedItemId !== undefined && typeof body.affectedItemId !== 'string')
      )
        throw new Error('Invalid command response.');
      return { ok: true, project: project.value, revision: body.revision, affectedItemId: body.affectedItemId };
    },
    async createProject(request) {
      const body = record(await requestJson('/api/projects', post(request)));
      if (body.ok !== true || typeof body.project !== 'string') throw new Error('Invalid project creation response.');
      return { ok: true, project: body.project };
    },
    async refreshJira(itemIds, signal) {
      const parsed = parseJiraRefreshResponse(
        await requestJson(`/api/jira/refresh?${query()}`, post({ itemIds }, signal))
      );
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.value;
    },
    async loadSprints() {
      const parsed = parseJiraSprintsResponse(await requestJson(`/api/jira/sprints?${query()}`));
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.value;
    },
    async loadSprintIssues(sprintId) {
      const parsed = parseJiraSprintIssuesResponse(await requestJson(`/api/jira/sprints/${sprintId}?${query()}`));
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.value;
    },
    async githubStatus() {
      const parsed = parseGitHubStatusResponse(await requestJson('/api/github/status'));
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.value;
    },
    async listOrgGitHubProjects(org) {
      const parsed = parseGitHubOrgProjectsResponse(
        await requestJson(`/api/github/projects?org=${encodeURIComponent(org)}`)
      );
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.value;
    },
    async getGitHubProjectSchema(projectId) {
      const parsed = parseGitHubProjectSchemaResponse(
        await requestJson(`/api/github/projects/${encodeURIComponent(projectId)}/schema`)
      );
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.value;
    },
    async refreshGitHub(itemIds, signal) {
      const parsed = parseGitHubRefreshResponse(
        await requestJson(`/api/github/refresh?${query()}`, post({ itemIds }, signal))
      );
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.value;
    },
    async createAndLinkGitHubIssue(request) {
      const body = record(await requestJson(`/api/github/issues/create-and-link?${query()}`, post(request)));
      const project = validateProject(body.project);
      const parsedIssue = parseGitHubMutationItemResponse({ ok: true, issue: body.issue });
      if (
        body.ok !== true ||
        !project.ok ||
        typeof body.revision !== 'string' ||
        typeof body.affectedItemId !== 'string' ||
        !parsedIssue.ok ||
        !parsedIssue.value.ok
      )
        throw new Error('Invalid create-and-link GitHub issue response.');
      return {
        ok: true,
        project: project.value,
        revision: body.revision,
        affectedItemId: body.affectedItemId,
        issue: parsedIssue.value.issue
      };
    },
    async reconcileGitHub() {
      const parsed = parseGitHubReconcileResponse(await requestJson(`/api/github/reconcile?${query()}`));
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.value;
    },
    async updateGitHubFixVersion(request) {
      const parsed = parseGitHubMutationItemResponse(
        await requestJson(`/api/github/items/fix-version?${query()}`, post(request))
      );
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.value;
    },
    backlog: {
      async load() {
        return parseBoard(await requestJson(`/api/github/backlog?${query()}`));
      },
      async change(change) {
        const result = record(await requestJson(`/api/github/backlog?${query()}`, post(change)));
        if (result.ok !== true) throw new Error('Invalid backlog update response.');
      }
    },
    async loadGitHubExecution(options) {
      const params = new URLSearchParams({ project: selectedProject() });
      if (options?.forceRefresh) params.set('refresh', '1');
      for (const fixVersion of options?.fixVersions ?? []) {
        const trimmed = fixVersion.trim();
        if (trimmed) params.append('fixVersion', trimmed);
      }
      const parsed = parseGitHubExecutionResponse(await requestJson(`/api/github/execution?${params}`));
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.value;
    },
    async updateGitHubStatus(request) {
      const parsed = parseGitHubMutationItemResponse(
        await requestJson(`/api/github/items/status?${query()}`, post(request))
      );
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.value;
    },
    async updateGitHubAssignees(request) {
      const parsed = parseGitHubMutationItemResponse(
        await requestJson(`/api/github/items/assignees?${query()}`, post(request))
      );
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.value;
    },
    async loadGitHubIssueDetails(repo, number, options) {
      const [owner, name] = repo.split('/');
      if (!owner || !name) throw new Error('Invalid GitHub repository.');
      const params = new URLSearchParams({ project: selectedProject() });
      if (options?.forceRefresh) params.set('refresh', '1');
      const parsed = parseGitHubIssueDetailsResponse(
        await requestJson(
          `/api/github/issues/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${number}/details?${params}`
        )
      );
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.value;
    },
    async loadGitHubPeopleSummary(since, until, options) {
      const params = new URLSearchParams({ project: selectedProject() });
      if (since) params.set('since', since);
      if (until) params.set('until', until);
      if (options?.forceRefresh) params.set('refresh', '1');
      const parsed = parseGitHubPeopleSummaryResponse(await requestJson(`/api/github/people-summary?${params}`));
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.value;
    },
    switchProject(filename) {
      // Only replace the query on this page; the target origin/path cannot be supplied by the caller.
      window.location.search = new URLSearchParams({ project: filename }).toString();
    },
    reload() {
      window.location.reload();
    },
    async exportHtml(expectedRevision) {
      const filename = selectedProject();
      const parameters = new URLSearchParams({ project: filename, expectedRevision });
      const response = await fetch(`/api/export?${parameters}`);
      if (!response.ok) {
        const input: unknown = await response.json();
        const error = record(record(input).error);
        throw new Error(typeof error.message === 'string' ? error.message : 'Export failed.');
      }
      if (!response.headers.get('content-type')?.startsWith('text/html')) throw new Error('Invalid export response.');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `${filename.replace(/\.json$/i, '')}-plan.html`;
      document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
        URL.revokeObjectURL(url);
      }
    }
  };
}
