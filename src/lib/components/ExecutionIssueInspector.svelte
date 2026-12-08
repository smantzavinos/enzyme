<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- GitHub URLs are validated external links, not app routes. */
  import {
    AlertTriangle,
    CheckCircle2,
    Clock,
    ExternalLink,
    GitMerge,
    GitPullRequest,
    GitPullRequestClosed,
    History,
    Loader2,
    MessageSquare,
    RefreshCw,
    Users,
    X,
    XCircle,
    Zap
  } from '@lucide/svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Chip from '$lib/components/ui/Chip.svelte';
  import {
    formatDwellDuration,
    type GitHubIssueDetailsResponse,
    type GitHubIssueOverlay,
    type GitHubLinkedPullRequest,
    type GitHubStageTransition
  } from '$lib/github';
  import type { PlanApplication } from '$lib/plan-view';
  import {
    buildIssuePrReadiness,
    formatPrRelativeAge,
    type PrReadinessModel,
    type PrReadinessTone,
    type PrReviewerChip,
    type PrReviewerStatus
  } from '$lib/pr-readiness';
  import { cn } from '$lib/utils';
  import type { Person } from '$lib/wbs';

  export type IssueInspectorTab = 'prs' | 'history';

  let {
    issue,
    initialTab = 'history',
    peopleByHandle,
    application,
    onIssueRefreshed,
    onClose
  }: {
    issue: GitHubIssueOverlay;
    initialTab?: IssueInspectorTab;
    peopleByHandle: ReadonlyMap<string, Person>;
    application: PlanApplication;
    onIssueRefreshed?: (updated: GitHubIssueOverlay) => void;
    onClose: () => void;
  } = $props();

  let activeTab = $derived<IssueInspectorTab>(initialTab);
  let status = $state<'loading' | 'ready' | 'error'>('loading');
  let refreshing = $state(false);
  let errorMessage = $state('');
  let detailedIssue = $state<GitHubIssueOverlay | undefined>();
  let transitions = $state<GitHubStageTransition[]>([]);
  let pullRequests = $state<GitHubLinkedPullRequest[] | undefined>();
  let requestSeq = 0;

  async function loadDetails(repo: string, number: number, forceRefresh = false) {
    const seq = ++requestSeq;
    if (forceRefresh) {
      refreshing = true;
    } else {
      status = 'loading';
    }
    errorMessage = '';
    try {
      const response: GitHubIssueDetailsResponse = await application.loadGitHubIssueDetails(
        repo,
        number,
        forceRefresh ? { forceRefresh: true } : undefined
      );
      if (seq !== requestSeq) return;
      if (!response.ok) {
        status = 'error';
        errorMessage = response.error.message;
        return;
      }
      detailedIssue = response.issue;
      transitions = response.transitions;
      pullRequests = response.pullRequests;
      status = 'ready';
      if (forceRefresh) {
        onIssueRefreshed?.(response.issue);
      }
    } catch (err) {
      if (seq !== requestSeq) return;
      status = 'error';
      errorMessage = err instanceof Error ? err.message : 'Could not load issue details.';
    } finally {
      if (seq === requestSeq) {
        refreshing = false;
      }
    }
  }

  $effect(() => {
    detailedIssue = undefined;
    pullRequests = undefined;
    transitions = [];
    void loadDetails(issue.ref.repo, issue.ref.number, false);
  });

  function formatTimestamp(iso: string): string {
    const parsed = new Date(iso);
    return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleString();
  }

  function reviewerStatusText(reviewer: PrReviewerChip): string {
    const age = reviewer.submittedAt ? formatPrRelativeAge(reviewer.submittedAt) : '';
    const ageSuffix = age ? ` ${age}` : '';
    if (reviewer.status === 'approved') return `Approved${ageSuffix}`;
    if (reviewer.status === 'changes-requested') return `Changes requested${ageSuffix}`;
    if (reviewer.status === 're-review-requested') return 'Re-review requested';
    if (reviewer.status === 'pending') return 'Review requested';
    return `Commented${ageSuffix}`;
  }

  const verdictToneClasses: Record<PrReadinessTone, string> = {
    danger: 'bg-destructive-soft text-destructive',
    warning: 'bg-warning-soft text-warning',
    info: 'bg-info-soft text-info',
    success: 'bg-success-soft text-success',
    neutral: 'bg-surface-muted text-muted-foreground'
  };

  const dotToneClasses: Record<PrReadinessTone, string> = {
    danger: 'bg-destructive',
    warning: 'bg-warning',
    info: 'bg-info',
    success: 'bg-success',
    neutral: 'bg-muted-foreground'
  };

  const reviewerRingClasses: Record<PrReviewerStatus, string> = {
    approved: 'border-success/40 bg-success-soft text-success',
    'changes-requested': 'border-destructive/40 bg-destructive-soft text-destructive',
    're-review-requested': 'border-warning/50 bg-warning-soft text-warning',
    pending: 'border-warning/35 bg-warning-soft/60 text-warning',
    commented: 'border-border-strong bg-surface-muted text-muted-foreground'
  };

  const reviewerBadgeClasses: Record<PrReviewerStatus, string> = {
    approved: 'bg-success text-surface',
    'changes-requested': 'bg-destructive text-surface',
    're-review-requested': 'bg-warning text-surface',
    pending: 'bg-warning text-surface',
    commented: 'bg-muted-foreground text-surface'
  };

  const reviewerStatusGlyph: Record<PrReviewerStatus, string> = {
    approved: '✓',
    'changes-requested': '✕',
    're-review-requested': '↻',
    pending: '◷',
    commented: '·'
  };

  function ciToneClass(pr: PrReadinessModel['pr']): string {
    if (pr.checkState === 'failing' || (pr.checkSummary?.failing ?? 0) > 0) {
      return 'bg-destructive-soft text-destructive';
    }
    if (pr.checkState === 'passing' || (pr.checkSummary && pr.checkSummary.pending === 0)) {
      return 'bg-success-soft text-success';
    }
    if (pr.checkState === 'pending' || (pr.checkSummary?.pending ?? 0) > 0) {
      return 'bg-info-soft text-info';
    }
    return 'bg-surface-muted text-muted-foreground';
  }

  const activeIssue = $derived(detailedIssue ?? issue);
  const activePullRequests = $derived(pullRequests ?? issue.pullRequests);
  const prSummary = $derived(buildIssuePrReadiness(activePullRequests, peopleByHandle));
</script>

<div
  class="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]"
  role="dialog"
  aria-modal="true"
  aria-label={`Issue sidebar for ${issue.key}`}
  tabindex="-1"
  onkeydown={(event) => {
    if (event.key === 'Escape') onClose();
  }}
>
  <div class="flex h-full w-full max-w-xl flex-col border-l border-border bg-surface shadow-xl">
    <!-- Header -->
    <div class="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <a
            href={activeIssue.url}
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1 font-mono text-xs font-semibold text-primary hover:underline"
          >
            {activeIssue.key}
            <ExternalLink class="size-3" aria-hidden="true" />
          </a>
          {#if activeIssue.status}
            <Chip tone={activeIssue.stalled ? 'warning' : 'info'}>{activeIssue.status}</Chip>
          {/if}
          {#if activeIssue.dwellHours !== undefined}
            <span
              class="inline-flex items-center gap-1 text-xs text-muted-foreground"
              title={activeIssue.dwellApproximate
                ? 'Approximate dwell time (no stage transition event found; using project addition or issue creation time)'
                : `In current stage since ${activeIssue.dwellEnteredAt ?? ''}`}
            >
              <Clock class="size-3" aria-hidden="true" />
              {activeIssue.dwellApproximate ? '≈ ' : ''}{formatDwellDuration(activeIssue.dwellHours)}
            </span>
          {/if}
        </div>
        <h2 class="mt-1 text-sm font-semibold text-foreground">{activeIssue.title}</h2>
      </div>
      <div class="flex items-center gap-1">
        <Button
          size="icon"
          variant="ghost"
          aria-label="Refresh issue details"
          title="Refresh live GitHub status"
          onclick={() => void loadDetails(issue.ref.repo, issue.ref.number, true)}
          disabled={status === 'loading' || refreshing}
        >
          <RefreshCw class={cn('size-4', refreshing && 'animate-spin')} aria-hidden="true" />
        </Button>
        <Button size="icon" variant="ghost" aria-label="Close issue sidebar" onclick={onClose}>
          <X class="size-4" aria-hidden="true" />
        </Button>
      </div>
    </div>

    <!-- Separated Tabs: Pull Requests | Stage History -->
    <div
      role="tablist"
      aria-label={`Sections for ${issue.key}`}
      class="flex items-center gap-1 border-b border-border bg-surface-muted/35 px-5 pt-2"
    >
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === 'prs'}
        onclick={() => (activeTab = 'prs')}
        class={cn(
          'inline-flex cursor-pointer items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors',
          activeTab === 'prs'
            ? 'border-primary text-foreground'
            : 'border-transparent text-muted-foreground hover:text-foreground'
        )}
      >
        <GitPullRequest class="size-3.5" aria-hidden="true" />
        <span>Pull Requests</span>
        <span class="rounded-full bg-surface-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
          {prSummary.total}
        </span>
      </button>

      <button
        type="button"
        role="tab"
        aria-selected={activeTab === 'history'}
        onclick={() => (activeTab = 'history')}
        class={cn(
          'inline-flex cursor-pointer items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors',
          activeTab === 'history'
            ? 'border-primary text-foreground'
            : 'border-transparent text-muted-foreground hover:text-foreground'
        )}
      >
        <History class="size-3.5" aria-hidden="true" />
        <span>Stage History</span>
        {#if status === 'ready'}
          <span class="rounded-full bg-surface-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
            {transitions.length}
          </span>
        {/if}
      </button>
    </div>

    <!-- Tab Body -->
    <div class="flex-1 overflow-y-auto px-5 py-4">
      {#if activeTab === 'prs'}
        <section aria-label="Pull Requests" class="space-y-4">
          {#if status === 'error' && activePullRequests.length === 0}
            <div
              role="alert"
              class="rounded-lg border border-destructive/40 bg-destructive-soft p-3 text-xs text-destructive"
            >
              <p class="font-medium">Could not refresh pull requests</p>
              <p class="mt-1">{errorMessage}</p>
              <Button
                size="sm"
                variant="secondary"
                class="mt-2"
                onclick={() => void loadDetails(issue.ref.repo, issue.ref.number, true)}
              >
                Retry
              </Button>
            </div>
          {:else if prSummary.total === 0}
            <p class="text-xs text-muted-foreground">No linked pull requests found for this issue.</p>
          {:else}
            <div class="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>{prSummary.headerSummary}</span>
              {#if refreshing}
                <span class="inline-flex items-center gap-1 text-info">
                  <Loader2 class="size-3 animate-spin" aria-hidden="true" />
                  Refreshing…
                </span>
              {/if}
            </div>

            {#if prSummary.open.length > 0}
              <ul class="space-y-3">
                {#each prSummary.open as item (`${item.pr.repo}#${item.pr.number}`)}
                  <li class="space-y-2.5 rounded-xl border border-border bg-surface-muted/30 p-3.5 text-xs">
                    <!-- Identity row -->
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <div class="flex min-w-0 items-center gap-1.5">
                        <span
                          class={cn('size-2 shrink-0 rounded-full', dotToneClasses[item.verdictTone])}
                          aria-hidden="true"
                        ></span>
                        <a
                          href={item.pr.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          class="inline-flex items-center gap-1 font-mono text-xs font-semibold text-primary hover:underline"
                        >
                          {item.pr.repo}#{item.pr.number}
                          <ExternalLink class="size-3 shrink-0" aria-hidden="true" />
                        </a>
                        {#if item.pr.baseRefName}
                          <span class="font-mono text-[11px] text-muted-foreground">→ {item.pr.baseRefName}</span>
                        {/if}
                      </div>
                      <div class="flex items-center gap-2 text-[11px] text-muted-foreground">
                        {#if item.diffLabel}
                          <span class="font-mono">{item.diffLabel}</span>
                        {/if}
                        {#if item.relativeTimeLabel}
                          <span>{item.relativeTimeLabel}</span>
                        {/if}
                      </div>
                    </div>

                    <!-- Title & author -->
                    <div>
                      <p class="text-[13px] leading-snug font-medium text-foreground">{item.pr.title}</p>
                      <p class="mt-0.5 font-mono text-[11px] text-muted-foreground">by @{item.pr.author}</p>
                    </div>

                    <!-- Readiness pills -->
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span
                        class={cn(
                          'inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold',
                          verdictToneClasses[item.verdictTone]
                        )}
                      >
                        {item.verdictLabel}
                      </span>

                      {#if item.ciLabel}
                        <span
                          class={cn(
                            'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium',
                            ciToneClass(item.pr)
                          )}
                        >
                          {#if item.pr.checkState === 'failing' || (item.pr.checkSummary?.failing ?? 0) > 0}
                            <XCircle class="size-3 shrink-0" aria-hidden="true" />
                          {:else if item.pr.checkState === 'passing' || (item.pr.checkSummary && item.pr.checkSummary.pending === 0)}
                            <CheckCircle2 class="size-3 shrink-0" aria-hidden="true" />
                          {:else}
                            <Loader2 class="size-3 shrink-0 animate-spin" aria-hidden="true" />
                          {/if}
                          <span>{item.ciLabel}</span>
                        </span>
                      {/if}

                      {#if item.hasConflicts && item.verdict !== 'conflicts'}
                        <span
                          class="rounded-md bg-destructive-soft px-2 py-0.5 text-[11px] font-medium text-destructive"
                        >
                          Conflicts
                        </span>
                      {/if}

                      {#if item.unresolvedThreads > 0}
                        <span
                          class="inline-flex items-center gap-1 rounded-md bg-warning-soft px-2 py-0.5 text-[11px] font-medium text-warning"
                        >
                          <MessageSquare class="size-3 shrink-0" aria-hidden="true" />
                          <span>
                            {item.unresolvedThreads} unresolved {item.unresolvedThreads === 1 ? 'thread' : 'threads'}
                          </span>
                        </span>
                      {/if}

                      {#if item.isBehind && item.verdict !== 'behind'}
                        <span class="rounded-md bg-warning-soft px-2 py-0.5 text-[11px] font-medium text-warning">
                          Behind base
                        </span>
                      {/if}

                      {#if item.autoMergeEnabled}
                        <span
                          class="inline-flex items-center gap-1 rounded-md bg-info-soft px-2 py-0.5 text-[11px] font-medium text-info"
                        >
                          <Zap class="size-3 shrink-0" aria-hidden="true" />
                          <span>Auto-merge</span>
                        </span>
                      {/if}
                    </div>

                    <!-- All failing checks -->
                    {#if item.failingCheckNames.length > 0}
                      <div class="rounded-md bg-destructive-soft/80 px-2.5 py-1.5 text-[11px] text-destructive">
                        <span class="font-semibold">Failing checks:</span>
                        <span class="ml-1 font-mono">{item.failingCheckNames.join(', ')}</span>
                      </div>
                    {/if}

                    <!-- Detailed reviewers list -->
                    {#if item.reviewers.length > 0}
                      <div class="space-y-1.5 border-t border-border/60 pt-2">
                        <p class="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">Reviewers</p>
                        <ul class="flex flex-wrap gap-1.5">
                          {#each item.reviewers as reviewer (reviewer.id)}
                            <li
                              title={reviewer.tooltip}
                              class="inline-flex items-center gap-2 rounded-lg border border-border bg-surface px-2 py-1 text-[11px]"
                            >
                              <span
                                class={cn(
                                  'relative inline-flex h-5 items-center justify-center rounded-full border text-[9px] font-semibold',
                                  reviewer.kind === 'team' ? 'gap-0.5 px-1.5' : 'w-5',
                                  reviewerRingClasses[reviewer.status]
                                )}
                              >
                                {#if reviewer.kind === 'team'}
                                  <Users class="size-2.5 shrink-0" aria-hidden="true" />
                                {/if}
                                <span>{reviewer.initials}</span>
                                <span
                                  aria-hidden="true"
                                  class={cn(
                                    'absolute -right-1 -bottom-1 inline-flex size-3 items-center justify-center rounded-full text-[8px] leading-none font-bold ring-1 ring-surface',
                                    reviewerBadgeClasses[reviewer.status]
                                  )}
                                >
                                  {reviewerStatusGlyph[reviewer.status]}
                                </span>
                              </span>
                              <span class="font-medium text-foreground">{reviewer.displayName}</span>
                              <span class="text-[10px] text-muted-foreground">{reviewerStatusText(reviewer)}</span>
                            </li>
                          {/each}
                        </ul>
                      </div>
                    {/if}
                  </li>
                {/each}
              </ul>
            {/if}

            <!-- Completed (Merged / Closed) PRs as compact 1-line rows -->
            {#if prSummary.completed.length > 0}
              <div class="space-y-1.5">
                {#if prSummary.open.length > 0}
                  <p class="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Completed</p>
                {/if}
                <ul
                  class="divide-y divide-border/60 overflow-hidden rounded-lg border border-border bg-surface-muted/25"
                >
                  {#each prSummary.completed as item (`${item.pr.repo}#${item.pr.number}`)}
                    <li class="flex items-center gap-2 px-3 py-2 text-xs">
                      {#if item.pr.state === 'merged'}
                        <GitMerge class="size-3.5 shrink-0 text-success" aria-hidden="true" />
                      {:else}
                        <GitPullRequestClosed class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                      {/if}
                      <a
                        href={item.pr.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`${item.pr.repo}#${item.pr.number}`}
                        class="shrink-0 font-mono font-medium text-primary hover:underline"
                      >
                        {item.shortKey}
                      </a>
                      <span class="min-w-0 flex-1 truncate text-muted-foreground" title={item.pr.title}>
                        {item.pr.title}
                      </span>
                      <span class="shrink-0 text-[11px] text-muted-foreground">
                        {item.pr.state === 'merged' ? 'merged' : 'closed'}{item.relativeTimeLabel
                          ? ` ${item.relativeTimeLabel}`
                          : ''}
                      </span>
                    </li>
                  {/each}
                </ul>
              </div>
            {/if}
          {/if}
        </section>
      {:else}
        <section aria-label="Stage Transition History" class="space-y-4">
          {#if status === 'loading'}
            <div class="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 class="size-4 animate-spin" aria-hidden="true" />
              Loading stage transition history…
            </div>
          {:else if status === 'error'}
            <div
              role="alert"
              class="rounded-lg border border-destructive/40 bg-destructive-soft p-3 text-xs text-destructive"
            >
              <p class="font-medium">Could not load stage history</p>
              <p class="mt-1">{errorMessage}</p>
              <Button
                size="sm"
                variant="secondary"
                class="mt-2"
                onclick={() => void loadDetails(issue.ref.repo, issue.ref.number, true)}
              >
                Retry
              </Button>
            </div>
          {:else}
            {#if activeIssue.stalled}
              <div
                class="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning"
              >
                <AlertTriangle class="size-4 shrink-0" aria-hidden="true" />
                <span>
                  This issue has been in <strong>{activeIssue.status ?? 'its current stage'}</strong> for
                  <strong>
                    {activeIssue.dwellApproximate ? '≈ ' : ''}{formatDwellDuration(activeIssue.dwellHours ?? 0)}
                  </strong>.
                </span>
              </div>
            {/if}

            <div>
              <h3 class="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                <History class="size-3.5" aria-hidden="true" />
                Stage Transition History ({transitions.length})
              </h3>
              {#if transitions.length === 0}
                <p class="mt-2 text-xs text-muted-foreground">
                  No Project v2 stage transition events recorded yet.
                  {#if activeIssue.dwellApproximate && activeIssue.dwellEnteredAt}
                    Current dwell is approximated from {formatTimestamp(activeIssue.dwellEnteredAt)}.
                  {/if}
                </p>
              {:else}
                <ol class="mt-2 space-y-2 border-l border-border pl-4">
                  {#each transitions as transition, index (`${transition.changedAt}-${transition.toStatus}-${index}`)}
                    <li class="relative text-xs">
                      <span class="absolute top-1.5 -left-[21px] size-2 rounded-full bg-primary" aria-hidden="true"
                      ></span>
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <span class="font-medium text-foreground">
                          {#if transition.fromStatus}
                            {transition.fromStatus} → {transition.toStatus}
                          {:else}
                            → {transition.toStatus}
                          {/if}
                        </span>
                        {#if transition.durationHours !== undefined}
                          <span class="font-mono text-[11px] text-muted-foreground">
                            {formatDwellDuration(transition.durationHours)}
                          </span>
                        {/if}
                      </div>
                      <p class="text-[11px] text-muted-foreground">
                        {formatTimestamp(transition.changedAt)}
                        {#if transition.actor}
                          · by @{transition.actor}
                        {/if}
                      </p>
                    </li>
                  {/each}
                </ol>
              {/if}
            </div>
          {/if}
        </section>
      {/if}
    </div>
  </div>
</div>
