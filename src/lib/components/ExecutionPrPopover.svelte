<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- GitHub PR URLs are validated external links, not app routes. */
  import {
    CheckCircle2,
    ExternalLink,
    GitMerge,
    GitPullRequest,
    GitPullRequestClosed,
    Loader2,
    MessageSquare,
    Users,
    X,
    XCircle,
    Zap
  } from '@lucide/svelte';
  import type { GitHubLinkedPullRequest } from '$lib/github';
  import {
    buildIssuePrReadiness,
    type PrReadinessModel,
    type PrReadinessTone,
    type PrReviewerStatus
  } from '$lib/pr-readiness';
  import { cn } from '$lib/utils';
  import type { Person } from '$lib/wbs';

  let {
    issueKey,
    pullRequests,
    peopleByHandle
  }: {
    issueKey: string;
    pullRequests: readonly GitHubLinkedPullRequest[];
    peopleByHandle: ReadonlyMap<string, Person>;
  } = $props();

  const summary = $derived(buildIssuePrReadiness(pullRequests, peopleByHandle));

  let triggerEl = $state<HTMLButtonElement | undefined>();
  let popoverEl = $state<HTMLDivElement | undefined>();
  let hoverOpen = $state(false);
  let pinned = $state(false);
  let posTop = $state(0);
  let posLeft = $state(0);

  const isOpen = $derived(summary.total > 0 && (pinned || hoverOpen));

  let openTimer: ReturnType<typeof setTimeout> | undefined;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;

  function clearTimers() {
    if (openTimer !== undefined) {
      clearTimeout(openTimer);
      openTimer = undefined;
    }
    if (closeTimer !== undefined) {
      clearTimeout(closeTimer);
      closeTimer = undefined;
    }
  }

  function updatePosition() {
    if (!triggerEl || typeof window === 'undefined') return;
    const rect = triggerEl.getBoundingClientRect();
    const margin = 8;
    const gap = 6;
    const popWidth = popoverEl?.offsetWidth || 360;
    const popHeight = popoverEl?.offsetHeight || 260;
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;

    const clampedLeft = Math.max(margin, Math.min(rect.left, Math.max(margin, vw - popWidth - margin)));
    const spaceBelow = vh - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const placeAbove = spaceBelow < popHeight + gap && spaceAbove > spaceBelow;
    const rawTop = placeAbove ? rect.top - popHeight - gap : rect.bottom + gap;
    const clampedTop = Math.max(margin, Math.min(rawTop, Math.max(margin, vh - popHeight - margin)));

    posLeft = Math.round(clampedLeft);
    posTop = Math.round(clampedTop);
  }

  function handleTriggerMouseEnter() {
    clearTimers();
    if (isOpen) return;
    openTimer = setTimeout(() => {
      openTimer = undefined;
      hoverOpen = true;
    }, 130);
  }

  function handleTriggerMouseLeave() {
    clearTimers();
    if (pinned) return;
    closeTimer = setTimeout(() => {
      closeTimer = undefined;
      hoverOpen = false;
    }, 220);
  }

  function handlePopoverMouseEnter() {
    if (closeTimer !== undefined) {
      clearTimeout(closeTimer);
      closeTimer = undefined;
    }
  }

  function handlePopoverMouseLeave() {
    if (pinned) return;
    clearTimers();
    closeTimer = setTimeout(() => {
      closeTimer = undefined;
      hoverOpen = false;
    }, 180);
  }

  function handleTriggerClick(event: MouseEvent) {
    event.stopPropagation();
    clearTimers();
    if (pinned) {
      pinned = false;
      hoverOpen = false;
    } else {
      pinned = true;
      hoverOpen = true;
    }
  }

  function closePopover(restoreFocus = false) {
    clearTimers();
    pinned = false;
    hoverOpen = false;
    if (restoreFocus) {
      triggerEl?.focus();
    }
  }

  $effect(() => {
    if (!isOpen) return;
    updatePosition();
    const rafId = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => updatePosition()) : 0;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closePopover(true);
      }
    };
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerEl?.contains(target) || popoverEl?.contains(target)) return;
      closePopover(false);
    };
    const onViewportChange = () => {
      if (!triggerEl) return;
      const rect = triggerEl.getBoundingClientRect();
      if (!pinned && (rect.bottom < 0 || rect.top > (window.innerHeight || 768))) {
        closePopover(false);
        return;
      }
      updatePosition();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDown, true);
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange);

    return () => {
      if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDown, true);
      window.removeEventListener('scroll', onViewportChange, true);
      window.removeEventListener('resize', onViewportChange);
    };
  });

  $effect(() => {
    return () => clearTimers();
  });

  const chipToneClasses: Record<PrReadinessTone, string> = {
    danger: 'border-destructive/25 bg-destructive-soft text-destructive hover:border-destructive/50',
    warning: 'border-warning/30 bg-warning-soft text-warning hover:border-warning/60',
    info: 'border-info/25 bg-info-soft text-info hover:border-info/50',
    success: 'border-success/25 bg-success-soft text-success hover:border-success/50',
    neutral: 'border-border bg-surface-muted text-muted-foreground hover:border-border-strong hover:text-foreground'
  };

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
</script>

{#if summary.total === 0}
  <span
    class="inline-flex items-center gap-1 rounded-md bg-surface-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground"
  >
    <GitPullRequest class="size-3 shrink-0" aria-hidden="true" />
    <span>No PRs</span>
  </span>
{:else}
  <button
    bind:this={triggerEl}
    type="button"
    aria-label={`Pull requests for ${issueKey}: ${summary.chipLabel}`}
    aria-haspopup="dialog"
    aria-expanded={isOpen}
    onmouseenter={handleTriggerMouseEnter}
    onmouseleave={handleTriggerMouseLeave}
    onmousedown={(event) => event.stopPropagation()}
    onclick={handleTriggerClick}
    class={cn(
      'inline-flex cursor-pointer items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium transition-colors',
      chipToneClasses[summary.chipTone],
      pinned && 'ring-2 ring-ring/50'
    )}
  >
    <GitPullRequest class="size-3 shrink-0" aria-hidden="true" />
    <span>{summary.chipLabel}</span>
  </button>

  {#if isOpen}
    <div
      bind:this={popoverEl}
      role="dialog"
      tabindex="-1"
      aria-label={`Pull request readiness for ${issueKey}`}
      style={`top: ${posTop}px; left: ${posLeft}px;`}
      onmouseenter={handlePopoverMouseEnter}
      onmouseleave={handlePopoverMouseLeave}
      onmousedown={(event) => event.stopPropagation()}
      onkeydown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          closePopover(true);
        }
      }}
      class="fixed z-50 flex max-h-[min(28rem,calc(100vh-16px))] w-[22.5rem] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-xl border border-border-strong bg-surface text-left shadow-xl"
    >
      <!-- Header -->
      <div class="flex items-center justify-between gap-2 border-b border-border bg-surface-muted/50 px-3 py-2">
        <div class="flex min-w-0 items-center gap-1.5">
          <GitPullRequest class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span class="text-xs font-semibold text-foreground">Pull Requests ({summary.total})</span>
          <span class="truncate text-[11px] text-muted-foreground">· {summary.headerSummary}</span>
        </div>
        {#if pinned}
          <button
            type="button"
            onclick={() => closePopover(true)}
            aria-label={`Close pull requests for ${issueKey}`}
            class="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-surface-muted hover:text-foreground"
          >
            <X class="size-3.5" aria-hidden="true" />
          </button>
        {/if}
      </div>

      <!-- Body -->
      <div class="flex-1 overflow-y-auto">
        {#if summary.open.length > 0}
          <ul class="divide-y divide-border/70">
            {#each summary.open as item (`${item.pr.repo}#${item.pr.number}`)}
              <li class="space-y-1.5 px-3 py-2.5 text-xs">
                <!-- Row 1: repo#num, title, target branch, age -->
                <div class="flex items-start justify-between gap-2">
                  <div class="flex min-w-0 items-center gap-1.5">
                    <span
                      class={cn('size-2 shrink-0 rounded-full', dotToneClasses[item.verdictTone])}
                      aria-hidden="true"
                    ></span>
                    <a
                      href={item.pr.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={`${item.pr.repo}#${item.pr.number}`}
                      class="inline-flex shrink-0 items-center gap-0.5 font-mono text-[11px] font-semibold text-primary hover:underline"
                    >
                      {item.shortKey}
                      <ExternalLink class="size-2.5 shrink-0" aria-hidden="true" />
                    </a>
                    {#if item.pr.baseRefName}
                      <span class="truncate font-mono text-[10px] text-muted-foreground">
                        → {item.pr.baseRefName}
                      </span>
                    {/if}
                  </div>
                  {#if item.relativeTimeLabel}
                    <span class="shrink-0 text-[10px] text-muted-foreground">{item.relativeTimeLabel}</span>
                  {/if}
                </div>

                <p class="line-clamp-2 text-[12px] leading-snug font-medium text-foreground" title={item.pr.title}>
                  {item.pr.title}
                </p>

                <!-- Row 2: Verdict, CI, blockers, auto-merge, diff size -->
                <div class="flex flex-wrap items-center gap-1">
                  <span
                    class={cn(
                      'inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold',
                      verdictToneClasses[item.verdictTone]
                    )}
                  >
                    {item.verdictLabel}
                  </span>

                  {#if item.ciLabel}
                    <span
                      class={cn(
                        'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium',
                        ciToneClass(item.pr)
                      )}
                    >
                      {#if item.pr.checkState === 'failing' || (item.pr.checkSummary?.failing ?? 0) > 0}
                        <XCircle class="size-2.5 shrink-0" aria-hidden="true" />
                      {:else if item.pr.checkState === 'passing' || (item.pr.checkSummary && item.pr.checkSummary.pending === 0)}
                        <CheckCircle2 class="size-2.5 shrink-0" aria-hidden="true" />
                      {:else}
                        <Loader2 class="size-2.5 shrink-0 animate-spin" aria-hidden="true" />
                      {/if}
                      <span>{item.ciLabel}</span>
                    </span>
                  {/if}

                  {#if item.hasConflicts && item.verdict !== 'conflicts'}
                    <span class="rounded bg-destructive-soft px-1.5 py-0.5 text-[10px] font-medium text-destructive">
                      Conflicts
                    </span>
                  {/if}

                  {#if item.unresolvedThreads > 0}
                    <span
                      class="inline-flex items-center gap-0.5 rounded bg-warning-soft px-1.5 py-0.5 text-[10px] font-medium text-warning"
                      title={`${item.unresolvedThreads} unresolved review ${item.unresolvedThreads === 1 ? 'thread' : 'threads'}`}
                    >
                      <MessageSquare class="size-2.5 shrink-0" aria-hidden="true" />
                      <span>{item.unresolvedThreads}</span>
                    </span>
                  {/if}

                  {#if item.isBehind && item.verdict !== 'behind'}
                    <span class="rounded bg-warning-soft px-1.5 py-0.5 text-[10px] font-medium text-warning">
                      Behind
                    </span>
                  {/if}

                  {#if item.autoMergeEnabled}
                    <span
                      class="inline-flex items-center gap-0.5 rounded bg-info-soft px-1.5 py-0.5 text-[10px] font-medium text-info"
                      title="Auto-merge enabled"
                    >
                      <Zap class="size-2.5 shrink-0" aria-hidden="true" />
                      <span>Auto</span>
                    </span>
                  {/if}

                  {#if item.diffLabel}
                    <span class="ml-auto font-mono text-[10px] text-muted-foreground">{item.diffLabel}</span>
                  {/if}
                </div>

                <!-- Row 3: Author + Condensed reviewer initials & status badges -->
                <div class="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <span class="font-mono text-[10px] text-muted-foreground">by @{item.pr.author}</span>

                  {#if item.reviewers.length > 0}
                    <div class="flex flex-wrap items-center gap-1.5" aria-label="Reviewers">
                      {#each item.reviewers as reviewer (reviewer.id)}
                        <span
                          title={reviewer.tooltip}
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
                      {/each}
                    </div>
                  {/if}
                </div>

                <!-- Row 4: Failing check names -->
                {#if item.failingCheckNames.length > 0}
                  <p
                    class="truncate rounded bg-destructive-soft/80 px-2 py-1 font-mono text-[10px] text-destructive"
                    title={`Failing checks: ${item.failingCheckNames.join(', ')}`}
                  >
                    Failing: {item.failingCheckNames.slice(0, 3).join(', ')}{#if item.failingCheckNames.length > 3}
                      +{item.failingCheckNames.length - 3}
                    {/if}
                  </p>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}

        <!-- Completed (Merged / Closed) PRs: compact 1-line rows -->
        {#if summary.completed.length > 0}
          <ul
            class={cn(
              'divide-y divide-border/50 bg-surface-muted/25',
              summary.open.length > 0 && 'border-t border-border'
            )}
          >
            {#each summary.completed as item (`${item.pr.repo}#${item.pr.number}`)}
              <li class="flex items-center gap-1.5 px-3 py-1.5 text-[11px]">
                {#if item.pr.state === 'merged'}
                  <GitMerge class="size-3 shrink-0 text-success" aria-hidden="true" />
                {:else}
                  <GitPullRequestClosed class="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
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
                <span class="shrink-0 text-[10px] text-muted-foreground">
                  {item.pr.state === 'merged' ? 'merged' : 'closed'}{item.relativeTimeLabel
                    ? ` ${item.relativeTimeLabel}`
                    : ''}
                </span>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    </div>
  {/if}
{/if}
