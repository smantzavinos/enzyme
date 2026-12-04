import { describe, expect, it } from 'vitest';
import { parseCommandRequest } from '../src/lib/commands';
import {
  deriveActiveNativeTasks,
  formatDwellDuration,
  normalizeGitHubHandle,
  normalizeGitHubIssueRef,
  normalizeGitHubRepo,
  summarizePullRequests
} from '../src/lib/github';
import { calculateSchedule } from '../src/lib/scheduling';
import { applyCommand } from '../src/lib/server/project-service';
import { validateProject } from '../src/lib/validation';
import {
  addGitHubIssueLink,
  clearProjectGitHubConfig,
  removeGitHubIssueLink,
  setPersonGitHubHandle,
  setProjectGitHubConfig,
  type WbsProject
} from '../src/lib/wbs';

function baseProject(): WbsProject {
  return {
    $schema: 'urn:enzyme:schema:wbs:2',
    schemaVersion: 2,
    projectId: '11111111-1111-4111-8111-111111111111',
    title: 'GitHub Test Plan',
    schedule: { startDate: '2026-08-03', workingWeekdays: [1, 2, 3, 4, 5], nonWorkingDates: [] },
    people: [
      { id: '22222222-2222-4222-8222-222222222222', name: 'Ada Lovelace' },
      { id: '33333333-3333-4333-8333-333333333333', name: 'Grace Hopper' }
    ],
    items: [
      {
        id: '44444444-4444-4444-8444-444444444444',
        title: 'SSO Auth',
        durationDays: 3,
        dependencies: [],
        assigneeIds: ['22222222-2222-4222-8222-222222222222'],
        children: []
      },
      {
        id: '55555555-5555-4555-8555-555555555555',
        title: 'Hardware rack setup',
        durationDays: 2,
        percentComplete: 0,
        dependencies: [],
        assigneeIds: ['33333333-3333-4333-8333-333333333333'],
        children: []
      },
      {
        id: '66666666-6666-4666-8666-666666666666',
        title: 'Future doc review',
        durationDays: 2,
        percentComplete: 0,
        constraint: { type: 'start-no-earlier-than', date: '2026-08-20' },
        dependencies: [],
        children: []
      },
      {
        id: '77777777-7777-4777-8777-777777777777',
        title: 'Completed hardware test',
        durationDays: 1,
        percentComplete: 100,
        dependencies: [],
        children: []
      }
    ]
  };
}

describe('GitHub normalizers & formatters', () => {
  it('normalizes GitHub handles and rejects invalid formats', () => {
    expect(normalizeGitHubHandle('@Ada-Lovelace')).toBe('ada-lovelace');
    expect(normalizeGitHubHandle('octocat')).toBe('octocat');
    expect(normalizeGitHubHandle('-bad')).toBeUndefined();
    expect(normalizeGitHubHandle('bad--name')).toBeUndefined();
    expect(normalizeGitHubHandle('')).toBeUndefined();
  });

  it('normalizes GitHub issue refs from shorthand, URL, and default repo', () => {
    expect(normalizeGitHubIssueRef('Acme/Platform#42')).toEqual({ repo: 'acme/platform', number: 42 });
    expect(normalizeGitHubIssueRef('https://github.com/Acme/Platform/issues/42')).toEqual({
      repo: 'acme/platform',
      number: 42
    });
    expect(normalizeGitHubIssueRef('#17', 'Acme/Platform')).toEqual({ repo: 'acme/platform', number: 17 });
    expect(normalizeGitHubIssueRef('#17')).toBeUndefined();
    expect(normalizeGitHubIssueRef('acme/platform#0')).toBeUndefined();
    expect(normalizeGitHubRepo('Acme/Platform')).toBe('acme/platform');
  });

  it('summarizes multi-repo pull request rollups and dwell times', () => {
    expect(summarizePullRequests([])).toBe('No PRs');
    expect(
      summarizePullRequests([
        {
          repo: 'acme/a',
          number: 1,
          title: 'PR 1',
          url: 'https://github.com/acme/a/pull/1',
          author: 'ada',
          state: 'merged',
          checkState: 'passing',
          reviewState: 'approved',
          requestedReviewers: [],
          updatedAt: '2026-08-10T00:00:00Z'
        },
        {
          repo: 'acme/b',
          number: 2,
          title: 'PR 2',
          url: 'https://github.com/acme/b/pull/2',
          author: 'ada',
          state: 'open',
          checkState: 'failing',
          reviewState: 'review-required',
          requestedReviewers: ['grace'],
          updatedAt: '2026-08-10T00:00:00Z'
        }
      ])
    ).toBe('1/2 PRs merged · 1 awaiting review · 1 failing CI');

    expect(formatDwellDuration(0.5)).toBe('30m');
    expect(formatDwellDuration(18)).toBe('18h');
    expect(formatDwellDuration(52)).toBe('2d 4h');
  });
});

describe('Active native Enzyme tasks derivation (FR-4.5)', () => {
  it('includes unlinked incomplete leaves that are in progress OR scheduled on or before today', () => {
    const project = baseProject();
    // Link item 4444 to GitHub so it should be excluded from native tasks.
    project.items[0].githubIssues = [{ repo: 'acme/platform', number: 10 }];
    // Make future doc review in-progress (percentComplete > 0) -> included even though startDate is in future.
    project.items[2].percentComplete = 25;

    const schedule = calculateSchedule(project);
    const active = deriveActiveNativeTasks(project, schedule, '2026-08-05');
    const ids = active.map((entry) => entry.itemId);

    // 4444 is GitHub-linked -> excluded
    expect(ids).not.toContain('44444444-4444-4444-8444-444444444444');
    // 5555 has 0% but starts 2026-08-03 <= 2026-08-05 -> included
    expect(ids).toContain('55555555-5555-4555-8555-555555555555');
    // 6666 starts 2026-08-20 > today, but percentComplete=25 > 0 -> included
    expect(ids).toContain('66666666-6666-4666-8666-666666666666');
    // 7777 is 100% done -> excluded
    expect(ids).not.toContain('77777777-7777-4777-8777-777777777777');
  });
});

describe('WBS GitHub domain operations, schema validation, and command contracts', () => {
  it('supports config, roster handles, and 1-to-many issue links cleanly under schema v2', () => {
    let project = baseProject();
    const withConfig = setProjectGitHubConfig(project, {
      org: 'acme',
      projectId: 'PVT_acme_1',
      projectNumber: 1,
      projectTitle: 'Q3 Roadmap',
      trackingRepo: 'acme/platform',
      fixVersionFieldId: 'PVTSSF_fv',
      fixVersionFieldName: 'Fix Version',
      fixVersionFieldType: 'single-select',
      activeFixVersion: 'v2.4',
      defaultDwellThresholdHours: 48
    });
    expect(withConfig.ok).toBe(true);
    if (!withConfig.ok) return;
    project = withConfig.value;

    const handleOk = setPersonGitHubHandle(project, '22222222-2222-4222-8222-222222222222', '@Ada');
    expect(handleOk.ok).toBe(true);
    if (!handleOk.ok) return;
    project = handleOk.value;
    expect(project.people?.[0].githubHandle).toBe('ada');

    // Duplicate handle rejected
    const dupHandle = setPersonGitHubHandle(project, '33333333-3333-4333-8333-333333333333', 'ADA');
    expect(dupHandle.ok).toBe(false);

    // 1-to-many issue links & duplicate rejection
    const link1 = addGitHubIssueLink(project, '44444444-4444-4444-8444-444444444444', {
      repo: 'acme/platform',
      number: 10
    });
    expect(link1.ok).toBe(true);
    if (!link1.ok) return;
    const link2 = addGitHubIssueLink(link1.value, '44444444-4444-4444-8444-444444444444', {
      repo: 'acme/platform',
      number: 11
    });
    expect(link2.ok).toBe(true);
    if (!link2.ok) return;
    const dupLink = addGitHubIssueLink(link2.value, '44444444-4444-4444-8444-444444444444', {
      repo: 'ACME/platform',
      number: 10
    });
    expect(dupLink.ok).toBe(false);

    expect(validateProject(link2.value).ok).toBe(true);

    const unlinked = removeGitHubIssueLink(link2.value, '44444444-4444-4444-8444-444444444444', {
      repo: 'acme/platform',
      number: 10
    });
    expect(unlinked.ok).toBe(true);
    if (!unlinked.ok) return;
    expect(unlinked.value.items[0].githubIssues).toEqual([{ repo: 'acme/platform', number: 11 }]);

    const cleared = clearProjectGitHubConfig(unlinked.value);
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) return;
    expect(cleared.value.github).toBeUndefined();
    expect(validateProject(cleared.value).ok).toBe(true);
  });

  it('parses and applies GitHub WbsCommands via project-service', () => {
    const project = baseProject();
    const parsedConfig = parseCommandRequest({
      expectedRevision: 'sha256:test',
      command: {
        type: 'set-github-config',
        org: 'acme',
        projectId: 'PVT_acme_1',
        projectNumber: 1,
        trackingRepo: 'acme/platform',
        fixVersionFieldId: 'PVTSSF_fv',
        fixVersionFieldType: 'single-select',
        activeFixVersion: 'v2.4'
      }
    });
    expect(parsedConfig.ok).toBe(true);
    if (!parsedConfig.ok) return;
    const afterConfig = applyCommand(project, parsedConfig.value.command);
    expect(afterConfig.ok).toBe(true);
    if (!afterConfig.ok) return;

    // Using shorthand #10 resolves against configured trackingRepo
    const parsedLink = parseCommandRequest({
      expectedRevision: 'sha256:test',
      command: {
        type: 'add-github-issue-link',
        targetId: '44444444-4444-4444-8444-444444444444',
        issue: '#10'
      }
    });
    expect(parsedLink.ok).toBe(true);
    if (!parsedLink.ok) return;
    const afterLink = applyCommand(afterConfig.value, parsedLink.value.command);
    expect(afterLink.ok).toBe(true);
    if (!afterLink.ok) return;
    expect(afterLink.value.items[0].githubIssues).toEqual([{ repo: 'acme/platform', number: 10 }]);
  });
});
