import { describe, expect, it } from 'vitest';
import type { GitHubLinkedPullRequest } from '../src/lib/github';
import { buildIssuePrReadiness, buildPrReadinessModel, buildPrReviewers } from '../src/lib/pr-readiness';
import type { Person } from '../src/lib/wbs';

const NOW_MS = Date.parse('2026-08-10T12:00:00.000Z');
const ROSTER = new Map<string, Person>([
  ['ada', { id: 'p-1', name: 'Ada Lovelace', githubHandle: 'ada' }],
  ['grace', { id: 'p-2', name: 'Grace Hopper', githubHandle: 'grace' }],
  ['linus', { id: 'p-3', name: 'Linus Torvalds', githubHandle: 'linus' }]
]);

function makePr(overrides: Partial<GitHubLinkedPullRequest> = {}): GitHubLinkedPullRequest {
  return {
    repo: 'acme/auth-svc',
    number: 41,
    title: 'Add OIDC middleware',
    url: 'https://github.com/acme/auth-svc/pull/41',
    author: 'ada',
    state: 'open',
    checkState: 'passing',
    reviewState: 'approved',
    requestedReviewers: [],
    updatedAt: '2026-08-10T09:00:00.000Z',
    ...overrides
  };
}

describe('pr-readiness', () => {
  it('merges reviews, pending requests, re-review-after-changes, and teams into ordered reviewer chips', () => {
    const pr = makePr({
      requestedReviewers: ['grace', 'linus'],
      requestedTeams: ['security-team'],
      reviews: [
        { author: 'grace', state: 'changes-requested', submittedAt: '2026-08-10T08:00:00.000Z' },
        { author: 'octocat', state: 'approved', submittedAt: '2026-08-10T10:00:00.000Z' },
        { author: 'ada', state: 'commented', submittedAt: '2026-08-10T11:00:00.000Z' } // author excluded
      ]
    });

    const reviewers = buildPrReviewers(pr, ROSTER, NOW_MS);
    expect(reviewers.map((r) => [r.handle, r.initials, r.status])).toEqual([
      ['grace', 'GH', 're-review-requested'],
      ['linus', 'LT', 'pending'],
      ['security-team', 'ST', 'pending'],
      ['octocat', 'OC', 'approved']
    ]);
    expect(reviewers[0].tooltip).toContain('Re-review requested');
    expect(reviewers[0].tooltip).toContain('Grace Hopper (@grace)');
  });

  it('derives actionable verdict priority across conflicts, changes requested, CI failing, threads, review, and ready', () => {
    expect(buildPrReadinessModel(makePr({ mergeable: 'conflicting' }), ROSTER, NOW_MS).verdict).toBe('conflicts');
    expect(buildPrReadinessModel(makePr({ reviewState: 'changes-requested' }), ROSTER, NOW_MS).verdict).toBe(
      'changes-requested'
    );
    expect(
      buildPrReadinessModel(
        makePr({
          checkState: 'failing',
          checkSummary: { total: 8, passing: 7, failing: 1, pending: 0, failingNames: ['unit-tests'] }
        }),
        ROSTER,
        NOW_MS
      )
    ).toMatchObject({
      verdict: 'ci-failing',
      ciLabel: '1/8 failed',
      failingCheckNames: ['unit-tests']
    });
    expect(buildPrReadinessModel(makePr({ unresolvedThreadCount: 3 }), ROSTER, NOW_MS)).toMatchObject({
      verdict: 'unresolved-threads',
      verdictLabel: '3 unresolved'
    });
    expect(
      buildPrReadinessModel(makePr({ reviewState: 'review-required', requestedReviewers: ['grace'] }), ROSTER, NOW_MS)
        .verdict
    ).toBe('needs-review');
    expect(buildPrReadinessModel(makePr({ checkState: 'pending' }), ROSTER, NOW_MS).verdict).toBe('checks-pending');
    expect(buildPrReadinessModel(makePr({ mergeStateStatus: 'behind' }), ROSTER, NOW_MS).verdict).toBe('behind');
    expect(
      buildPrReadinessModel(makePr({ mergeStateStatus: 'clean', autoMergeEnabled: true }), ROSTER, NOW_MS)
    ).toMatchObject({
      verdict: 'ready-to-merge',
      autoMergeEnabled: true
    });
    expect(buildPrReadinessModel(makePr({ state: 'draft' }), ROSTER, NOW_MS).verdict).toBe('draft');
  });

  it('sorts open PRs by urgency, separates completed merged/closed PRs, and builds issue rollup chip + header', () => {
    const mergedPr = makePr({
      repo: 'acme/platform',
      number: 39,
      state: 'merged',
      mergedAt: '2026-08-08T12:00:00.000Z'
    });
    const readyPr = makePr({
      repo: 'acme/ui-web',
      number: 88,
      state: 'open',
      reviewState: 'approved',
      checkState: 'passing',
      mergeStateStatus: 'clean',
      additions: 64,
      deletions: 12
    });
    const failingPr = makePr({
      repo: 'acme/auth-svc',
      number: 41,
      state: 'open',
      checkState: 'failing',
      reviewState: 'review-required',
      requestedReviewers: ['grace']
    });

    const summary = buildIssuePrReadiness([mergedPr, readyPr, failingPr], ROSTER, NOW_MS);
    expect(summary.total).toBe(3);
    expect(summary.open.map((entry) => entry.shortKey)).toEqual(['auth-svc#41', 'ui-web#88']);
    expect(summary.completed.map((entry) => entry.shortKey)).toEqual(['platform#39']);
    expect(summary.chipLabel).toBe('3 PRs · CI failing');
    expect(summary.chipTone).toBe('danger');
    expect(summary.headerSummary).toBe('1 blocked · 1 ready · 1 merged');
    expect(summary.open[1].diffLabel).toBe('+64 −12');
    expect(summary.completed[0].relativeTimeLabel).toBe('2d ago');
  });

  it('summarizes all-merged and zero-PR issues cleanly', () => {
    expect(buildIssuePrReadiness([], ROSTER, NOW_MS)).toMatchObject({
      total: 0,
      chipLabel: 'No PRs',
      chipTone: 'neutral'
    });

    const allMerged = buildIssuePrReadiness(
      [makePr({ number: 1, state: 'merged' }), makePr({ number: 2, state: 'merged' })],
      ROSTER,
      NOW_MS
    );
    expect(allMerged.chipLabel).toBe('2/2 merged');
    expect(allMerged.chipTone).toBe('success');
  });
});
