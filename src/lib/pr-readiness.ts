import type { GitHubLinkedPullRequest } from './github';
import type { Person } from './wbs';

export type PrReadinessVerdict =
  | 'conflicts'
  | 'changes-requested'
  | 'ci-failing'
  | 'unresolved-threads'
  | 'needs-review'
  | 'checks-pending'
  | 'behind'
  | 'ready-to-merge'
  | 'open'
  | 'draft'
  | 'merged'
  | 'closed';

export type PrReadinessTone = 'danger' | 'warning' | 'info' | 'success' | 'neutral';

export type PrReviewerStatus = 'changes-requested' | 're-review-requested' | 'pending' | 'approved' | 'commented';

export interface PrReviewerChip {
  id: string;
  kind: 'user' | 'team';
  handle: string;
  displayName: string;
  initials: string;
  status: PrReviewerStatus;
  submittedAt?: string;
  tooltip: string;
}

export interface PrReadinessModel {
  pr: GitHubLinkedPullRequest;
  shortRepo: string;
  shortKey: string;
  verdict: PrReadinessVerdict;
  verdictLabel: string;
  verdictTone: PrReadinessTone;
  priority: number;
  isCompleted: boolean;
  reviewers: PrReviewerChip[];
  ciLabel?: string;
  failingCheckNames: string[];
  unresolvedThreads: number;
  hasConflicts: boolean;
  isBehind: boolean;
  autoMergeEnabled: boolean;
  diffLabel?: string;
  relativeTimeLabel: string;
}

export interface IssuePrReadinessSummary {
  total: number;
  open: PrReadinessModel[];
  completed: PrReadinessModel[];
  chipLabel: string;
  chipTone: PrReadinessTone;
  headerSummary: string;
}

const REVIEWER_STATUS_PRIORITY: Record<PrReviewerStatus, number> = {
  'changes-requested': 0,
  're-review-requested': 1,
  pending: 2,
  approved: 3,
  commented: 4
};

export function shortRepoName(repo: string): string {
  const slash = repo.indexOf('/');
  return slash >= 0 ? repo.slice(slash + 1) : repo;
}

export function formatPrRelativeAge(iso: string | undefined, nowMs: number = Date.now()): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffMs = Math.max(0, nowMs - ts);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  return `${months}mo ago`;
}

function computeInitials(handle: string, fullName?: string): string {
  const source = (fullName?.trim() || handle.trim()).replace(/^@/, '');
  const parts = source.split(/[\s._/-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase() || '?';
}

export function buildPrReviewers(
  pr: GitHubLinkedPullRequest,
  peopleByHandle: ReadonlyMap<string, Person>,
  nowMs: number = Date.now()
): PrReviewerChip[] {
  const requestedSet = new Set(pr.requestedReviewers.map((h) => h.toLowerCase()));
  const latestByHandle = new Map<string, { state: string; submittedAt?: string }>();
  for (const rev of pr.reviews ?? []) {
    const key = rev.author.toLowerCase();
    if (key === pr.author.toLowerCase()) continue;
    latestByHandle.set(key, { state: rev.state, submittedAt: rev.submittedAt });
  }

  const allHandles = new Set<string>([...requestedSet, ...latestByHandle.keys()]);
  const chips: PrReviewerChip[] = [];

  for (const handle of allHandles) {
    const person = peopleByHandle.get(handle);
    const displayName = person?.name ?? `@${handle}`;
    const labelWithHandle = person ? `${person.name} (@${handle})` : `@${handle}`;
    const initials = computeInitials(handle, person?.name);
    const latest = latestByHandle.get(handle);
    const isRequested = requestedSet.has(handle);
    const age = latest?.submittedAt ? formatPrRelativeAge(latest.submittedAt, nowMs) : '';
    const ageSuffix = age ? ` ${age}` : '';

    if (isRequested && latest?.state === 'changes-requested') {
      chips.push({
        id: `user:${handle}`,
        kind: 'user',
        handle,
        displayName,
        initials,
        status: 're-review-requested',
        ...(latest.submittedAt ? { submittedAt: latest.submittedAt } : {}),
        tooltip: `${labelWithHandle} — Re-review requested (previously requested changes${ageSuffix})`
      });
    } else if (isRequested) {
      chips.push({
        id: `user:${handle}`,
        kind: 'user',
        handle,
        displayName,
        initials,
        status: 'pending',
        tooltip: `${labelWithHandle} — Review requested`
      });
    } else if (latest?.state === 'changes-requested') {
      chips.push({
        id: `user:${handle}`,
        kind: 'user',
        handle,
        displayName,
        initials,
        status: 'changes-requested',
        ...(latest.submittedAt ? { submittedAt: latest.submittedAt } : {}),
        tooltip: `${labelWithHandle} — Requested changes${ageSuffix}`
      });
    } else if (latest?.state === 'approved') {
      chips.push({
        id: `user:${handle}`,
        kind: 'user',
        handle,
        displayName,
        initials,
        status: 'approved',
        ...(latest.submittedAt ? { submittedAt: latest.submittedAt } : {}),
        tooltip: `${labelWithHandle} — Approved${ageSuffix}`
      });
    } else if (latest?.state === 'commented') {
      chips.push({
        id: `user:${handle}`,
        kind: 'user',
        handle,
        displayName,
        initials,
        status: 'commented',
        ...(latest.submittedAt ? { submittedAt: latest.submittedAt } : {}),
        tooltip: `${labelWithHandle} — Commented${ageSuffix}`
      });
    }
  }

  for (const team of pr.requestedTeams ?? []) {
    const clean = team.trim();
    if (!clean) continue;
    chips.push({
      id: `team:${clean.toLowerCase()}`,
      kind: 'team',
      handle: clean,
      displayName: clean,
      initials: computeInitials(clean),
      status: 'pending',
      tooltip: `Team ${clean} — Review requested`
    });
  }

  chips.sort((a, b) => {
    const rankDiff = REVIEWER_STATUS_PRIORITY[a.status] - REVIEWER_STATUS_PRIORITY[b.status];
    if (rankDiff !== 0) return rankDiff;
    return a.displayName.localeCompare(b.displayName);
  });
  return chips;
}

function buildCiLabel(pr: GitHubLinkedPullRequest): string | undefined {
  const summary = pr.checkSummary;
  if (summary && summary.total > 0) {
    if (summary.failing > 0) return `${summary.failing}/${summary.total} failed`;
    if (summary.pending > 0) return `${summary.pending}/${summary.total} running`;
    return `${summary.passing}/${summary.total}`;
  }
  if (pr.checkState === 'passing') return 'Passing';
  if (pr.checkState === 'failing') return 'Failing';
  if (pr.checkState === 'pending') return 'Running';
  return undefined;
}

function evaluateVerdict(
  pr: GitHubLinkedPullRequest,
  reviewers: readonly PrReviewerChip[]
): { verdict: PrReadinessVerdict; label: string; tone: PrReadinessTone; priority: number } {
  if (pr.state === 'merged') return { verdict: 'merged', label: 'Merged', tone: 'success', priority: 90 };
  if (pr.state === 'closed') return { verdict: 'closed', label: 'Closed', tone: 'neutral', priority: 95 };
  if (pr.state === 'draft') return { verdict: 'draft', label: 'Draft', tone: 'neutral', priority: 60 };

  const hasConflicts = pr.mergeable === 'conflicting' || pr.mergeStateStatus === 'dirty';
  if (hasConflicts) return { verdict: 'conflicts', label: 'Conflicts', tone: 'danger', priority: 10 };

  const hasChangesRequested =
    pr.reviewState === 'changes-requested' || reviewers.some((r) => r.status === 'changes-requested');
  if (hasChangesRequested) {
    return { verdict: 'changes-requested', label: 'Changes requested', tone: 'danger', priority: 15 };
  }

  const hasCiFailure = pr.checkState === 'failing' || (pr.checkSummary?.failing ?? 0) > 0;
  if (hasCiFailure) return { verdict: 'ci-failing', label: 'CI failing', tone: 'danger', priority: 20 };

  const unresolved = pr.unresolvedThreadCount ?? 0;
  if (unresolved > 0) {
    return {
      verdict: 'unresolved-threads',
      label: `${unresolved} unresolved`,
      tone: 'warning',
      priority: 25
    };
  }

  const waitingReview =
    pr.reviewState === 'review-required' ||
    reviewers.some((r) => r.status === 'pending' || r.status === 're-review-requested');
  if (waitingReview) return { verdict: 'needs-review', label: 'Needs review', tone: 'warning', priority: 30 };

  const ciPending = pr.checkState === 'pending' || (pr.checkSummary?.pending ?? 0) > 0;
  if (ciPending) return { verdict: 'checks-pending', label: 'Checks running', tone: 'info', priority: 35 };

  if (pr.mergeStateStatus === 'behind') {
    return { verdict: 'behind', label: 'Out of date', tone: 'warning', priority: 40 };
  }

  const isClean =
    pr.mergeStateStatus === 'clean' ||
    pr.reviewState === 'approved' ||
    (pr.reviewState === 'none' && pr.checkState === 'passing');
  if (isClean) return { verdict: 'ready-to-merge', label: 'Ready to merge', tone: 'success', priority: 50 };

  return { verdict: 'open', label: 'Open', tone: 'info', priority: 55 };
}

export function buildPrReadinessModel(
  pr: GitHubLinkedPullRequest,
  peopleByHandle: ReadonlyMap<string, Person>,
  nowMs: number = Date.now()
): PrReadinessModel {
  const shortRepo = shortRepoName(pr.repo);
  const shortKey = `${shortRepo}#${pr.number}`;
  const reviewers = buildPrReviewers(pr, peopleByHandle, nowMs);
  const { verdict, label, tone, priority } = evaluateVerdict(pr, reviewers);
  const isCompleted = pr.state === 'merged' || pr.state === 'closed';
  const hasConflicts = !isCompleted && (pr.mergeable === 'conflicting' || pr.mergeStateStatus === 'dirty');
  const isBehind = !isCompleted && pr.mergeStateStatus === 'behind';
  const unresolvedThreads = !isCompleted ? (pr.unresolvedThreadCount ?? 0) : 0;
  const diffLabel =
    pr.additions !== undefined && pr.deletions !== undefined ? `+${pr.additions} −${pr.deletions}` : undefined;
  const timeRef = pr.state === 'merged' ? (pr.mergedAt ?? pr.updatedAt) : pr.updatedAt;

  return {
    pr,
    shortRepo,
    shortKey,
    verdict,
    verdictLabel: label,
    verdictTone: tone,
    priority,
    isCompleted,
    reviewers,
    ...(!isCompleted ? { ciLabel: buildCiLabel(pr) } : {}),
    failingCheckNames: !isCompleted ? (pr.checkSummary?.failingNames ?? []) : [],
    unresolvedThreads,
    hasConflicts,
    isBehind,
    autoMergeEnabled: !isCompleted && pr.autoMergeEnabled === true,
    ...(diffLabel ? { diffLabel } : {}),
    relativeTimeLabel: formatPrRelativeAge(timeRef, nowMs)
  };
}

function buildIssueChipSummary(
  total: number,
  open: readonly PrReadinessModel[],
  completed: readonly PrReadinessModel[]
): { chipLabel: string; chipTone: PrReadinessTone } {
  if (total === 0) return { chipLabel: 'No PRs', chipTone: 'neutral' };
  const mergedCount = completed.filter((entry) => entry.verdict === 'merged').length;
  const prWord = total === 1 ? '1 PR' : `${total} PRs`;

  if (open.length === 0) {
    if (mergedCount === total) {
      return { chipLabel: total === 1 ? '1 PR merged' : `${mergedCount}/${total} merged`, chipTone: 'success' };
    }
    if (mergedCount > 0) {
      return { chipLabel: `${mergedCount}/${total} merged`, chipTone: 'neutral' };
    }
    return { chipLabel: `${prWord} · closed`, chipTone: 'neutral' };
  }

  // Strongest actionable signal across open PRs (already sorted by priority ascending)
  const top = open[0];
  const shortSignal: Record<PrReadinessVerdict, string> = {
    conflicts: 'Conflicts',
    'changes-requested': 'Changes req.',
    'ci-failing': 'CI failing',
    'unresolved-threads': `${top.unresolvedThreads} unresolved`,
    'needs-review': 'Needs review',
    'checks-pending': 'CI running',
    behind: 'Behind',
    'ready-to-merge': 'Ready',
    open: `${open.length} open`,
    draft: 'Draft',
    merged: 'Merged',
    closed: 'Closed'
  };

  return {
    chipLabel: `${prWord} · ${shortSignal[top.verdict]}`,
    chipTone: top.verdictTone
  };
}

function buildHeaderSummary(open: readonly PrReadinessModel[], completed: readonly PrReadinessModel[]): string {
  const parts: string[] = [];
  const merged = completed.filter((m) => m.verdict === 'merged').length;
  const closed = completed.filter((m) => m.verdict === 'closed').length;
  const blocked = open.filter(
    (m) => m.verdict === 'conflicts' || m.verdict === 'changes-requested' || m.verdict === 'ci-failing'
  ).length;
  const needsAction = open.filter(
    (m) => m.verdict === 'unresolved-threads' || m.verdict === 'needs-review' || m.verdict === 'behind'
  ).length;
  const ready = open.filter((m) => m.verdict === 'ready-to-merge').length;
  const draft = open.filter((m) => m.verdict === 'draft').length;
  const running = open.filter((m) => m.verdict === 'checks-pending' || m.verdict === 'open').length;

  if (blocked > 0) parts.push(`${blocked} blocked`);
  if (needsAction > 0) parts.push(`${needsAction} waiting`);
  if (running > 0) parts.push(`${running} in flight`);
  if (ready > 0) parts.push(`${ready} ready`);
  if (draft > 0) parts.push(`${draft} draft`);
  if (merged > 0) parts.push(`${merged} merged`);
  if (closed > 0) parts.push(`${closed} closed`);
  return parts.join(' · ');
}

export function buildIssuePrReadiness(
  pullRequests: readonly GitHubLinkedPullRequest[],
  peopleByHandle: ReadonlyMap<string, Person> = new Map(),
  nowMs: number = Date.now()
): IssuePrReadinessSummary {
  const models = pullRequests.map((pr) => buildPrReadinessModel(pr, peopleByHandle, nowMs));
  const open = models
    .filter((entry) => !entry.isCompleted)
    .sort((a, b) => a.priority - b.priority || Date.parse(b.pr.updatedAt) - Date.parse(a.pr.updatedAt));
  const completed = models
    .filter((entry) => entry.isCompleted)
    .sort((a, b) => a.priority - b.priority || Date.parse(b.pr.updatedAt) - Date.parse(a.pr.updatedAt));
  const { chipLabel, chipTone } = buildIssueChipSummary(models.length, open, completed);

  return {
    total: models.length,
    open,
    completed,
    chipLabel,
    chipTone,
    headerSummary: buildHeaderSummary(open, completed)
  };
}
