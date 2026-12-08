import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PlanView from '../src/lib/components/PlanView.svelte';
import type { PlanApplication } from '../src/lib/plan-view';
import type {
  GitHubExecutionResponse,
  GitHubIssueDetailsResponse,
  GitHubMutationItemResponse,
  GitHubPeopleSummaryResponse
} from '../src/lib/github';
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
    people: [
      { id: '22222222-2222-4222-8222-222222222222', name: 'Ada Lovelace', githubHandle: 'ada' },
      { id: '33333333-3333-4333-8333-333333333333', name: 'Grace Hopper', githubHandle: 'grace' }
    ],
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
        assigneeIds: ['22222222-2222-4222-8222-222222222222'],
        dependencies: [],
        children: []
      },
      {
        id: '55555555-5555-4555-8555-555555555555',
        title: 'Hardware rack cabling',
        durationDays: 2,
        percentComplete: 30,
        assigneeIds: ['33333333-3333-4333-8333-333333333333'],
        dependencies: [],
        children: []
      }
    ]
  };
}

function executionFixture(): Extract<GitHubExecutionResponse, { ok: true }> {
  return {
    ok: true,
    projectId: '11111111-1111-4111-8111-111111111111',
    revision: 'rev-1',
    org: 'acme',
    activeFixVersion: 'v2.4',
    statusFieldId: 'PVTSSF_status',
    statusOptions: [
      { id: 'opt_ready', name: 'Ready' },
      { id: 'opt_in_progress', name: 'In Progress' },
      { id: 'opt_in_review', name: 'In Review' },
      { id: 'opt_done', name: 'Done' }
    ],
    activeStatusNames: ['In Progress', 'In Review'],
    doneStatusNames: ['Done'],
    defaultDwellThresholdHours: 48,
    items: [
      {
        issue: {
          ref: { repo: 'acme/platform', number: 10 },
          key: 'acme/platform#10',
          url: 'https://github.com/acme/platform/issues/10',
          title: 'Unified SSO authentication',
          state: 'open',
          assignees: ['ada'],
          projectItemId: 'PVTI_10',
          status: 'In Review',
          statusOptionId: 'opt_in_review',
          fixVersion: 'v2.4',
          dwellHours: 60,
          dwellEnteredAt: '2026-08-08T00:00:00Z',
          stalled: true,
          pullRequests: [
            {
              nodeId: 'PR_ui_88',
              repo: 'acme/ui-web',
              number: 88,
              title: 'Wire SSO sign-in flow',
              url: 'https://github.com/acme/ui-web/pull/88',
              author: 'ada',
              state: 'open',
              checkState: 'failing',
              checkSummary: {
                total: 3,
                passing: 2,
                failing: 1,
                pending: 0,
                failingNames: ['unit-tests']
              },
              reviewState: 'review-required',
              requestedReviewers: ['grace'],
              mergeable: 'mergeable',
              mergeStateStatus: 'unstable',
              unresolvedThreadCount: 2,
              baseRefName: 'main',
              additions: 88,
              deletions: 19,
              updatedAt: '2026-08-10T10:00:00Z'
            },
            {
              nodeId: 'PR_auth_41',
              repo: 'acme/auth-svc',
              number: 41,
              title: 'Add OIDC token validation middleware',
              url: 'https://github.com/acme/auth-svc/pull/41',
              author: 'ada',
              state: 'merged',
              checkState: 'passing',
              reviewState: 'approved',
              requestedReviewers: [],
              reviews: [{ author: 'grace', state: 'approved', submittedAt: '2026-08-10T06:00:00Z' }],
              mergedAt: '2026-08-10T07:00:00Z',
              updatedAt: '2026-08-10T07:00:00Z'
            }
          ]
        },
        linkedWbsItems: [
          {
            itemId: '44444444-4444-4444-8444-444444444444',
            number: '1',
            title: 'SSO Auth',
            labels: [],
            missedDeadline: false
          }
        ]
      }
    ],
    activeNativeTasks: [
      {
        itemId: '55555555-5555-4555-8555-555555555555',
        number: '2',
        title: 'Hardware rack cabling',
        assigneeIds: ['33333333-3333-4333-8333-333333333333'],
        labels: [],
        percentComplete: 30,
        startDate: '2026-08-03',
        finishDate: '2026-08-04',
        missedDeadline: false
      }
    ]
  };
}

function createFakeApplication(initial: WbsProject): PlanApplication {
  let current = structuredClone(initial);
  let rev = 1;
  const execData = executionFixture();

  return {
    async execute(command: WbsCommand) {
      const applied = applyCommand(current, command);
      if (!applied.ok) return { ok: false, error: { code: 'operation-rejected', message: applied.error } };
      current = applied.value;
      rev += 1;
      return { ok: true, project: structuredClone(current), revision: `rev-${rev}` };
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
    githubStatus: vi.fn(async () => ({ ok: true as const, configured: true })),
    listOrgGitHubProjects: vi.fn(async (org: string) => ({ ok: true as const, org, projects: [], repos: [] })),
    getGitHubProjectSchema: vi.fn(async (projectId: string) => ({ ok: true as const, projectId, fields: [] })),
    refreshGitHub: vi.fn(async () => ({
      ok: true as const,
      projectId: current.projectId,
      revision: `rev-${rev}`,
      results: {}
    })),
    createAndLinkGitHubIssue: vi.fn(async () => ({ ok: false as const, error: { code: 'x', message: 'x' } })),
    reconcileGitHub: vi.fn(async () => ({ ok: false as const, error: { code: 'x', message: 'x' } })),
    updateGitHubFixVersion: vi.fn(async () => ({ ok: false as const, error: { code: 'x', message: 'x' } })),
    loadGitHubExecution: vi.fn(async () => structuredClone(execData)),
    updateGitHubStatus: vi.fn(
      async (req: { repo: string; number: number; projectItemId?: string; statusOptionId: string }) => {
        if (req.statusOptionId === 'opt_done') {
          return {
            ok: false as const,
            error: { code: 'github-mutation-failed', message: 'Branch protection blocked' }
          };
        }
        const nextOpt = execData.statusOptions.find((o) => o.id === req.statusOptionId)!;
        return {
          ok: true as const,
          issue: {
            ...execData.items[0].issue,
            status: nextOpt.name,
            statusOptionId: nextOpt.id,
            dwellHours: 0,
            stalled: false
          }
        };
      }
    ),
    updateGitHubAssignees: vi.fn(async (req: { repo: string; number: number; assignees: string[] }) => ({
      ok: true as const,
      issue: { ...execData.items[0].issue, assignees: [...req.assignees] }
    })),
    loadGitHubIssueDetails: vi.fn(
      async (): Promise<GitHubIssueDetailsResponse> => ({
        ok: true,
        issue: execData.items[0].issue,
        transitions: [
          {
            fromStatus: 'Ready',
            toStatus: 'In Progress',
            changedAt: '2026-08-06T08:00:00Z',
            actor: 'ada',
            durationHours: 40
          },
          { fromStatus: 'In Progress', toStatus: 'In Review', changedAt: '2026-08-08T00:00:00Z', actor: 'ada' }
        ],
        pullRequests: execData.items[0].issue.pullRequests
      })
    ),
    loadGitHubPeopleSummary: vi.fn(
      async (since?: string, until?: string): Promise<GitHubPeopleSummaryResponse> => ({
        ok: true,
        projectId: current.projectId,
        revision: `rev-${rev}`,
        org: 'acme',
        since: since ?? '2026-08-09T12:00:00Z',
        until: until ?? '2026-08-10T12:00:00Z',
        people: [
          {
            personId: '22222222-2222-4222-8222-222222222222',
            name: 'Ada Lovelace',
            githubHandle: 'ada',
            activeIssues: execData.items,
            activeNativeTasks: [],
            reviewQueue: [],
            stalledCount: 1,
            activity: [
              {
                kind: 'commit-group',
                id: 'ev-1',
                actor: 'ada',
                repo: 'acme/ui-web',
                branch: 'feat/sso',
                commitCount: 3,
                latestMessage: 'Add OIDC callback route',
                timestamp: '2026-08-10T09:00:00Z',
                url: 'https://github.com/acme/ui-web/commit/abc'
              }
            ]
          },
          {
            personId: '33333333-3333-4333-8333-333333333333',
            name: 'Grace Hopper',
            githubHandle: 'grace',
            activeIssues: [],
            activeNativeTasks: execData.activeNativeTasks,
            reviewQueue: execData.items[0].issue.pullRequests,
            stalledCount: 0,
            activity: []
          }
        ],
        unassigned: [],
        teamActivity: [
          {
            kind: 'commit-group',
            id: 'ev-1',
            actor: 'ada',
            repo: 'acme/ui-web',
            branch: 'feat/sso',
            commitCount: 3,
            latestMessage: 'Add OIDC callback route',
            timestamp: '2026-08-10T09:00:00Z',
            url: 'https://github.com/acme/ui-web/commit/abc'
          }
        ]
      })
    ),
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

describe('Slice 2 Execution Workspace UI (UC-4 to UC-6)', () => {
  it('switches to Execution, performs non-optimistic stage mutations & error revert, toggles native tasks, inspects history, and views People & Activity', async () => {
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

    // Switch to Execution workspace
    await fireEvent.click(screen.getByRole('button', { name: 'Execution' }));
    await waitFor(() => expect(screen.getByText('Unified SSO authentication')).toBeTruthy());
    expect(screen.getByText(/2d 12h/)).toBeTruthy();

    // Failed stage mutation must NOT optimistically mutate state and must show inline error
    const stageSelect = screen.getByLabelText<HTMLSelectElement>('Stage for acme/platform#10');
    expect(stageSelect.value).toBe('opt_in_review');
    await fireEvent.change(stageSelect, { target: { value: 'opt_done' } });
    await waitFor(() => expect(screen.getByText(/Branch protection blocked/)).toBeTruthy());
    expect(stageSelect.value).toBe('opt_in_review');

    // Successful stage mutation moves the item into the In Progress group from authoritative server response
    await fireEvent.change(stageSelect, { target: { value: 'opt_in_progress' } });
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLSelectElement>('Stage for acme/platform#10').value).toBe('opt_in_progress')
    );

    // Hovering the PR chip shows the compact merge-readiness popover preview
    const prChip = screen.getByRole('button', { name: /Pull requests for acme\/platform#10/i });
    await fireEvent.mouseEnter(prChip);
    const prPreview = await waitFor(() =>
      screen.getByRole('dialog', { name: 'Pull request readiness preview for acme/platform#10' })
    );
    expect(within(prPreview).getByText('ui-web#88')).toBeTruthy();
    expect(within(prPreview).getByText('CI failing')).toBeTruthy();
    expect(within(prPreview).getByText('Failing: unit-tests')).toBeTruthy();
    expect(within(prPreview).getByTitle(/Grace Hopper \(@grace\) — Review requested/)).toBeTruthy();
    expect(within(prPreview).getByTitle('2 unresolved review threads')).toBeTruthy();
    expect(within(prPreview).getByText('+88 −19')).toBeTruthy();
    expect(within(prPreview).getByText('auth-svc#41')).toBeTruthy();

    // Clicking the PR chip dismisses the hover preview and opens the sidebar directly on Pull Requests
    await fireEvent.click(prChip);
    expect(screen.queryByRole('dialog', { name: 'Pull request readiness preview for acme/platform#10' })).toBeNull();
    const sidebar = screen.getByRole('dialog', { name: 'Issue sidebar for acme/platform#10' });
    expect(
      within(sidebar)
        .getByRole('tab', { name: /Pull Requests/i })
        .getAttribute('aria-selected')
    ).toBe('true');
    expect(within(sidebar).getByText('acme/ui-web#88')).toBeTruthy();
    expect(within(sidebar).getByText('Grace Hopper')).toBeTruthy();
    expect(within(sidebar).getByText('Review requested')).toBeTruthy();
    expect(within(sidebar).getByText('2 unresolved threads')).toBeTruthy();
    expect(within(sidebar).getByText('auth-svc#41')).toBeTruthy();

    // Refresh inside the sidebar requests forceRefresh: true
    await fireEvent.click(within(sidebar).getByRole('button', { name: 'Refresh issue details' }));
    await waitFor(() =>
      expect(application.loadGitHubIssueDetails).toHaveBeenCalledWith('acme/platform', 10, { forceRefresh: true })
    );

    // Switching tabs inside the sidebar reveals Stage History cleanly separated from PRs
    await fireEvent.click(within(sidebar).getByRole('tab', { name: /Stage History/i }));
    await waitFor(() => expect(within(sidebar).getByText(/Stage Transition History/i)).toBeTruthy());
    expect(within(sidebar).getByText(/Ready → In Progress/)).toBeTruthy();
    await fireEvent.click(within(sidebar).getByRole('button', { name: 'Close issue sidebar' }));

    // Clicking the Stage history icon opens the sidebar directly on Stage History
    await fireEvent.click(screen.getByRole('button', { name: /Inspect stage history for acme\/platform#10/i }));
    const historySidebar = screen.getByRole('dialog', { name: 'Issue sidebar for acme/platform#10' });
    expect(
      within(historySidebar)
        .getByRole('tab', { name: /Stage History/i })
        .getAttribute('aria-selected')
    ).toBe('true');
    await waitFor(() => expect(within(historySidebar).getByText(/Stage Transition History/i)).toBeTruthy());
    await fireEvent.click(within(historySidebar).getByRole('button', { name: 'Close issue sidebar' }));

    // Toggle active native Enzyme tasks (FR-4.5)
    await fireEvent.click(screen.getByLabelText('Include active native tasks'));
    expect(screen.getByText(/WBS 2: Hardware rack cabling/)).toBeTruthy();

    // Switch to People & Activity tab (UC-6)
    await fireEvent.click(screen.getByRole('tab', { name: /People & Activity/i }));
    await waitFor(() => expect(screen.getByText('Ada Lovelace')).toBeTruthy());
    expect(screen.getByText(/Add OIDC callback route/)).toBeTruthy();

    // Switching activity time-range preset re-fetches with the new window
    await fireEvent.click(screen.getByRole('button', { name: 'Past 7d' }));
    await waitFor(() => expect(application.loadGitHubPeopleSummary).toHaveBeenCalledTimes(2));
  });

  it('renders a Kanban board by default, supports non-optimistic drag-and-drop across columns, column collapse, card-title inspection, filters, and Board/List layout switching', async () => {
    const project = sampleProject();
    const execData = executionFixture();
    const application = createFakeApplication(project);

    let pendingResolve: ((response: GitHubMutationItemResponse) => void) | undefined;
    application.updateGitHubStatus = vi.fn(
      (req: { repo: string; number: number; projectItemId?: string; statusOptionId: string }) => {
        if (req.statusOptionId === 'opt_done') {
          return Promise.resolve<GitHubMutationItemResponse>({
            ok: false,
            error: { code: 'github-mutation-failed', message: 'Cannot skip QA gate' }
          });
        }
        const nextOpt = execData.statusOptions.find((o) => o.id === req.statusOptionId)!;
        return new Promise<GitHubMutationItemResponse>((resolve) => {
          // Resolve opt_ready immediately; hold opt_in_progress so we can assert strictly non-optimistic state while in flight
          if (req.statusOptionId === 'opt_ready') {
            resolve({
              ok: true,
              issue: {
                ...execData.items[0].issue,
                status: nextOpt.name,
                statusOptionId: nextOpt.id,
                dwellHours: 0,
                stalled: false
              }
            });
            return;
          }
          pendingResolve = resolve;
        });
      }
    );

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

    await fireEvent.click(screen.getByRole('button', { name: 'Execution' }));
    const board = await screen.findByRole('region', { name: 'Queue and delivery Kanban board' });
    expect(board).toBeTruthy();

    const inReviewCol = screen.getByRole('region', { name: 'Stage In Review' });
    const inProgressCol = screen.getByRole('region', { name: 'Stage In Progress' });
    const doneCol = screen.getByRole('region', { name: 'Stage Done' });
    const readyCol = screen.getByRole('region', { name: 'Stage Ready' });

    // Card initially lives in In Review column
    expect(within(inReviewCol).getByText('Unified SSO authentication')).toBeTruthy();
    expect(within(inProgressCol).queryByText('Unified SSO authentication')).toBeNull();

    // Drag card from In Review to In Progress — must NOT move optimistically while request is in flight
    const card = inReviewCol.querySelector('li[data-issue-key="acme/platform#10"]');
    expect(card).toBeTruthy();
    await fireEvent.dragStart(card!);
    await fireEvent.dragOver(inProgressCol);
    await fireEvent.drop(inProgressCol);

    // Still in In Review while awaiting authoritative GitHub response, with saving indicator
    expect(within(inReviewCol).getByText('Unified SSO authentication')).toBeTruthy();
    expect(within(inReviewCol).getByText(/Updating GitHub/)).toBeTruthy();
    expect(within(inProgressCol).queryByText('Unified SSO authentication')).toBeNull();

    // Resolve server response -> card moves into In Progress
    expect(pendingResolve).toBeDefined();
    pendingResolve!({
      ok: true,
      issue: {
        ...execData.items[0].issue,
        status: 'In Progress',
        statusOptionId: 'opt_in_progress',
        dwellHours: 0,
        stalled: false
      }
    });
    await waitFor(() => expect(within(inProgressCol).getByText('Unified SSO authentication')).toBeTruthy());
    expect(within(inReviewCol).queryByText('Unified SSO authentication')).toBeNull();

    // Drag card to Done where server rejects -> card stays in In Progress with inline error
    const movedCard = inProgressCol.querySelector('li[data-issue-key="acme/platform#10"]');
    expect(movedCard).toBeTruthy();
    await fireEvent.dragStart(movedCard!);
    await fireEvent.dragOver(doneCol);
    await fireEvent.drop(doneCol);
    await waitFor(() => expect(within(inProgressCol).getByText(/Cannot skip QA gate/)).toBeTruthy());
    expect(within(doneCol).queryByText('Unified SSO authentication')).toBeNull();

    // Collapse Ready column, drop card onto the collapsed column -> moves to Ready, then expand to verify
    await fireEvent.click(screen.getByRole('button', { name: 'Collapse Ready column' }));
    const collapsedReady = screen.getByRole('region', { name: 'Stage Ready' });
    expect(collapsedReady.getAttribute('data-collapsed')).toBe('true');

    await fireEvent.dragStart(movedCard!);
    await fireEvent.dragOver(collapsedReady);
    await fireEvent.drop(collapsedReady);
    await waitFor(() => expect(within(inProgressCol).queryByText('Unified SSO authentication')).toBeNull());

    await fireEvent.click(screen.getByRole('button', { name: 'Expand Ready column' }));
    expect(
      within(screen.getByRole('region', { name: 'Stage Ready' })).getByText('Unified SSO authentication')
    ).toBeTruthy();
    expect(readyCol).toBeTruthy();

    // Clicking the card title opens the ExecutionIssueInspector on Stage History
    await fireEvent.click(screen.getByRole('button', { name: 'Unified SSO authentication' }));
    await waitFor(() => expect(screen.getByText(/Stage Transition History/i)).toBeTruthy());
    await fireEvent.click(screen.getByRole('button', { name: 'Close issue sidebar' }));

    // Filtering by stage narrows the board columns and reveals Clear filters
    await fireEvent.change(screen.getByLabelText('Filter by stage'), { target: { value: 'Ready' } });
    expect(screen.queryByRole('region', { name: 'Stage In Progress' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Stage Ready' })).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: /Clear filters/i }));
    expect(screen.getByRole('region', { name: 'Stage In Progress' })).toBeTruthy();

    // Switching layout to List hides Kanban board and persists in localStorage
    await fireEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(screen.queryByRole('region', { name: 'Queue and delivery Kanban board' })).toBeNull();
    expect(localStorage.getItem('enzyme-execution-queue-layout-v1')).toBe('list');
    await fireEvent.click(screen.getByRole('button', { name: 'Board' }));
    expect(screen.getByRole('region', { name: 'Queue and delivery Kanban board' })).toBeTruthy();
  });

  it('hides Execution workspace navigation in read-only offline viewer mode', () => {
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

    expect(screen.queryByRole('button', { name: 'Execution' })).toBeNull();
  });

  it('supports switching Fix Versions, combining multiple Fix Versions, showing No Fix Version items, and showing Fix Version badges', async () => {
    const project = sampleProject();
    const baseExec = executionFixture();
    const issueV25 = {
      ...baseExec.items[0].issue,
      ref: { repo: 'acme/platform', number: 12 },
      key: 'acme/platform#12',
      title: 'Legacy audit export cleanup',
      status: 'Ready',
      statusOptionId: 'opt_ready',
      fixVersion: 'v2.5'
    };
    const issueNone = {
      ...baseExec.items[0].issue,
      ref: { repo: 'acme/platform', number: 13 },
      key: 'acme/platform#13',
      title: 'Rate limiter container contract',
      status: 'Ready',
      statusOptionId: 'opt_ready',
      fixVersion: undefined
    };
    const allItems = [
      ...baseExec.items,
      { issue: issueV25, linkedWbsItems: [] },
      { issue: issueNone, linkedWbsItems: [] }
    ];

    const application = createFakeApplication(project);
    const loadMock = vi.fn(async (options?: { forceRefresh?: boolean; fixVersions?: string[] }) => {
      const requested = options?.fixVersions ?? ['v2.4'];
      const items = requested.includes('__all__')
        ? allItems
        : allItems.filter((entry) => {
            const fv = entry.issue.fixVersion;
            if (!fv) return requested.includes('__none__');
            return requested.includes(fv);
          });
      return {
        ...baseExec,
        fixVersionFieldType: 'single-select' as const,
        fixVersionOptions: [
          { id: 'fv_2_4', name: 'v2.4' },
          { id: 'fv_2_5', name: 'v2.5' }
        ],
        availableFixVersions: ['v2.4', 'v2.5'],
        selectedFixVersions: requested,
        items
      };
    });
    application.loadGitHubExecution = loadMock;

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

    await fireEvent.click(screen.getByRole('button', { name: 'Execution' }));
    await screen.findByText('Unified SSO authentication');

    // Initial load uses default active Fix Version (v2.4) without showing per-card Fix Version badges
    expect(loadMock).toHaveBeenLastCalledWith(undefined);
    expect(screen.getByText('Fix Version: v2.4')).toBeTruthy();
    expect(screen.queryByText('Rate limiter container contract')).toBeNull();
    expect(screen.queryByTitle('Fix Version: v2.4')).toBeNull();

    // Open Fix Version picker and add No Fix Version -> requests ['v2.4', '__none__'] and shows badges
    await fireEvent.click(screen.getByText('Fix Version: v2.4'));
    const noFixCheckbox = screen.getByLabelText('No Fix Version');
    await fireEvent.click(noFixCheckbox);

    await waitFor(() => expect(screen.getByText('Rate limiter container contract')).toBeTruthy());
    expect(loadMock).toHaveBeenLastCalledWith({ fixVersions: ['v2.4', '__none__'] });
    expect(screen.getByText('Fix Version: v2.4, None')).toBeTruthy();
    expect(screen.getAllByTitle('Fix Version: v2.4').length).toBeGreaterThan(0);
    expect(screen.getByTitle('No Fix Version assigned')).toBeTruthy();

    // Refresh while custom Fix Version selection is active preserves fixVersions + sets forceRefresh
    await fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() =>
      expect(loadMock).toHaveBeenLastCalledWith({ forceRefresh: true, fixVersions: ['v2.4', '__none__'] })
    );

    // Click All preset -> requests ['__all__'] and displays v2.5 + unassigned + v2.4
    await fireEvent.click(screen.getByRole('button', { name: 'All' }));
    await waitFor(() => expect(screen.getByText('Legacy audit export cleanup')).toBeTruthy());
    expect(loadMock).toHaveBeenLastCalledWith({ fixVersions: ['__all__'] });
    expect(screen.getByText('Fix Version: All')).toBeTruthy();
    expect(screen.getByTitle('Fix Version: v2.5')).toBeTruthy();

    // Click Default (v2.4) preset -> returns to default view and hides per-card Fix Version badges
    await fireEvent.click(screen.getByText('Fix Version: All'));
    await fireEvent.click(screen.getByRole('button', { name: 'Default (v2.4)' }));
    await waitFor(() => expect(screen.queryByText('Legacy audit export cleanup')).toBeNull());
    expect(loadMock).toHaveBeenLastCalledWith(undefined);
    expect(screen.getByText('Fix Version: v2.4')).toBeTruthy();
    expect(screen.queryByTitle('Fix Version: v2.4')).toBeNull();
  });

  it('reuses client workspace cache across Plan <-> Execution and Queue <-> People tab switches and displays Synced indicator', async () => {
    const project = sampleProject();
    const baseExec = executionFixture();
    const issueNone = {
      ...baseExec.items[0].issue,
      ref: { repo: 'acme/platform', number: 13 },
      key: 'acme/platform#13',
      title: 'Rate limiter container contract',
      status: 'Ready',
      statusOptionId: 'opt_ready',
      fixVersion: undefined
    };
    const allItems = [...baseExec.items, { issue: issueNone, linkedWbsItems: [] }];

    const application = createFakeApplication(project);
    const loadExecMock = vi.fn(async (options?: { forceRefresh?: boolean; fixVersions?: string[] }) => {
      const requested = options?.fixVersions ?? ['v2.4'];
      const items = allItems.filter((entry) => {
        const fv = entry.issue.fixVersion;
        if (!fv) return requested.includes('__none__');
        return requested.includes(fv);
      });
      return {
        ...baseExec,
        fixVersionFieldType: 'single-select' as const,
        fixVersionOptions: [{ id: 'fv_2_4', name: 'v2.4' }],
        availableFixVersions: ['v2.4'],
        selectedFixVersions: requested,
        items,
        fetchedAt: new Date().toISOString()
      };
    });
    const originalLoadPeople = application.loadGitHubPeopleSummary;
    const loadPeopleMock = vi.fn(
      async (
        since?: string,
        until?: string,
        options?: { forceRefresh?: boolean }
      ): Promise<GitHubPeopleSummaryResponse> => {
        const result = await originalLoadPeople(since, until, options);
        return result.ok ? { ...result, fetchedAt: new Date().toISOString() } : result;
      }
    );
    application.loadGitHubExecution = loadExecMock;
    application.loadGitHubPeopleSummary = loadPeopleMock;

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

    // 1) Open Execution -> loads default v2.4 once and displays "Synced just now"
    await fireEvent.click(screen.getByRole('button', { name: 'Execution' }));
    await screen.findByText('Unified SSO authentication');
    expect(loadExecMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Synced just now')).toBeTruthy();

    // 2) Add No Fix Version -> loads ['v2.4', '__none__']
    await fireEvent.click(screen.getByText('Fix Version: v2.4'));
    await fireEvent.click(screen.getByLabelText('No Fix Version'));
    await screen.findByText('Rate limiter container contract');
    expect(loadExecMock).toHaveBeenCalledTimes(2);

    // 3) Switch Execution -> Plan -> Execution: ZERO extra fetches & preserves ['v2.4', '__none__']
    await fireEvent.click(screen.getByRole('button', { name: 'Plan' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Execution' }));
    await screen.findByText('Rate limiter container contract');
    expect(loadExecMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Fix Version: v2.4, None')).toBeTruthy();

    // 4) Switch Queue -> People -> Queue -> People: loads People ONLY ONCE and displays "Synced just now"
    await fireEvent.click(screen.getByRole('tab', { name: /People & Activity/i }));
    await screen.findByText(/People Workload \(acme\)/i);
    expect(loadPeopleMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Synced just now')).toBeTruthy();

    await fireEvent.click(screen.getByRole('tab', { name: /Queue & Delivery/i }));
    await screen.findByText('Rate limiter container contract');
    expect(loadExecMock).toHaveBeenCalledTimes(2);

    await fireEvent.click(screen.getByRole('tab', { name: /People & Activity/i }));
    await screen.findByText(/People Workload \(acme\)/i);
    expect(loadPeopleMock).toHaveBeenCalledTimes(1);

    // 5) Explicit Refresh in People forces a fresh server fetch
    await fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(loadPeopleMock).toHaveBeenCalledTimes(2));
  });

  it('populates the person filter with GitHub assignees from the board even when no roster handles are mapped', async () => {
    const base = sampleProject();
    // Strip all mapped GitHub handles from the Enzyme roster
    const unmappedProject: WbsProject = {
      ...base,
      people: (base.people ?? []).map((person) => ({ ...person, githubHandle: undefined }))
    };
    const baseExec = executionFixture();
    const secondIssue = {
      ...baseExec.items[0].issue,
      ref: { repo: 'acme/platform', number: 11 },
      key: 'acme/platform#11',
      title: 'Billing webhook retry queue',
      assignees: ['linus'],
      status: 'Ready',
      statusOptionId: 'opt_ready',
      pullRequests: []
    };
    const application = createFakeApplication(unmappedProject);
    application.loadGitHubExecution = vi.fn(async () => ({
      ...baseExec,
      items: [baseExec.items[0], { issue: secondIssue, linkedWbsItems: [] }]
    }));

    render(PlanView, {
      data: {
        ok: true,
        project: unmappedProject,
        revision: 'rev-1',
        projects: ['plan.json'],
        selectedProject: 'plan.json'
      },
      application
    });

    await fireEvent.click(screen.getByRole('button', { name: 'Execution' }));
    await screen.findByText('Unified SSO authentication');

    const personSelect = screen.getByLabelText<HTMLSelectElement>('Filter by person');
    const optionValues = Array.from(personSelect.options).map((opt) => opt.value);
    expect(optionValues).toEqual(['all', '__unassigned__', 'ada', 'linus']);

    await fireEvent.change(personSelect, { target: { value: 'linus' } });
    expect(screen.getByText('Billing webhook retry queue')).toBeTruthy();
    expect(screen.queryByText('Unified SSO authentication')).toBeNull();
  });
});
