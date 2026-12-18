import { createHash } from 'node:crypto';
import { changeBacklog, loadBacklog } from '../src/lib/server/backlog-service';
import { actionQueue, effort, hierarchy, parseBoard, percent, waiting } from '../src/lib/backlog';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GITHUB_FIX_VERSION_ALL, GITHUB_FIX_VERSION_NONE } from '../src/lib/github';
import {
  createGitHubReadCache,
  getExecutionSnapshot,
  getGitHubIssueDetails,
  getGitHubProjectSchema,
  getPeopleSummary,
  listOrgGitHubProjects,
  reconcileGitHub,
  updateGitHubItemAssignees,
  updateGitHubItemFixVersion,
  updateGitHubItemStatus,
  type GitHubServiceDependencies
} from '../src/lib/server/github-service';
import { createCommandService, type ProjectLoadResult } from '../src/lib/server/project-service';
import { createRepository, type ProjectRepository } from '../src/lib/server/repository';
import type { WbsProject } from '../src/lib/wbs';
import {
  createDefaultMockGitHubState,
  createMockGitHubFetch,
  type MockGitHubState
} from './fixtures/mock-github-server';

const NOW_ISO = '2026-08-10T12:00:00.000Z';

function buildProject(): WbsProject {
  return {
    $schema: 'urn:enzyme:schema:wbs:2',
    schemaVersion: 2,
    projectId: '11111111-1111-4111-8111-111111111111',
    title: 'Release v2.4',
    schedule: { startDate: '2026-08-03', workingWeekdays: [1, 2, 3, 4, 5], nonWorkingDates: [] },
    people: [
      { id: '22222222-2222-4222-8222-222222222222', name: 'Ada Lovelace', githubHandle: 'ada' },
      { id: '33333333-3333-4333-8333-333333333333', name: 'Grace Hopper', githubHandle: 'grace' },
      { id: '99999999-9999-4999-8999-999999999999', name: 'Linus Unmapped' }
    ],
    github: {
      org: 'acme',
      projectId: 'PVT_acme_1',
      projectNumber: 1,
      projectTitle: 'Q3 Platform Roadmap',
      trackingRepo: 'acme/platform',
      fixVersionFieldId: 'PVTSSF_fix_version',
      fixVersionFieldName: 'Fix Version',
      fixVersionFieldType: 'single-select',
      activeFixVersion: 'v2.4',
      defaultDwellThresholdHours: 48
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
        title: 'Datacenter rack cable check',
        durationDays: 2,
        percentComplete: 20,
        assigneeIds: ['33333333-3333-4333-8333-333333333333'],
        dependencies: [],
        children: []
      }
    ]
  };
}

let tempDir: string;
let repo: ProjectRepository;
let commandService: ReturnType<typeof createCommandService>;
let state: MockGitHubState;

async function loadTestProject(): Promise<ProjectLoadResult> {
  const loaded = await repo.load({ initialize: false });
  if (!loaded.ok) return loaded;
  return {
    ok: true,
    snapshot: {
      project: loaded.project,
      revision: `sha256:${createHash('sha256').update(JSON.stringify(loaded.project)).digest('hex')}`,
      path: loaded.path
    }
  };
}

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'enzyme-gh-slice2-'));
  const filePath = join(tempDir, 'plan.json');
  await writeFile(filePath, JSON.stringify(buildProject(), null, 2));
  repo = createRepository(filePath);
  commandService = createCommandService({
    load: async (name) =>
      name === 'plan.json' ? loadTestProject() : { ok: false, error: { message: 'Not found', path: name } },
    repository: (name) => (name === 'plan.json' ? repo : undefined)
  });
  state = createDefaultMockGitHubState(NOW_ISO);
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

function deps(): GitHubServiceDependencies {
  return {
    configuration: { token: state.token, apiUrl: 'http://127.0.0.1:9999' },
    fetcher: createMockGitHubFetch(state),
    now: () => new Date(NOW_ISO),
    loadProject: async (name) =>
      name === 'plan.json' ? loadTestProject() : { ok: false, error: { message: 'Not found', path: name } },
    executeCommand: (...args) => commandService.executeCommand(...args)
  };
}

describe('Spine backlog', () => {
  it('rejects release edits on completed issues and stale release assignments', async () => {
    const [active, closed] = state.issues;
    closed.state = 'CLOSED';
    const { cards, revision } = parseBoard(await loadBacklog('plan.json', deps()));
    const changeVersion = (index: number) =>
      changeBacklog(
        'plan.json',
        { action: 'Fix version', value: 'v2.5', revision, id: cards[index].id, stamp: cards[index].stamp },
        deps()
      );
    expect(await changeVersion(1)).toMatchObject({ ok: false, error: { code: 'operation-rejected' } });
    expect(closed.fixVersionOptionId).toBe('fv_2_4');
    active.fixVersionOptionId = undefined;
    expect(await changeVersion(0)).toMatchObject({ ok: false, error: { code: 'revision-conflict' } });
    expect(active.fixVersionOptionId).toBeUndefined();
  });
  it('allows explicit assistance on a referenced PR without claiming it and rechecks the live link and pause label', async () => {
    const issue = state.issues[0];
    const reference = {
      ...issue.pullRequests[1],
      repo: issue.repo,
      url: `https://github.com/${issue.repo}/pull/88`,
      referenceOnly: true
    };
    issue.pullRequests = [reference];
    const { cards, revision } = parseBoard(await loadBacklog('plan.json', deps()));
    const card = cards[0];
    expect(card.closingPrs).toEqual([]);
    const request = { id: card.id, stamp: card.stamp, revision, value: 'acme/platform#88' };
    const run = (action: string) => changeBacklog('plan.json', { ...request, action }, deps());
    expect(await run('review')).toEqual({ ok: true });
    expect(await run('fix')).toEqual({ ok: true });
    reference.labels = ['fix-bot:paused'];
    expect(await run('fix')).toMatchObject({ ok: false, error: { code: 'operation-rejected' } });
    reference.labels = [];
    reference.state = 'CLOSED';
    expect(await run('review')).toMatchObject({ ok: false, error: { code: 'operation-rejected' } });
    reference.state = 'OPEN';
    issue.pullRequests = [];
    expect(await run('review')).toMatchObject({ ok: false, error: { code: 'operation-rejected' } });
    expect(reference.comments).toEqual(['/devbot review', '/devbot fix']);
    expect(issue.comments).toBeUndefined();
  });
  it('denies manual assistance on a reference outside the tracking and team repositories', async () => {
    const issue = state.issues[0];
    const reference = issue.pullRequests[1];
    reference.referenceOnly = true;
    const { cards, revision } = parseBoard(await loadBacklog('plan.json', deps()));
    expect(
      await changeBacklog(
        'plan.json',
        { id: cards[0].id, stamp: cards[0].stamp, revision, action: 'fix', value: 'acme/ui-web#88' },
        deps()
      )
    ).toMatchObject({ ok: false, error: { code: 'operation-rejected' } });
    expect(reference.comments).toBeUndefined();
  });
  it('posts a single gate-specific command without advancing the bot or accepting a stale repeat', async () => {
    const x = state.issues[0];
    x.fields = { Driver: 'Bot', 'Waiting for': '💬 answer' };
    x.statusOptionId = 'pause';
    state.statusOptions.push({ id: 'pause', name: 'Your turn', color: 'GRAY' });
    const { revision, cards } = parseBoard(await loadBacklog('plan.json', deps()));
    const change = { id: x.nodeId, stamp: cards[0].stamp, revision, action: 'reply', value: '1A, 2B' };
    expect(await changeBacklog('plan.json', { ...change, action: 'approve' }, deps())).toMatchObject({ ok: false });
    expect(await changeBacklog('plan.json', change, deps())).toEqual({ ok: true });
    expect(await changeBacklog('plan.json', change, deps())).toMatchObject({
      ok: false,
      error: { code: 'revision-conflict' }
    });
    expect(x.comments).toEqual(['/devbot answer: 1A, 2B']);
    expect(x.statusOptionId).toBe('pause');
  });
  it('rolls up mixed descendants across versions without counting containers or human activity as bot WIP', async () => {
    const [epic, story, leaf, other] = state.issues;
    epic.labels = ['epic'];
    epic.fields = { Driver: 'Bot' };
    story.parentId = epic.nodeId;
    story.fields = { Driver: 'Bot' };
    leaf.parentId = story.nodeId;
    leaf.fields = { Driver: 'Bot' };
    leaf.statusOptionId = 'opt_in_progress';
    other.parentId = epic.nodeId;
    other.state = 'CLOSED';
    state.statusOptions.push({ id: 'wait', name: 'Your turn', color: 'YELLOW' });
    state.statusOptions = state.statusOptions.map((o) => ({
      ...o,
      name: o.name.replace('In Progress', 'In progress').replace('In Review', 'In review')
    }));
    state.issues.push({
      ...leaf,
      nodeId: 'I_x',
      number: 100,
      projectItemId: 'P_x',
      statusOptionId: 'wait',
      fields: { Driver: 'Bot', 'Waiting for': '💬 answer' },
      comments: ['⭐ 1A']
    });
    const data = parseBoard(await loadBacklog('plan.json', deps()));
    const tree = hierarchy(data.cards);
    const children = tree.leaves(data.cards[0]);
    expect(children.map((c) => c.ref.number)).toEqual([12, 13, 100]);
    expect(percent(children)).toBe(33);
    expect(effort(data.cards).wip).toBe(1);
    expect(actionQueue(data.cards).map((x) => x.recommendation)).toEqual(['⭐ 1A']);
    const wait = data.cards.find((x) => x.id === 'I_x')!;
    expect(waiting(wait)).toBe('Answer');
    const blocked = { ...wait, status: 'In progress', fields: { Driver: 'Human' }, labels: ['blocked'] };
    const merge = { ...wait, fields: { Driver: 'Bot', 'Waiting for': '🔀 merge PR' } };
    const paused = { ...wait, fields: { Driver: 'Bot', 'Waiting for': "⏳ Bot's turn" } };
    expect(actionQueue([blocked, wait, paused, merge]).map(waiting)).toEqual(['Merge PR', 'Answer', 'Blocked']);
  });
  it('rejects container automation, foreign PR commands and stale cards without writing', async () => {
    const [parent, child] = state.issues;
    parent.statusOptionId = 'opt_backlog';
    child.parentId = parent.nodeId;
    const { cards, revision } = parseBoard(await loadBacklog('plan.json', deps()));
    const change = (index: number, action: string, value = '') =>
      changeBacklog('plan.json', { revision, stamp: cards[index].stamp, id: cards[index].id, action, value }, deps());
    expect(await change(0, 'Driver', 'Bot')).toMatchObject({ ok: false, error: { code: 'operation-rejected' } });
    expect(await change(1, 'review', 'acme/platform#99')).toMatchObject({
      ok: false,
      error: { code: 'operation-rejected' }
    });
    expect(await change(1, 'Waiting for', 'merge PR')).toMatchObject({ ok: false, error: { code: 'invalid-request' } });
    child.statusOptionId = 'opt_backlog';
    expect(await change(1, 'commit')).toMatchObject({ ok: false, error: { code: 'revision-conflict' } });
    expect(child.statusOptionId).toBe('opt_backlog');
  });
});

describe('GitHub Slice 2 services (UC-4 to UC-6)', () => {
  it('loads Execution snapshot with dynamic stages, dwell/stalled detection, PR rollups, and active native tasks (UC-4 & UC-5)', async () => {
    const res = await getExecutionSnapshot('plan.json', deps());
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.statusOptions.map((o) => o.name)).toContain('In Review');
    expect(res.items.map((entry) => entry.issue.key)).toEqual(['acme/platform#10', 'acme/platform#11']);

    const issue10 = res.items.find((entry) => entry.issue.key === 'acme/platform#10')!;
    expect(issue10.issue.status).toBe('In Review');
    expect(issue10.issue.dwellHours).toBe(60);
    expect(issue10.issue.stalled).toBe(true);
    expect(issue10.issue.dwellApproximate).toBeFalsy();
    expect(issue10.linkedWbsItems.map((w) => w.itemId)).toEqual(['44444444-4444-4444-8444-444444444444']);

    const issue11 = res.items.find((entry) => entry.issue.key === 'acme/platform#11')!;
    expect(issue11.issue.dwellHours).toBe(6);
    expect(issue11.issue.stalled).toBe(false);
    expect(issue11.linkedWbsItems).toEqual([]);

    // Native task (unlinked leaf with percentComplete = 20) is derived separately
    expect(res.activeNativeTasks.map((t) => t.itemId)).toEqual(['55555555-5555-4555-8555-555555555555']);
  });

  it('updates stage and assignees authoritatively and surfaces GitHub mutation errors cleanly (UC-4)', async () => {
    // Move #11 from Ready -> In Progress
    const moved = await updateGitHubItemStatus(
      'plan.json',
      { repo: 'acme/platform', number: 11, projectItemId: 'PVTI_11', statusOptionId: 'opt_in_progress' },
      deps()
    );
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.issue.status).toBe('In Progress');

    // Simulated GitHub failure on next mutation
    state.failNextMutation = 'Insufficient project write permissions';
    const failed = await updateGitHubItemStatus(
      'plan.json',
      { repo: 'acme/platform', number: 11, projectItemId: 'PVTI_11', statusOptionId: 'opt_done' },
      deps()
    );
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.error.message).toContain('Insufficient project write permissions');
    }

    // Update assignees on #11
    const reassigned = await updateGitHubItemAssignees(
      'plan.json',
      { repo: 'acme/platform', number: 11, assignees: ['ada', 'grace'] },
      deps()
    );
    expect(reassigned.ok).toBe(true);
    if (!reassigned.ok) return;
    expect(reassigned.issue.assignees).toEqual(['ada', 'grace']);
  });

  it('returns chronological stage transition history and cross-repo PR breakdown for issue details (UC-5)', async () => {
    const details = await getGitHubIssueDetails('plan.json', 'acme', 'platform', 10, deps());
    expect(details.ok).toBe(true);
    if (!details.ok) return;
    expect(details.transitions.map((t) => t.toStatus)).toEqual(['In Progress', 'In Review']);
    expect(details.transitions[0].durationHours).toBe(40);
    expect(details.pullRequests.map((pr) => `${pr.repo}#${pr.number}`)).toEqual(['acme/auth-svc#41', 'acme/ui-web#88']);
  });

  it('aggregates per-person workload, org review queues, stalled counts, and time-windowed activity (UC-6)', async () => {
    const summary24h = await getPeopleSummary('plan.json', undefined, undefined, deps());
    expect(summary24h.ok).toBe(true);
    if (!summary24h.ok) return;

    const ada = summary24h.people.find((p) => p.githubHandle === 'ada')!;
    const grace = summary24h.people.find((p) => p.githubHandle === 'grace')!;
    const linus = summary24h.people.find((p) => p.name === 'Linus Unmapped')!;

    expect(ada.activeIssues.map((e) => e.issue.key)).toEqual(['acme/platform#10']);
    expect(ada.stalledCount).toBe(1);
    expect(ada.reviewQueue.map((pr) => `${pr.repo}#${pr.number}`)).toEqual(['acme/billing-svc#19']);
    expect(ada.activity.some((ev) => ev.kind === 'commit-group' && ev.repo === 'acme/ui-web')).toBe(true);
    expect(ada.activity.some((ev) => ev.kind === 'pr-event' && ev.action === 'merged')).toBe(true);

    expect(grace.reviewQueue.map((pr) => `${pr.repo}#${pr.number}`)).toEqual(['acme/ui-web#88']);
    expect(grace.activeNativeTasks.map((t) => t.itemId)).toEqual(['55555555-5555-4555-8555-555555555555']);
    expect(grace.activity.some((ev) => ev.kind === 'status-change' && ev.toStatus === 'Ready')).toBe(true);

    expect(linus.githubHandle).toBeUndefined();
    expect(linus.activeIssues).toEqual([]);

    // Narrow 2-hour window excludes older 3h/4h/6h events
    const twoHoursAgo = new Date(Date.parse(NOW_ISO) - 2 * 3_600_000).toISOString();
    const summary2h = await getPeopleSummary('plan.json', twoHoursAgo, NOW_ISO, deps());
    expect(summary2h.ok).toBe(true);
    if (!summary2h.ok) return;
    expect(summary2h.teamActivity.length).toBeLessThan(summary24h.teamActivity.length);
  });

  it('retries transient HTTP 502 GraphQL responses and includes operation name on persistent failure', async () => {
    state.transientFailures = { status: 502, remaining: 2 };
    const recovered = await getPeopleSummary('plan.json', undefined, undefined, deps());
    expect(recovered.ok).toBe(true);

    state.failStatusCode = 502;
    const failed = await getPeopleSummary('plan.json', undefined, undefined, deps());
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.error.code).toBe('github-unavailable');
      expect(failed.error.message).toMatch(/GitHub GraphQL \(\w+\) failed with HTTP 502/);
    }
  });

  it('uses 2-phase project hydration to hydrate only active Fix Version issues', async () => {
    state.requestLog = [];
    const res = await getExecutionSnapshot('plan.json', deps());
    expect(res.ok).toBe(true);

    const metadataCalls = state.requestLog.filter((entry) => entry.operation === 'ListProjectItemsMetadata');
    const hydrateCalls = state.requestLog.filter((entry) => entry.operation === 'HydrateProjectIssues');
    expect(metadataCalls).toHaveLength(1);
    expect(hydrateCalls).toHaveLength(1);
    // Only v2.4 items (I_10, I_11) are hydrated; v2.5 (I_12) and unclassified (I_13) are skipped.
    expect(hydrateCalls[0].hydratedIds?.sort()).toEqual(['I_10', 'I_11']);
  });

  it('uses direct repo GraphQL and private-repo commit queries (zero Search API calls) when activeRepos is configured', async () => {
    const scopedProject = buildProject();
    scopedProject.github = { ...scopedProject.github!, activeRepos: ['acme/auth-svc', 'acme/ui-web'] };
    await writeFile(join(tempDir, 'plan.json'), JSON.stringify(scopedProject, null, 2));

    state.requestLog = [];
    state.repoCommits = [
      {
        repo: 'acme/auth-svc',
        sha: 'priv1234',
        author: 'grace',
        message: 'Harden private SAML verifier',
        timestamp: new Date(Date.parse(NOW_ISO) - 2 * 3_600_000).toISOString(),
        url: 'https://github.com/acme/auth-svc/commit/priv1234'
      }
    ];

    const summary = await getPeopleSummary('plan.json', undefined, undefined, deps());
    expect(summary.ok).toBe(true);
    if (!summary.ok) return;

    // Zero GitHub Search API calls (ListOrgOpenPRs / ListOrgRecentPRs)
    expect(state.requestLog.some((e) => e.operation === 'ListOrgOpenPRs' || e.operation === 'ListOrgRecentPRs')).toBe(
      false
    );
    expect(state.requestLog.some((e) => e.operation === 'ListRepoOpenPRs')).toBe(true);
    expect(state.requestLog.some((e) => e.operation === 'ListRepoRecentPRs')).toBe(true);
    expect(state.requestLog.some((e) => e.path === '/repos/acme/auth-svc/commits')).toBe(true);

    // Grace sees acme/ui-web#88 in review queue AND her private-repo commit in acme/auth-svc
    const grace = summary.people.find((p) => p.githubHandle === 'grace')!;
    expect(grace.reviewQueue.map((pr) => `${pr.repo}#${pr.number}`)).toEqual(['acme/ui-web#88']);
    expect(
      grace.activity.some(
        (ev) => ev.kind === 'commit-group' && ev.repo === 'acme/auth-svc' && ev.latestMessage.includes('private SAML')
      )
    ).toBe(true);

    // Ada's acme/billing-svc#19 is excluded because billing-svc is outside activeRepos
    const ada = summary.people.find((p) => p.githubHandle === 'ada')!;
    expect(ada.reviewQueue).toEqual([]);
    expect(ada.activity.some((ev) => ev.kind === 'commit-group' && ev.repo === 'acme/ui-web')).toBe(true);
  });

  it('reuses server cache across tabs, bypasses on forceRefresh, and write-through patches on mutation', async () => {
    const cache = createGitHubReadCache();
    state.requestLog = [];

    // 1) Load Queue & Delivery -> populates schema + board metadata + per-issue entity cache
    const exec1 = await getExecutionSnapshot('plan.json', { ...deps(), cache });
    expect(exec1.ok).toBe(true);
    if (exec1.ok) {
      expect(exec1.fetchedAt).toBe(NOW_ISO);
    }
    expect(state.requestLog.filter((e) => e.operation === 'ListProjectItemsMetadata')).toHaveLength(1);
    expect(state.requestLog.filter((e) => e.operation === 'GetProjectSchema')).toHaveLength(1);
    expect(state.requestLog.filter((e) => e.operation === 'HydrateProjectIssues')).toHaveLength(1);

    // 2) Switch to People & Activity -> reuses cached schema + board metadata + hydrated entities
    const people1 = await getPeopleSummary('plan.json', undefined, undefined, { ...deps(), cache });
    expect(people1.ok).toBe(true);
    if (people1.ok) {
      expect(people1.fetchedAt).toBe(NOW_ISO);
    }
    expect(state.requestLog.filter((e) => e.operation === 'ListProjectItemsMetadata')).toHaveLength(1);
    expect(state.requestLog.filter((e) => e.operation === 'GetProjectSchema')).toHaveLength(1);
    expect(state.requestLog.filter((e) => e.operation === 'HydrateProjectIssues')).toHaveLength(1);

    // 3) Explicit forceRefresh bypasses cache
    const exec2 = await getExecutionSnapshot('plan.json', { ...deps(), cache, forceRefresh: true });
    expect(exec2.ok).toBe(true);
    expect(state.requestLog.filter((e) => e.operation === 'ListProjectItemsMetadata')).toHaveLength(2);
    expect(state.requestLog.filter((e) => e.operation === 'HydrateProjectIssues')).toHaveLength(2);

    // 4) Mutation write-through patches cached metadata + issue entity without re-listing or re-hydrating the board
    const moved = await updateGitHubItemStatus(
      'plan.json',
      { repo: 'acme/platform', number: 11, projectItemId: 'PVTI_11', statusOptionId: 'opt_in_progress' },
      { ...deps(), cache }
    );
    expect(moved.ok).toBe(true);
    const exec3 = await getExecutionSnapshot('plan.json', { ...deps(), cache });
    expect(exec3.ok).toBe(true);
    if (exec3.ok) {
      expect(exec3.items.find((entry) => entry.issue.key === 'acme/platform#11')?.issue.status).toBe('In Progress');
    }
    expect(state.requestLog.filter((e) => e.operation === 'ListProjectItemsMetadata')).toHaveLength(2);
    expect(state.requestLog.filter((e) => e.operation === 'HydrateProjectIssues')).toHaveLength(2);
  });

  it('incrementally hydrates only uncached issues across Fix Version switches and serves issue details with zero extra calls', async () => {
    const cache = createGitHubReadCache();
    state.requestLog = [];

    // Load v2.4 -> hydrates #10 and #11
    const v24 = await getExecutionSnapshot('plan.json', { ...deps(), cache, fixVersions: ['v2.4'] });
    expect(v24.ok).toBe(true);
    const hydrate1 = state.requestLog.filter((e) => e.operation === 'HydrateProjectIssues');
    expect(hydrate1).toHaveLength(1);
    expect([...(hydrate1[0]?.hydratedIds ?? [])].sort()).toEqual(['I_10', 'I_11']);

    // Expand selection to v2.4 + v2.5 -> only hydrates the missing v2.5 item (#12), NOT #10/#11
    const combined = await getExecutionSnapshot('plan.json', { ...deps(), cache, fixVersions: ['v2.4', 'v2.5'] });
    expect(combined.ok).toBe(true);
    if (combined.ok) {
      expect(combined.items.map((entry) => entry.issue.ref.number).sort((a, b) => a - b)).toEqual([10, 11, 12]);
    }
    const hydrate2 = state.requestLog.filter((e) => e.operation === 'HydrateProjectIssues');
    expect(hydrate2).toHaveLength(2);
    expect(hydrate2[1]?.hydratedIds).toEqual(['I_12']);
    expect(state.requestLog.filter((e) => e.operation === 'ListProjectItemsMetadata')).toHaveLength(1);

    // Opening details drawer for already-hydrated #10 makes ZERO additional GitHub calls
    const countBeforeDetails = state.requestLog.length;
    const details = await getGitHubIssueDetails('plan.json', 'acme', 'platform', 10, { ...deps(), cache });
    expect(details.ok).toBe(true);
    if (details.ok) {
      expect(details.issue.ref.number).toBe(10);
      expect(details.pullRequests.length).toBeGreaterThan(0);
    }
    expect(state.requestLog).toHaveLength(countBeforeDetails);

    // Explicit forceRefresh on issue details hits GitHub
    const forcedDetails = await getGitHubIssueDetails('plan.json', 'acme', 'platform', 10, {
      ...deps(),
      cache,
      forceRefresh: true
    });
    expect(forcedDetails.ok).toBe(true);
    expect(state.requestLog.length).toBeGreaterThan(countBeforeDetails);
  });

  it('write-through patches Fix Version and assignee mutations into cached board metadata and entities', async () => {
    const cache = createGitHubReadCache();
    state.requestLog = [];

    const initial = await getExecutionSnapshot('plan.json', { ...deps(), cache, fixVersions: ['v2.4'] });
    expect(initial.ok).toBe(true);
    if (!initial.ok) return;
    expect(initial.items.map((e) => e.issue.ref.number).sort((a, b) => a - b)).toEqual([10, 11]);

    // Move #12 from v2.5 into v2.4
    const fixUpdated = await updateGitHubItemFixVersion(
      'plan.json',
      { repo: 'acme/platform', number: 12, fixVersion: 'v2.4' },
      { ...deps(), cache }
    );
    expect(fixUpdated.ok).toBe(true);

    // Next v2.4 snapshot includes #12 without re-querying metadata or re-hydrating
    const afterFix = await getExecutionSnapshot('plan.json', { ...deps(), cache, fixVersions: ['v2.4'] });
    expect(afterFix.ok).toBe(true);
    if (afterFix.ok) {
      expect(afterFix.items.map((e) => e.issue.ref.number).sort((a, b) => a - b)).toEqual([10, 11, 12]);
    }
    expect(state.requestLog.filter((e) => e.operation === 'ListProjectItemsMetadata')).toHaveLength(1);
    expect(state.requestLog.filter((e) => e.operation === 'HydrateProjectIssues')).toHaveLength(1);

    // Update assignees on #11 -> patched into entity cache immediately
    const reassigned = await updateGitHubItemAssignees(
      'plan.json',
      { repo: 'acme/platform', number: 11, assignees: ['grace'] },
      { ...deps(), cache }
    );
    expect(reassigned.ok).toBe(true);
    const countBeforeDetails = state.requestLog.length;
    const details = await getGitHubIssueDetails('plan.json', 'acme', 'platform', 11, { ...deps(), cache });
    expect(details.ok).toBe(true);
    if (details.ok) {
      expect(details.issue.assignees).toEqual(['grace']);
    }
    expect(state.requestLog).toHaveLength(countBeforeDetails);
  });

  it('deduplicates concurrent in-flight GitHub reads via singleflight', async () => {
    const cache = createGitHubReadCache();
    state.requestLog = [];

    const [a, b] = await Promise.all([
      getExecutionSnapshot('plan.json', { ...deps(), cache }),
      getExecutionSnapshot('plan.json', { ...deps(), cache })
    ]);
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    expect(state.requestLog.filter((e) => e.operation === 'GetProjectSchema')).toHaveLength(1);
    expect(state.requestLog.filter((e) => e.operation === 'ListProjectItemsMetadata')).toHaveLength(1);
    expect(state.requestLog.filter((e) => e.operation === 'HydrateProjectIssues')).toHaveLength(1);
  });

  it('caches People & Activity PR/commit queries across bucketed rolling windows, plus org projects, schema, and reconcile', async () => {
    const project = buildProject();
    project.github = { ...project.github!, activeRepos: ['acme/auth-svc', 'acme/ui-web'] };
    await writeFile(join(tempDir, 'plan.json'), `${JSON.stringify(project, null, 2)}\n`, 'utf8');
    const cache = createGitHubReadCache();
    state.requestLog = [];

    const baseMs = Date.parse(NOW_ISO);
    const p1 = await getPeopleSummary('plan.json', undefined, undefined, {
      ...deps(),
      cache,
      now: () => new Date(baseMs)
    });
    expect(p1.ok).toBe(true);
    const callsAfterFirstPeople = state.requestLog.length;
    expect(callsAfterFirstPeople).toBeGreaterThan(0);

    // 30 seconds later (same 2-minute bucket): zero additional GitHub calls
    const p2 = await getPeopleSummary('plan.json', undefined, undefined, {
      ...deps(),
      cache,
      now: () => new Date(baseMs + 30_000)
    });
    expect(p2.ok).toBe(true);
    expect(state.requestLog).toHaveLength(callsAfterFirstPeople);

    // Org projects and project schema are cached across repeated settings modal opens
    const org1 = await listOrgGitHubProjects('acme', { ...deps(), cache, now: () => new Date(baseMs) });
    expect(org1.ok).toBe(true);
    const afterOrg1 = state.requestLog.length;
    const org2 = await listOrgGitHubProjects('acme', { ...deps(), cache, now: () => new Date(baseMs + 10_000) });
    expect(org2.ok).toBe(true);
    expect(state.requestLog).toHaveLength(afterOrg1);

    const schema1 = await getGitHubProjectSchema('PVT_acme_1', { ...deps(), cache, now: () => new Date(baseMs) });
    expect(schema1.ok).toBe(true);
    expect(state.requestLog).toHaveLength(afterOrg1); // already cached by getPeopleSummary

    // Reconcile reuses board metadata + hydrated entities and caches tracking repo issues
    const rec1 = await reconcileGitHub('plan.json', { ...deps(), cache, now: () => new Date(baseMs) });
    expect(rec1.ok).toBe(true);
    const afterRec1 = state.requestLog.length;
    const rec2 = await reconcileGitHub('plan.json', { ...deps(), cache, now: () => new Date(baseMs + 15_000) });
    expect(rec2.ok).toBe(true);
    expect(state.requestLog).toHaveLength(afterRec1);
  });

  it('serves stale cached snapshots immediately and revalidates in the background (SWR)', async () => {
    const cache = createGitHubReadCache();
    state.requestLog = [];
    const baseMs = Date.parse(NOW_ISO);

    // Initial load at t=0
    const snap1 = await getExecutionSnapshot('plan.json', { ...deps(), cache, now: () => new Date(baseMs) });
    expect(snap1.ok).toBe(true);
    if (!snap1.ok) return;
    expect(snap1.items.find((e) => e.issue.ref.number === 11)?.issue.status).toBe('Ready');

    // Simulate external GitHub change outside Enzyme
    const issue11 = state.issues.find((i) => i.number === 11)!;
    issue11.statusOptionId = 'opt_in_progress';

    // At t = +4 minutes (past 3m fresh TTL, inside 15m stale TTL): returns stale cached data immediately
    // and triggers background revalidation
    const snap2 = await getExecutionSnapshot('plan.json', {
      ...deps(),
      cache,
      now: () => new Date(baseMs + 4 * 60_000)
    });
    expect(snap2.ok).toBe(true);
    if (snap2.ok) {
      expect(snap2.items.find((e) => e.issue.ref.number === 11)?.issue.status).toBe('Ready');
    }

    // Wait a tick for the background SWR refresh to settle
    await new Promise((resolve) => setTimeout(resolve, 30));

    // Next read serves the refreshed background data with zero new GitHub calls
    const callsAfterSwr = state.requestLog.length;
    const snap3 = await getExecutionSnapshot('plan.json', {
      ...deps(),
      cache,
      now: () => new Date(baseMs + 4 * 60_000 + 1_000)
    });
    expect(snap3.ok).toBe(true);
    if (snap3.ok) {
      expect(snap3.items.find((e) => e.issue.ref.number === 11)?.issue.status).toBe('In Progress');
    }
    expect(state.requestLog).toHaveLength(callsAfterSwr);
  });

  it('filters execution snapshots by multiple Fix Versions, No Fix Version, and All while reusing board metadata cache', async () => {
    const cache = createGitHubReadCache();
    state.requestLog = [];

    // Default loads activeFixVersion (v2.4) and exposes availableFixVersions + fixVersionOptions
    const defaultSnap = await getExecutionSnapshot('plan.json', { ...deps(), cache });
    expect(defaultSnap.ok).toBe(true);
    if (!defaultSnap.ok) return;
    expect(defaultSnap.selectedFixVersions).toEqual(['v2.4']);
    expect(defaultSnap.availableFixVersions).toEqual(['v2.4', 'v2.5']);
    expect(defaultSnap.fixVersionOptions?.map((o) => o.name)).toEqual(['v2.4', 'v2.5']);
    expect(defaultSnap.items.map((e) => e.issue.ref.number).sort((a, b) => a - b)).toEqual([10, 11]);
    expect(state.requestLog.filter((e) => e.operation === 'ListProjectItemsMetadata')).toHaveLength(1);

    // Selecting v2.5 + No Fix Version reuses cached board metadata (still 1 ListProjectItemsMetadata call)
    const multiSnap = await getExecutionSnapshot('plan.json', {
      ...deps(),
      cache,
      fixVersions: ['v2.5', GITHUB_FIX_VERSION_NONE]
    });
    expect(multiSnap.ok).toBe(true);
    if (!multiSnap.ok) return;
    expect(multiSnap.selectedFixVersions).toEqual(['v2.5', GITHUB_FIX_VERSION_NONE]);
    expect(multiSnap.items.map((e) => e.issue.ref.number).sort((a, b) => a - b)).toEqual([12, 13]);
    expect(multiSnap.items.find((e) => e.issue.ref.number === 13)?.issue.fixVersion).toBeUndefined();
    expect(state.requestLog.filter((e) => e.operation === 'ListProjectItemsMetadata')).toHaveLength(1);

    // Selecting No Fix Version alone returns only #13
    const noneSnap = await getExecutionSnapshot('plan.json', {
      ...deps(),
      cache,
      fixVersions: [GITHUB_FIX_VERSION_NONE]
    });
    expect(noneSnap.ok).toBe(true);
    if (!noneSnap.ok) return;
    expect(noneSnap.items.map((e) => e.issue.ref.number)).toEqual([13]);
    expect(state.requestLog.filter((e) => e.operation === 'ListProjectItemsMetadata')).toHaveLength(1);

    // Selecting All returns every board item (#10, #11, #12, #13)
    const allSnap = await getExecutionSnapshot('plan.json', {
      ...deps(),
      cache,
      fixVersions: [GITHUB_FIX_VERSION_ALL]
    });
    expect(allSnap.ok).toBe(true);
    if (!allSnap.ok) return;
    expect(allSnap.selectedFixVersions).toEqual([GITHUB_FIX_VERSION_ALL]);
    expect(allSnap.items.map((e) => e.issue.ref.number).sort((a, b) => a - b)).toEqual([10, 11, 12, 13]);
    expect(state.requestLog.filter((e) => e.operation === 'ListProjectItemsMetadata')).toHaveLength(1);
  });

  it('keeps checks beyond the first page, including duplicate job names and non-blocking outcomes', async () => {
    const pr = state.issues[0].pullRequests[1];
    pr.checkContexts = Array.from({ length: 100 }, (_, i) => ({ name: `matrix-${i}`, conclusion: 'SUCCESS' }));
    pr.checkContexts.push(
      { name: 'matrix-0', conclusion: 'FAILURE' },
      { name: 'coverage', conclusion: 'SKIPPED' },
      { name: 'smoke', status: 'QUEUED' }
    );
    const board = parseBoard(await loadBacklog('plan.json', deps()));
    const result = board.cards[0].pullRequests.find((p) => p.number === 88);
    expect(result?.checkSummary).toMatchObject({ total: 103, failing: 1, pending: 1 });
    expect(result?.checks?.slice(100)).toEqual([
      { name: 'matrix-0', result: 'failing', detail: 'failure' },
      { name: 'coverage', result: 'skipped', detail: 'skipped' },
      { name: 'smoke', result: 'pending', detail: 'queued' }
    ]);
  });

  it('batch-hydrates rich PR merge-readiness fields once and serves them from per-PR cache across views', async () => {
    const cache = createGitHubReadCache();
    state.requestLog = [];

    const snap = await getExecutionSnapshot('plan.json', { ...deps(), cache });
    expect(snap.ok).toBe(true);
    if (!snap.ok) return;

    const issue10 = snap.items.find((entry) => entry.issue.ref.number === 10)!;
    const uiPr = issue10.issue.pullRequests.find((pr) => pr.repo === 'acme/ui-web' && pr.number === 88)!;
    expect(uiPr.nodeId).toBe('PR_ui_88');
    expect(uiPr.requestedReviewers).toEqual(['grace']);
    expect(uiPr.unresolvedThreadCount).toBe(2);
    expect(uiPr.mergeable).toBe('mergeable');
    expect(uiPr.mergeStateStatus).toBe('unstable');
    expect(uiPr.baseRefName).toBe('main');
    expect(uiPr.additions).toBe(88);
    expect(uiPr.deletions).toBe(19);
    expect(uiPr.checkSummary).toEqual({
      total: 3,
      passing: 2,
      failing: 1,
      pending: 0,
      failingNames: ['unit-tests']
    });

    const authPr = issue10.issue.pullRequests.find((pr) => pr.repo === 'acme/auth-svc' && pr.number === 41)!;
    expect(authPr.reviews?.map((r) => [r.author, r.state])).toEqual([['grace', 'approved']]);
    expect(authPr.mergedAt).toBeTruthy();

    expect(state.requestLog.filter((e) => e.operation === 'HydratePullRequests')).toHaveLength(1);

    // Subsequent execution snapshot and issue details hit per-PR cache with zero extra HydratePullRequests calls
    const countAfterFirst = state.requestLog.length;
    const snap2 = await getExecutionSnapshot('plan.json', { ...deps(), cache });
    expect(snap2.ok).toBe(true);
    const details = await getGitHubIssueDetails('plan.json', 'acme', 'platform', 10, { ...deps(), cache });
    expect(details.ok).toBe(true);
    expect(state.requestLog).toHaveLength(countAfterFirst);
  });
});
