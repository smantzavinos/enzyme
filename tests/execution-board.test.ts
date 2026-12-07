import { describe, expect, it } from 'vitest';
import {
  assigneeInitials,
  buildStageColumns,
  collectLinkedLabels,
  parseQueueLayoutPreference,
  pullRequestSummaryTone,
  stageDotColorClass
} from '../src/lib/execution-board';
import type { GitHubExecutionItem, GitHubLinkedPullRequest } from '../src/lib/github';

function makeItem(overrides: Partial<GitHubExecutionItem['issue']> = {}, labels: string[] = []): GitHubExecutionItem {
  const number = overrides.ref?.number ?? 1;
  return {
    issue: {
      ref: { repo: 'acme/platform', number },
      key: `acme/platform#${number}`,
      url: `https://github.com/acme/platform/issues/${number}`,
      title: `Issue ${number}`,
      state: 'open',
      assignees: [],
      pullRequests: [],
      ...overrides
    },
    linkedWbsItems: labels.length
      ? [
          {
            itemId: `wbs-${number}`,
            number: String(number),
            title: `Task ${number}`,
            labels,
            missedDeadline: false
          }
        ]
      : []
  };
}

function makePr(overrides: Partial<GitHubLinkedPullRequest> = {}): GitHubLinkedPullRequest {
  return {
    repo: 'acme/ui',
    number: 1,
    title: 'PR',
    url: 'https://github.com/acme/ui/pull/1',
    author: 'ada',
    state: 'open',
    checkState: 'passing',
    reviewState: 'none',
    requestedReviewers: [],
    updatedAt: '2026-08-10T10:00:00Z',
    ...overrides
  };
}

describe('execution-board helpers', () => {
  it('builds ordered stage columns with totals, stalled counts, unknown stages, and No Status', () => {
    const ready = makeItem({ ref: { repo: 'acme/platform', number: 1 }, status: 'Ready', statusOptionId: 'opt_ready' });
    const stalledReview = makeItem({
      ref: { repo: 'acme/platform', number: 2 },
      status: 'In Review',
      statusOptionId: 'opt_review',
      stalled: true
    });
    const unmapped = makeItem({ ref: { repo: 'acme/platform', number: 3 }, status: 'Blocked' });
    const noStatus = makeItem({ ref: { repo: 'acme/platform', number: 4 } });

    const columns = buildStageColumns({
      statusOptions: [
        { id: 'opt_ready', name: 'Ready', color: 'GRAY' },
        { id: 'opt_progress', name: 'In Progress', color: 'BLUE' },
        { id: 'opt_review', name: 'In Review', color: 'YELLOW' },
        { id: 'opt_done', name: 'Done', color: 'GREEN' }
      ],
      activeStatusNames: ['In Progress', 'In Review'],
      doneStatusNames: ['Done'],
      allItems: [ready, stalledReview, unmapped, noStatus],
      filteredItems: [stalledReview, noStatus],
      stageFilter: 'all'
    });

    expect(columns.map((c) => c.name)).toEqual(['Ready', 'In Progress', 'In Review', 'Done', 'Blocked', 'No Status']);
    expect(columns[0]).toMatchObject({
      optionId: 'opt_ready',
      role: 'backlog',
      totalCount: 1,
      items: [],
      stalledCount: 0
    });
    expect(columns[1]).toMatchObject({
      optionId: 'opt_progress',
      role: 'active',
      totalCount: 0,
      items: []
    });
    expect(columns[2]).toMatchObject({
      optionId: 'opt_review',
      role: 'active',
      totalCount: 1,
      stalledCount: 1
    });
    expect(columns[2]?.items).toHaveLength(1);
    expect(columns[3]).toMatchObject({ optionId: 'opt_done', role: 'done', totalCount: 0 });
    expect(columns[4]).toMatchObject({ totalCount: 1, items: [] });
    expect(columns[4]?.optionId).toBeUndefined();
    expect(columns[5]).toMatchObject({ id: '__none__', totalCount: 1 });
    expect(columns[5]?.optionId).toBeUndefined();
    expect(columns[5]?.items).toHaveLength(1);
  });

  it('narrows columns when stageFilter targets a specific stage or __none__', () => {
    const item = makeItem({ ref: { repo: 'acme/platform', number: 1 }, status: 'In Review', statusOptionId: 'opt_r' });
    const byStage = buildStageColumns({
      statusOptions: [
        { id: 'opt_t', name: 'Ready' },
        { id: 'opt_r', name: 'In Review' }
      ],
      activeStatusNames: ['In Review'],
      doneStatusNames: [],
      allItems: [item],
      filteredItems: [item],
      stageFilter: 'In Review'
    });
    expect(byStage.map((c) => c.name)).toEqual(['In Review']);

    const noneOnly = buildStageColumns({
      statusOptions: [{ id: 'opt_t', name: 'Ready' }],
      activeStatusNames: [],
      doneStatusNames: [],
      allItems: [item],
      filteredItems: [],
      stageFilter: '__none__'
    });
    expect(noneOnly.map((c) => c.id)).toEqual(['__none__']);
    expect(noneOnly[0]?.items).toEqual([]);
  });

  it('maps GitHub colors and fallback stage roles to semantic tokens', () => {
    expect(stageDotColorClass({ color: 'GREEN', role: 'other' })).toBe('bg-success');
    expect(stageDotColorClass({ color: 'BLUE', role: 'other' })).toBe('bg-info');
    expect(stageDotColorClass({ color: 'ORANGE', role: 'other' })).toBe('bg-warning');
    expect(stageDotColorClass({ color: 'RED', role: 'other' })).toBe('bg-destructive');
    expect(stageDotColorClass({ color: 'PURPLE', role: 'other' })).toBe('bg-primary');
    expect(stageDotColorClass({ role: 'done' })).toBe('bg-success');
    expect(stageDotColorClass({ role: 'active' })).toBe('bg-info');
    expect(stageDotColorClass({ role: 'backlog' })).toBe('bg-muted-foreground');
  });

  it('derives PR badge tone, assignee initials, linked labels, and layout preference', () => {
    expect(pullRequestSummaryTone([])).toBe('neutral');
    expect(pullRequestSummaryTone([makePr({ checkState: 'failing' })])).toBe('danger');
    expect(pullRequestSummaryTone([makePr({ reviewState: 'changes-requested' })])).toBe('danger');
    expect(pullRequestSummaryTone([makePr({ state: 'merged' })])).toBe('success');
    expect(pullRequestSummaryTone([makePr({ reviewState: 'review-required' })])).toBe('warning');
    expect(pullRequestSummaryTone([makePr({ state: 'open' })])).toBe('info');

    expect(assigneeInitials('ada', 'Ada Lovelace')).toBe('AL');
    expect(assigneeInitials('ada', 'Madonna')).toBe('MA');
    expect(assigneeInitials('@grace')).toBe('GR');

    expect(collectLinkedLabels(makeItem({}, ['backend', 'Auth', 'auth']))).toEqual(['Auth', 'backend']);

    expect(parseQueueLayoutPreference(null)).toBe('board');
    expect(parseQueueLayoutPreference('list')).toBe('list');
    expect(parseQueueLayoutPreference('unexpected')).toBe('board');
  });
});
