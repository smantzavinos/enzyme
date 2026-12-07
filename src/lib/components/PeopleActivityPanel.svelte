<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- GitHub URLs are validated external links, not app routes. */
  import {
    Activity,
    AlertTriangle,
    Clock,
    ExternalLink,
    GitCommitHorizontal,
    GitPullRequest,
    Layers,
    Loader2,
    RefreshCw,
    Users
  } from '@lucide/svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Chip from '$lib/components/ui/Chip.svelte';
  import { inputClass, panelClass } from '$lib/components/ui/styles';
  import {
    buildPeopleRangeCacheKey,
    formatRelativeSyncTime,
    type ExecutionClientCache,
    type PeopleActivityKindFilter,
    type PeopleRangePreset
  } from '$lib/execution-client-cache';
  import type { GitHubActivityEvent, GitHubPeopleSummaryResponse, GitHubPersonSummary } from '$lib/github';
  import type { PlanApplication } from '$lib/plan-view';
  import { cn } from '$lib/utils';

  let {
    projectId,
    application,
    includeNativeTasks,
    cache,
    cacheVersion = 0,
    onToggleNativeTasks,
    onJumpToPlanItem,
    onFilterQueueByPerson
  }: {
    projectId: string;
    application: PlanApplication;
    includeNativeTasks: boolean;
    cache?: ExecutionClientCache;
    cacheVersion?: number;
    onToggleNativeTasks: (value: boolean) => void;
    onJumpToPlanItem: (itemId: string) => void;
    onFilterQueueByPerson: (handle: string) => void;
  } = $props();

  let rangePreset = $state<PeopleRangePreset>('24h');
  let customSince = $state('');
  let customUntil = $state('');
  let status = $state<'loading' | 'ready' | 'error'>('loading');
  let errorMessage = $state('');
  let summary = $state<Extract<GitHubPeopleSummaryResponse, { ok: true }> | undefined>();
  let selectedHandle = $state<string>('all');
  let kindFilter = $state<PeopleActivityKindFilter>('all');
  let expandedReviewPerson = $state<string | undefined>();
  let syncClockMs = $state(Date.now());
  let lastInitKey = '';
  let peopleRequestSeq = 0;

  function computeRange(preset: PeopleRangePreset): { since?: string; until?: string } {
    if (preset === 'custom') {
      return {
        ...(customSince ? { since: new Date(customSince).toISOString() } : {}),
        ...(customUntil ? { until: new Date(customUntil).toISOString() } : {})
      };
    }
    const now = new Date();
    const hoursMap: Record<Exclude<PeopleRangePreset, 'custom'>, number> = {
      '24h': 24,
      '3d': 72,
      '7d': 168,
      '14d': 336
    };
    const since = new Date(now.getTime() - hoursMap[preset] * 3_600_000);
    return { since: since.toISOString(), until: now.toISOString() };
  }

  async function loadSummary(preset: PeopleRangePreset = rangePreset, forceRefresh = false) {
    const rangeKey = buildPeopleRangeCacheKey(preset, customSince, customUntil);
    if (!forceRefresh && cache) {
      const cached = cache.getPeopleSummary(projectId, rangeKey);
      if (cached) {
        summary = cached.data;
        status = 'ready';
        errorMessage = '';
        if (cached.fresh) return;
      }
    }

    const seq = ++peopleRequestSeq;
    status = 'loading';
    errorMessage = '';
    try {
      const { since, until } = computeRange(preset);
      const response = await application.loadGitHubPeopleSummary(
        since,
        until,
        forceRefresh ? { forceRefresh: true } : undefined
      );
      if (seq !== peopleRequestSeq) return;
      if (!response.ok) {
        status = 'error';
        errorMessage = response.error.message;
        return;
      }
      if (forceRefresh) {
        cache?.invalidatePeopleSummaries(projectId);
      }
      cache?.setPeopleSummary(projectId, rangeKey, response);
      summary = response;
      status = 'ready';
      syncClockMs = Date.now();
    } catch (err) {
      if (seq !== peopleRequestSeq) return;
      status = 'error';
      errorMessage = err instanceof Error ? err.message : 'Could not load People & Activity summary.';
    }
  }

  $effect(() => {
    const initKey = `${projectId}:${cacheVersion}`;
    if (initKey === lastInitKey) return;
    lastInitKey = initKey;
    const savedUi = cache?.getPeopleUi(projectId);
    const nextPreset = savedUi?.rangePreset ?? '24h';
    if (savedUi) {
      rangePreset = savedUi.rangePreset;
      customSince = savedUi.customSince;
      customUntil = savedUi.customUntil;
      selectedHandle = savedUi.selectedHandle;
      kindFilter = savedUi.kindFilter;
    }
    void loadSummary(nextPreset);
  });

  $effect(() => {
    if (!lastInitKey || !cache) return;
    cache.setPeopleUi(projectId, {
      rangePreset,
      customSince,
      customUntil,
      selectedHandle,
      kindFilter
    });
  });

  $effect(() => {
    const timer = setInterval(() => {
      syncClockMs = Date.now();
    }, 30_000);
    return () => clearInterval(timer);
  });

  const syncLabel = $derived(formatRelativeSyncTime(summary?.fetchedAt, syncClockMs));

  function selectPreset(preset: PeopleRangePreset) {
    rangePreset = preset;
    if (preset !== 'custom') {
      void loadSummary(preset);
    } else if (!customSince || !customUntil) {
      const now = new Date();
      const yesterday = new Date(now.getTime() - 24 * 3_600_000);
      customUntil = now.toISOString().slice(0, 16);
      customSince = yesterday.toISOString().slice(0, 16);
    }
  }

  const visibleEvents = $derived.by<GitHubActivityEvent[]>(() => {
    if (!summary) return [];
    const base =
      selectedHandle === 'all'
        ? summary.teamActivity
        : (summary.people.find((p) => p.githubHandle === selectedHandle)?.activity ?? []);
    return kindFilter === 'all' ? base : base.filter((ev) => ev.kind === kindFilter);
  });

  function formatTimestamp(iso: string): string {
    const parsed = new Date(iso);
    return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleString();
  }

  function personSelected(person: GitHubPersonSummary): boolean {
    return person.githubHandle !== undefined && selectedHandle === person.githubHandle;
  }
</script>

<div class="space-y-5">
  <div class={cn(panelClass, 'flex flex-wrap items-center justify-between gap-3 p-3.5')}>
    <div class="flex flex-wrap items-center gap-2">
      <span class="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Clock class="size-3.5" aria-hidden="true" />
        Activity window:
      </span>
      {#each ['24h', '3d', '7d', '14d', 'custom'] as const as preset (preset)}
        <Button
          size="sm"
          variant={rangePreset === preset ? 'primary' : 'secondary'}
          onclick={() => selectPreset(preset)}
          disabled={status === 'loading'}
        >
          {preset === 'custom' ? 'Custom' : `Past ${preset}`}
        </Button>
      {/each}

      {#if rangePreset === 'custom'}
        <div class="flex flex-wrap items-center gap-2">
          <label class="flex items-center gap-1 text-xs text-muted-foreground">
            From
            <input type="datetime-local" bind:value={customSince} class={cn(inputClass, 'h-8 w-44 text-xs')} />
          </label>
          <label class="flex items-center gap-1 text-xs text-muted-foreground">
            To
            <input type="datetime-local" bind:value={customUntil} class={cn(inputClass, 'h-8 w-44 text-xs')} />
          </label>
          <Button size="sm" onclick={() => void loadSummary('custom')} disabled={status === 'loading'}>Apply</Button>
        </div>
      {/if}
    </div>

    <div class="flex flex-wrap items-center gap-3">
      <label class="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
        <input
          type="checkbox"
          checked={includeNativeTasks}
          onchange={(event) => onToggleNativeTasks(event.currentTarget.checked)}
          class="rounded border-border"
        />
        Include active native tasks
      </label>
      {#if syncLabel}
        <span class="text-[11px] text-muted-foreground" title={summary?.fetchedAt}>{syncLabel}</span>
      {/if}
      <Button
        size="sm"
        variant="secondary"
        onclick={() => void loadSummary(rangePreset, true)}
        disabled={status === 'loading'}
      >
        <RefreshCw class="size-3.5" aria-hidden="true" />
        Refresh
      </Button>
    </div>
  </div>

  {#if status === 'loading' && !summary}
    <div class="flex items-center gap-2 py-8 text-xs text-muted-foreground">
      <Loader2 class="size-4 animate-spin" aria-hidden="true" />
      Loading GitHub workload &amp; activity…
    </div>
  {:else if status === 'error'}
    <div role="alert" class="rounded-lg border border-destructive/40 bg-destructive-soft p-4 text-xs text-destructive">
      <p class="font-medium">Could not load People &amp; Activity</p>
      <p class="mt-1">{errorMessage}</p>
      <Button size="sm" variant="secondary" class="mt-2" onclick={() => void loadSummary(rangePreset, true)}
        >Retry</Button
      >
    </div>
  {:else if summary}
    <section aria-label="Team workload summary">
      <div class="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <h2 class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <Users class="size-3.5" aria-hidden="true" />
          People Workload ({summary.org})
        </h2>
        {#if selectedHandle !== 'all'}
          <Button size="sm" variant="ghost" onclick={() => (selectedHandle = 'all')}>Show all team activity</Button>
        {/if}
      </div>

      {#if summary.people.length === 0}
        <p class="rounded-lg border border-border bg-surface p-4 text-xs text-muted-foreground">
          No people are in this project roster yet. Add people and map their GitHub handles in GitHub Settings.
        </p>
      {:else}
        <div class="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {#each summary.people as person (person.personId ?? person.name)}
            <div
              class={cn(
                panelClass,
                'flex flex-col justify-between gap-3 p-3.5 transition-colors',
                personSelected(person) && 'border-primary ring-1 ring-primary/40'
              )}
            >
              <div>
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <p class="text-sm font-semibold text-foreground">{person.name}</p>
                    {#if person.githubHandle}
                      <p class="font-mono text-xs text-muted-foreground">@{person.githubHandle}</p>
                    {:else}
                      <p class="text-xs text-warning">No GitHub handle mapped</p>
                    {/if}
                  </div>
                  {#if person.stalledCount > 0}
                    <Chip tone="warning">
                      <AlertTriangle class="size-3" aria-hidden="true" />
                      {person.stalledCount} stalled
                    </Chip>
                  {/if}
                </div>

                <dl class="mt-3 grid grid-cols-3 gap-2 text-center">
                  <div class="rounded-md bg-surface-muted/60 px-2 py-1.5">
                    <dt class="text-[10px] uppercase tracking-wide text-muted-foreground">Active WIP</dt>
                    <dd class="mt-0.5 text-base font-semibold text-foreground">{person.activeIssues.length}</dd>
                  </div>
                  <div class="rounded-md bg-surface-muted/60 px-2 py-1.5">
                    <dt class="text-[10px] uppercase tracking-wide text-muted-foreground">Review Queue</dt>
                    <dd class="mt-0.5 text-base font-semibold text-foreground">{person.reviewQueue.length}</dd>
                  </div>
                  <div class="rounded-md bg-surface-muted/60 px-2 py-1.5">
                    <dt class="text-[10px] uppercase tracking-wide text-muted-foreground">
                      {includeNativeTasks ? 'Native Tasks' : 'Activity'}
                    </dt>
                    <dd class="mt-0.5 text-base font-semibold text-foreground">
                      {includeNativeTasks ? person.activeNativeTasks.length : person.activity.length}
                    </dd>
                  </div>
                </dl>

                {#if person.reviewQueue.length > 0}
                  <div class="mt-2.5">
                    <button
                      type="button"
                      class="text-xs font-medium text-primary hover:underline"
                      onclick={() =>
                        (expandedReviewPerson = expandedReviewPerson === person.name ? undefined : person.name)}
                    >
                      {expandedReviewPerson === person.name ? 'Hide' : 'Show'}
                      {person.reviewQueue.length} PR{person.reviewQueue.length === 1 ? '' : 's'} awaiting review
                    </button>
                    {#if expandedReviewPerson === person.name}
                      <ul class="mt-1.5 space-y-1">
                        {#each person.reviewQueue as pr (`${pr.repo}#${pr.number}`)}
                          <li class="truncate text-[11px]">
                            <a
                              href={pr.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              class="inline-flex items-center gap-1 text-primary hover:underline"
                            >
                              <span class="font-mono">{pr.repo}#{pr.number}</span>
                              <span class="truncate text-foreground">{pr.title}</span>
                              <ExternalLink class="size-2.5 shrink-0" aria-hidden="true" />
                            </a>
                          </li>
                        {/each}
                      </ul>
                    {/if}
                  </div>
                {/if}

                {#if includeNativeTasks && person.activeNativeTasks.length > 0}
                  <div class="mt-2.5 border-t border-border pt-2">
                    <p class="text-[11px] font-medium text-muted-foreground">Active Native Enzyme Tasks</p>
                    <ul class="mt-1 space-y-1">
                      {#each person.activeNativeTasks as task (task.itemId)}
                        <li class="flex items-center justify-between gap-2 text-[11px]">
                          <button
                            type="button"
                            class="truncate text-left text-primary hover:underline"
                            onclick={() => onJumpToPlanItem(task.itemId)}
                          >
                            {task.number}
                            {task.title}
                          </button>
                          <span class="shrink-0 font-mono text-muted-foreground">{task.percentComplete}%</span>
                        </li>
                      {/each}
                    </ul>
                  </div>
                {/if}
              </div>

              {#if person.githubHandle}
                <div class="flex flex-wrap items-center gap-2 border-t border-border pt-2.5">
                  <Button
                    size="sm"
                    variant={personSelected(person) ? 'primary' : 'secondary'}
                    onclick={() =>
                      (selectedHandle =
                        selectedHandle === person.githubHandle ? 'all' : (person.githubHandle ?? 'all'))}
                  >
                    {personSelected(person) ? 'Filtering activity' : `Activity (${person.activity.length})`}
                  </Button>
                  <Button size="sm" variant="ghost" onclick={() => onFilterQueueByPerson(person.githubHandle ?? '')}>
                    View in Queue
                  </Button>
                </div>
              {/if}
            </div>
          {/each}

          {#if summary.unassigned.length > 0}
            <div class={cn(panelClass, 'flex flex-col justify-between gap-3 border-dashed p-3.5')}>
              <div>
                <p class="text-sm font-semibold text-foreground">Unassigned</p>
                <p class="text-xs text-muted-foreground">Open in-scope GitHub items with no assignee</p>
                <p class="mt-3 text-2xl font-semibold text-foreground">{summary.unassigned.length}</p>
              </div>
              <Button size="sm" variant="secondary" onclick={() => onFilterQueueByPerson('__unassigned__')}>
                View unassigned in Queue
              </Button>
            </div>
          {/if}
        </div>
      {/if}
    </section>

    <section aria-label="Organization activity feed" class={cn(panelClass, 'p-4')}>
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div>
          <h2 class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <Activity class="size-3.5" aria-hidden="true" />
            Org-Wide Activity Feed
            {#if selectedHandle !== 'all'}
              <Chip tone="info">@{selectedHandle}</Chip>
            {/if}
          </h2>
          <p class="mt-0.5 text-[11px] text-muted-foreground">
            {formatTimestamp(summary.since)} — {formatTimestamp(summary.until)}
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          {#each [{ id: 'all', label: 'All' }, { id: 'commit-group', label: 'Commits' }, { id: 'pr-event', label: 'PRs' }, { id: 'status-change', label: 'Stage Changes' }] as const as tab (tab.id)}
            <Button
              size="sm"
              variant={kindFilter === tab.id ? 'primary' : 'ghost'}
              onclick={() => (kindFilter = tab.id)}
            >
              {tab.label}
            </Button>
          {/each}
        </div>
      </div>

      {#if visibleEvents.length === 0}
        <p class="py-6 text-center text-xs text-muted-foreground">
          No activity found for the selected time window and filters.
        </p>
      {:else}
        <ul class="divide-y divide-border">
          {#each visibleEvents as event (event.id)}
            <li class="flex flex-wrap items-start justify-between gap-2 py-2.5 text-xs">
              <div class="flex min-w-0 items-start gap-2.5">
                {#if event.kind === 'commit-group'}
                  <GitCommitHorizontal class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <div class="min-w-0">
                    <p class="text-foreground">
                      <span class="font-mono font-medium">@{event.actor}</span> pushed
                      <strong>{event.commitCount} commit{event.commitCount === 1 ? '' : 's'}</strong> to
                      <a
                        href={event.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="font-mono text-primary hover:underline"
                      >
                        {event.repo} ({event.branch})
                      </a>
                    </p>
                    {#if event.latestMessage}
                      <p class="truncate text-[11px] text-muted-foreground">{event.latestMessage}</p>
                    {/if}
                  </div>
                {:else if event.kind === 'pr-event'}
                  <GitPullRequest class="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                  <div class="min-w-0">
                    <p class="text-foreground">
                      <span class="font-mono font-medium">@{event.actor}</span>
                      {event.action} PR
                      <a
                        href={event.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="font-mono text-primary hover:underline"
                      >
                        {event.repo}#{event.number}
                      </a>
                      — {event.title}
                    </p>
                  </div>
                {:else if event.kind === 'status-change'}
                  <Layers class="mt-0.5 size-4 shrink-0 text-info" aria-hidden="true" />
                  <div class="min-w-0">
                    <p class="text-foreground">
                      <span class="font-mono font-medium">@{event.actor}</span> moved
                      <a
                        href={event.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="font-mono text-primary hover:underline"
                      >
                        {event.issueKey}
                      </a>
                      {#if event.fromStatus}
                        from <strong>{event.fromStatus}</strong>
                      {/if}
                      to <strong>{event.toStatus}</strong>
                    </p>
                    <p class="truncate text-[11px] text-muted-foreground">{event.issueTitle}</p>
                    {#if event.linkedWbsItemIds.length > 0}
                      <button
                        type="button"
                        class="mt-0.5 text-[11px] text-primary hover:underline"
                        onclick={() => onJumpToPlanItem(event.linkedWbsItemIds[0])}
                      >
                        Jump to WBS item in Plan
                      </button>
                    {/if}
                  </div>
                {/if}
              </div>
              <time class="shrink-0 text-[11px] text-muted-foreground">{formatTimestamp(event.timestamp)}</time>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {/if}
</div>
