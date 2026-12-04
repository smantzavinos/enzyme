import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PlanView from '../src/lib/components/PlanView.svelte';
import type { PlanApplication } from '../src/lib/plan-view';
import { applyCommand } from '../src/lib/server/project-service';
import type { WbsCommand } from '../src/lib/commands';
import type { WbsProject } from '../src/lib/wbs';

function sampleProject(): WbsProject {
  return {
    $schema: 'urn:enzyme:schema:wbs:2',
    schemaVersion: 2,
    projectId: '11111111-1111-4111-8111-111111111111',
    title: 'Release v2.4',
    schedule: { startDate: '2026-08-03', workingWeekdays: [1, 2, 3, 4, 5], nonWorkingDates: [] },
    people: [{ id: '22222222-2222-4222-8222-222222222222', name: 'Ada Lovelace', githubHandle: 'ada' }],
    github: {
      org: 'acme',
      projectId: 'PVT_acme_1',
      projectNumber: 1,
      projectTitle: 'Q3 Roadmap',
      trackingRepo: 'acme/platform',
      fixVersionFieldId: 'PVTSSF_fv',
      fixVersionFieldName: 'Fix Version',
      fixVersionFieldType: 'single-select',
      activeFixVersion: 'v2.4'
    },
    items: [
      {
        id: '44444444-4444-4444-8444-444444444444',
        title: 'SSO Auth',
        durationDays: 3,
        githubIssues: [{ repo: 'acme/platform', number: 10 }],
        dependencies: [],
        children: []
      }
    ]
  };
}

function createFakeApplication(initial: WbsProject): PlanApplication {
  let current = structuredClone(initial);
  let rev = 1;
  return {
    async execute(command: WbsCommand) {
      const applied = applyCommand(current, command);
      if (!applied.ok) return { ok: false, error: { code: 'operation-rejected', message: applied.error } };
      current = applied.value;
      rev += 1;
      return {
        ok: true,
        project: structuredClone(current),
        revision: `rev-${rev}`,
        affectedItemId: 'targetId' in command ? command.targetId : undefined
      };
    },
    createProject: vi.fn(async () => ({ ok: true as const, project: 'new.json' })),
    refreshJira: vi.fn(async () => ({
      ok: true as const,
      projectId: current.projectId,
      revision: `rev-${rev}`,
      results: {}
    })),
    loadSprints: vi.fn(async () => ({
      ok: true as const,
      projectId: current.projectId,
      revision: `rev-${rev}`,
      sprints: []
    })),
    loadSprintIssues: vi.fn(async () => ({
      ok: true as const,
      projectId: current.projectId,
      revision: `rev-${rev}`,
      sprintId: 1,
      issues: []
    })),
    githubStatus: vi.fn(async () => ({ ok: true as const, configured: true, apiUrl: 'https://api.github.com' })),
    listOrgGitHubProjects: vi.fn(async (org: string) => ({
      ok: true as const,
      org,
      projects: [{ id: 'PVT_acme_1', number: 1, title: 'Q3 Roadmap', url: 'https://github.com/orgs/acme/projects/1' }],
      repos: ['acme/platform', 'acme/ui-web']
    })),
    getGitHubProjectSchema: vi.fn(async (projectId: string) => ({
      ok: true as const,
      projectId,
      statusField: {
        id: 'PVTSSF_status',
        name: 'Status',
        options: [
          { id: 'opt_ready', name: 'Ready' },
          { id: 'opt_in_review', name: 'In Review' },
          { id: 'opt_done', name: 'Done' }
        ]
      },
      fields: [
        {
          id: 'PVTSSF_fv',
          name: 'Fix Version',
          dataType: 'single-select' as const,
          options: [{ id: 'fv_2_4', name: 'v2.4' }]
        }
      ]
    })),
    refreshGitHub: vi.fn(async () => ({
      ok: true as const,
      projectId: current.projectId,
      revision: `rev-${rev}`,
      results: {
        '44444444-4444-4444-8444-444444444444': [
          {
            ref: { repo: 'acme/platform', number: 10 },
            ok: true as const,
            issue: {
              ref: { repo: 'acme/platform', number: 10 },
              key: 'acme/platform#10',
              url: 'https://github.com/acme/platform/issues/10',
              title: 'Unified SSO authentication',
              state: 'open' as const,
              assignees: ['ada'],
              projectItemId: 'PVTI_10',
              status: 'In Review',
              statusOptionId: 'opt_in_review',
              fixVersion: 'v2.4',
              pullRequests: [
                {
                  repo: 'acme/auth-svc',
                  number: 41,
                  title: 'Add OIDC middleware',
                  url: 'https://github.com/acme/auth-svc/pull/41',
                  author: 'ada',
                  state: 'merged' as const,
                  checkState: 'passing' as const,
                  reviewState: 'approved' as const,
                  requestedReviewers: [],
                  updatedAt: '2026-08-10T07:00:00Z'
                },
                {
                  repo: 'acme/ui-web',
                  number: 88,
                  title: 'Wire SSO sign-in flow',
                  url: 'https://github.com/acme/ui-web/pull/88',
                  author: 'ada',
                  state: 'open' as const,
                  checkState: 'failing' as const,
                  reviewState: 'review-required' as const,
                  requestedReviewers: ['grace'],
                  updatedAt: '2026-08-10T10:00:00Z'
                }
              ]
            }
          }
        ]
      }
    })),
    createAndLinkGitHubIssue: vi.fn(async () => ({
      ok: false as const,
      error: { code: 'not-used', message: 'not-used' }
    })),
    reconcileGitHub: vi.fn(async () => ({
      ok: true as const,
      projectId: current.projectId,
      revision: `rev-${rev}`,
      activeFixVersion: 'v2.4',
      fixVersionFieldType: 'single-select' as const,
      fixVersionOptions: [{ id: 'fv_2_4', name: 'v2.4' }],
      buckets: {
        tracked: [],
        unscheduled: [
          {
            inProject: true,
            linkedWbsItemIds: [],
            issue: {
              ref: { repo: 'acme/platform', number: 11 },
              key: 'acme/platform#11',
              url: 'https://github.com/acme/platform/issues/11',
              title: 'Billing webhook retry queue',
              state: 'open' as const,
              assignees: ['grace'],
              status: 'Ready',
              fixVersion: 'v2.4',
              pullRequests: []
            }
          }
        ],
        drift: [],
        unclassified: []
      }
    })),
    updateGitHubFixVersion: vi.fn(async () => ({
      ok: false as const,
      error: { code: 'not-used', message: 'not-used' }
    })),
    loadGitHubExecution: vi.fn(async () => ({
      ok: false as const,
      error: { code: 'not-used', message: 'not-used' }
    })),
    updateGitHubStatus: vi.fn(async () => ({
      ok: false as const,
      error: { code: 'not-used', message: 'not-used' }
    })),
    updateGitHubAssignees: vi.fn(async () => ({
      ok: false as const,
      error: { code: 'not-used', message: 'not-used' }
    })),
    loadGitHubIssueDetails: vi.fn(async () => ({
      ok: false as const,
      error: { code: 'not-used', message: 'not-used' }
    })),
    loadGitHubPeopleSummary: vi.fn(async () => ({
      ok: false as const,
      error: { code: 'not-used', message: 'not-used' }
    })),
    switchProject: vi.fn(),
    reload: vi.fn(),
    exportHtml: vi.fn(async () => {})
  };
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('Slice 1 GitHub Plan UI (UC-1 to UC-3)', () => {
  it('refreshes linked GitHub issues and expands cross-repo PRs in details sidebar (UC-2)', async () => {
    const project = sampleProject();
    const application = createFakeApplication(project);
    render(PlanView, {
      data: {
        ok: true,
        project,
        revision: 'rev-1',
        projects: ['plan.json'],
        selectedProject: 'plan.json'
      },
      application
    });

    // Does not hit GitHub on mount (FR-2.3)
    expect(application.refreshGitHub).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByRole('button', { name: /Refresh GitHub/i }));
    await waitFor(() => expect(screen.getByText('Unified SSO authentication')).toBeTruthy());
    expect(screen.getByText(/1\/2 PRs merged/)).toBeTruthy();

    await fireEvent.click(screen.getByRole('button', { name: /Inspect PRs/i }));
    expect(screen.getByText(/acme\/auth-svc#41/)).toBeTruthy();
    expect(screen.getByText(/acme\/ui-web#88/)).toBeTruthy();
  });

  it('opens Reconciliation modal and displays unscheduled GitHub issues (UC-3)', async () => {
    const project = sampleProject();
    const application = createFakeApplication(project);
    render(PlanView, {
      data: {
        ok: true,
        project,
        revision: 'rev-1',
        projects: ['plan.json'],
        selectedProject: 'plan.json'
      },
      application
    });

    await fireEvent.click(screen.getByRole('button', { name: /Reconcile/i }));
    await waitFor(() => expect(screen.getByText('Billing webhook retry queue')).toBeTruthy());
    expect(application.reconcileGitHub).toHaveBeenCalledTimes(1);
  });

  it('configures optional activeRepos and manual trackingRepo entry in GitHubSettingsModal', async () => {
    const project = sampleProject();
    const application = createFakeApplication(project);
    const executeSpy = vi.spyOn(application, 'execute');
    render(PlanView, {
      data: {
        ok: true,
        project,
        revision: 'rev-1',
        projects: ['plan.json'],
        selectedProject: 'plan.json'
      },
      application
    });

    await fireEvent.click(screen.getByRole('button', { name: /^GitHub$/i }));
    await waitFor(() => expect(screen.getByLabelText(/Add active team repository/i)).toBeTruthy());

    // Add an active repo
    const repoInput = screen.getByLabelText(/Add active team repository/i);
    await fireEvent.input(repoInput, { target: { value: 'acme/auth-svc' } });
    await fireEvent.click(screen.getByRole('button', { name: /Add repo/i }));
    expect(screen.getByText('acme/auth-svc')).toBeTruthy();

    // Toggle manual tracking repo entry (for >100-repo orgs)
    await fireEvent.click(screen.getByRole('button', { name: /Not listed\? Type owner\/repo manually/i }));
    const manualInput = screen.getByLabelText(/Default tracking repository/i);
    await fireEvent.input(manualInput, { target: { value: 'acme/custom-roadmap' } });

    await fireEvent.click(screen.getByRole('button', { name: /Save GitHub settings/i }));
    await waitFor(() => expect(executeSpy).toHaveBeenCalled());
    const savedCmd = executeSpy.mock.calls[0]?.[0];
    expect(savedCmd).toMatchObject({
      type: 'set-github-config',
      trackingRepo: 'acme/custom-roadmap',
      activeRepos: ['acme/auth-svc']
    });
  });

  it('renders persisted GitHub refs read-only without GitHub controls or fetches in offline mode', () => {
    const project = sampleProject();
    render(PlanView, {
      data: {
        ok: true,
        project,
        revision: 'snap-1',
        projects: [],
        selectedProject: 'plan.json'
      }
    });

    expect(screen.getByText('acme/platform#10')).toBeTruthy();
    expect(screen.getByText(/Live GitHub details are not included/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Reconcile/i })).toBeNull();
  });
});
