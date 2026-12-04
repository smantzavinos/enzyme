import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createAndLinkGitHubIssue,
  getGitHubProjectSchema,
  githubStatus,
  listOrgGitHubProjects,
  reconcileGitHub,
  refreshGitHub,
  updateGitHubItemFixVersion,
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
      { id: '33333333-3333-4333-8333-333333333333', name: 'Grace Hopper', githubHandle: 'grace' }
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
        githubIssues: [
          { repo: 'acme/platform', number: 10 },
          { repo: 'acme/platform', number: 999 } // missing issue to test partial failure
        ],
        dependencies: [],
        children: []
      },
      {
        id: '55555555-5555-4555-8555-555555555555',
        title: 'Audit cleanup (drifted to v2.5)',
        durationDays: 2,
        githubIssues: [{ repo: 'acme/platform', number: 12 }],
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
  tempDir = await mkdtemp(join(tmpdir(), 'enzyme-gh-slice1-'));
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

describe('GitHub Slice 1 services (UC-1 to UC-3)', () => {
  it('reports token configuration without exposing secrets and discovers org projects + schema (UC-1)', async () => {
    expect(githubStatus({ environment: {} })).toEqual({ ok: true, configured: false });
    const configured = githubStatus({ environment: { ENZYME_GITHUB_TOKEN: 'secret-token' } });
    expect(configured).toEqual({ ok: true, configured: true, apiUrl: 'https://api.github.com' });
    expect(JSON.stringify(configured)).not.toContain('secret-token');

    const orgRes = await listOrgGitHubProjects('acme', deps());
    expect(orgRes.ok).toBe(true);
    if (!orgRes.ok) return;
    expect(orgRes.projects).toHaveLength(1);
    expect(orgRes.repos).toContain('acme/platform');

    const schemaRes = await getGitHubProjectSchema('PVT_acme_1', deps());
    expect(schemaRes.ok).toBe(true);
    if (!schemaRes.ok) return;
    expect(schemaRes.statusField?.options.map((o) => o.name)).toEqual([
      'Backlog',
      'Needs Design',
      'Ready',
      'Up Next',
      'In Progress',
      'In Review',
      'Done'
    ]);
    expect(schemaRes.fields.some((f) => f.id === 'PVTSSF_fix_version')).toBe(true);
  });

  it('refreshes linked issues with multi-repo PR rollups and preserves partial results on per-issue failure (UC-2)', async () => {
    const refreshed = await refreshGitHub('plan.json', ['44444444-4444-4444-8444-444444444444'], deps());
    expect(refreshed.ok).toBe(true);
    if (!refreshed.ok) return;
    const itemResults = refreshed.results['44444444-4444-4444-8444-444444444444'];
    expect(itemResults).toHaveLength(2);
    expect(itemResults[0].ok).toBe(true);
    if (itemResults[0].ok) {
      expect(itemResults[0].issue.status).toBe('In Review');
      expect(itemResults[0].issue.stalled).toBe(true);
      expect(itemResults[0].issue.pullRequests).toHaveLength(2);
      expect(itemResults[0].issue.pullRequests.map((pr) => pr.repo)).toEqual(['acme/auth-svc', 'acme/ui-web']);
    }
    expect(itemResults[1].ok).toBe(false);
  });

  it('creates a GitHub issue, adds it to Project v2 with active Fix Version, and links it with revision checks (UC-2)', async () => {
    const loaded = await loadTestProject();
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    // Stale revision must reject before creating any issue in GitHub
    const stale = await createAndLinkGitHubIssue(
      'plan.json',
      {
        expectedRevision: 'sha256:stale',
        itemId: '44444444-4444-4444-8444-444444444444',
        title: 'Should not be created'
      },
      deps()
    );
    expect(stale.ok).toBe(false);
    expect(state.issues.some((issue) => issue.title === 'Should not be created')).toBe(false);

    const created = await createAndLinkGitHubIssue(
      'plan.json',
      {
        expectedRevision: loaded.snapshot.revision,
        itemId: '55555555-5555-4555-8555-555555555555',
        title: 'New container API boundary spec',
        assignees: ['ada']
      },
      deps()
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.issue.fixVersion).toBe('v2.4');
    expect(created.issue.assignees).toEqual(['ada']);
    expect(created.project.items[1].githubIssues).toContainEqual(created.issue.ref);
  });

  it('reconciles plan against GitHub into 4 buckets and classifies an unadded tracking-repo issue (UC-3)', async () => {
    const report = await reconcileGitHub('plan.json', deps());
    expect(report.ok).toBe(true);
    if (!report.ok) return;

    expect(report.buckets.tracked.map((e) => e.issue.key)).toEqual(['acme/platform#10']);
    expect(report.buckets.unscheduled.map((e) => e.issue.key)).toEqual(['acme/platform#11']);
    expect(report.buckets.drift.map((e) => e.issue.key)).toEqual(['acme/platform#12']);
    expect(report.buckets.unclassified.map((e) => e.issue.key).sort()).toEqual([
      'acme/platform#13',
      'acme/platform#14'
    ]);

    // Classify #14 (not yet in Project v2) -> should auto-add to Project v2 and set Fix Version to v2.4
    const classified = await updateGitHubItemFixVersion(
      'plan.json',
      { repo: 'acme/platform', number: 14, fixVersion: 'v2.4' },
      deps()
    );
    expect(classified.ok).toBe(true);
    if (!classified.ok) return;
    expect(classified.issue.fixVersion).toBe('v2.4');
    expect(classified.issue.projectItemId).toBeDefined();

    // Re-running reconcile should now show #14 moved from unclassified -> unscheduled
    const after = await reconcileGitHub('plan.json', deps());
    expect(after.ok).toBe(true);
    if (!after.ok) return;
    expect(after.buckets.unclassified.map((e) => e.issue.key)).toEqual(['acme/platform#13']);
    expect(after.buckets.unscheduled.map((e) => e.issue.key).sort()).toEqual(['acme/platform#11', 'acme/platform#14']);
  });
});
