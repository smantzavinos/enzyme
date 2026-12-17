import type { BacklogApplication } from './backlog';
import type { CommandResponse, WbsCommand } from './commands';
import type {
  GitHubCreateAndLinkResponse,
  GitHubExecutionResponse,
  GitHubIssueDetailsResponse,
  GitHubMutationItemResponse,
  GitHubOrgProjectsResponse,
  GitHubPeopleSummaryResponse,
  GitHubProjectSchemaResponse,
  GitHubReconcileResponse,
  GitHubRefreshResponse,
  GitHubStatusResponse
} from './github';
import type { CreateProjectRequest, CreateProjectResponse } from './project-management';
import type { JiraRefreshResponse, JiraSprintsResponse, JiraSprintIssuesResponse } from './jira';
import type { WbsProject } from './wbs';

/** Serializable input shared by the live page and the offline viewer. */
export type PlanViewData =
  | {
      ok: true;
      project: WbsProject;
      revision: string;
      path?: string;
      projects: string[];
      selectedProject: string;
    }
  | {
      ok: false;
      error: { message: string; path?: string; details?: string[] };
      projects: string[];
      selectedProject: string;
    };

/** Omitted entirely in read-only mode. The view itself never performs I/O. */
export interface PlanApplication {
  backlog?: BacklogApplication;
  execute: (command: WbsCommand, expectedRevision: string) => Promise<CommandResponse>;
  createProject: (request: CreateProjectRequest) => Promise<CreateProjectResponse>;
  refreshJira: (itemIds: string[], signal: AbortSignal) => Promise<JiraRefreshResponse>;
  loadSprints: () => Promise<JiraSprintsResponse>;
  loadSprintIssues: (sprintId: number) => Promise<JiraSprintIssuesResponse>;
  githubStatus: () => Promise<GitHubStatusResponse>;
  listOrgGitHubProjects: (org: string) => Promise<GitHubOrgProjectsResponse>;
  getGitHubProjectSchema: (projectId: string) => Promise<GitHubProjectSchemaResponse>;
  refreshGitHub: (itemIds: string[], signal: AbortSignal) => Promise<GitHubRefreshResponse>;
  createAndLinkGitHubIssue: (request: {
    expectedRevision: string;
    itemId: string;
    title: string;
    body?: string;
    repo?: string;
    statusOptionId?: string;
    assignees?: string[];
  }) => Promise<GitHubCreateAndLinkResponse>;
  reconcileGitHub: () => Promise<GitHubReconcileResponse>;
  updateGitHubFixVersion: (request: {
    repo: string;
    number: number;
    fixVersion: string | null;
  }) => Promise<GitHubMutationItemResponse>;
  loadGitHubExecution: (options?: {
    forceRefresh?: boolean;
    fixVersions?: string[];
  }) => Promise<GitHubExecutionResponse>;
  updateGitHubStatus: (request: {
    repo: string;
    number: number;
    projectItemId?: string;
    statusOptionId: string;
  }) => Promise<GitHubMutationItemResponse>;
  updateGitHubAssignees: (request: {
    repo: string;
    number: number;
    assignees: string[];
  }) => Promise<GitHubMutationItemResponse>;
  loadGitHubIssueDetails: (
    repo: string,
    number: number,
    options?: { forceRefresh?: boolean }
  ) => Promise<GitHubIssueDetailsResponse>;
  loadGitHubPeopleSummary: (
    since?: string,
    until?: string,
    options?: { forceRefresh?: boolean }
  ) => Promise<GitHubPeopleSummaryResponse>;
  switchProject: (filename: string) => void;
  reload: () => void;
  exportHtml: (expectedRevision: string) => Promise<void>;
}
