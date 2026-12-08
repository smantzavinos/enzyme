<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- GitHub URLs are validated external links, not app routes. */
  import { AlertTriangle, Clock, ExternalLink, History, Loader2, RefreshCw, X } from '@lucide/svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Chip from '$lib/components/ui/Chip.svelte';
  import {
    formatDwellDuration,
    type GitHubIssueDetailsResponse,
    type GitHubIssueOverlay,
    type GitHubStageTransition
  } from '$lib/github';
  import type { PlanApplication } from '$lib/plan-view';

  let {
    issue,
    application,
    onClose
  }: {
    issue: GitHubIssueOverlay;
    application: PlanApplication;
    onClose: () => void;
  } = $props();

  let status = $state<'loading' | 'ready' | 'error'>('loading');
  let errorMessage = $state('');
  let detailedIssue = $state<GitHubIssueOverlay | undefined>();
  let transitions = $state<GitHubStageTransition[]>([]);

  async function loadDetails(repo: string, number: number) {
    status = 'loading';
    errorMessage = '';
    try {
      const response: GitHubIssueDetailsResponse = await application.loadGitHubIssueDetails(repo, number);
      if (!response.ok) {
        status = 'error';
        errorMessage = response.error.message;
        return;
      }
      detailedIssue = response.issue;
      transitions = response.transitions;
      status = 'ready';
    } catch (err) {
      status = 'error';
      errorMessage = err instanceof Error ? err.message : 'Could not load stage history.';
    }
  }

  $effect(() => {
    void loadDetails(issue.ref.repo, issue.ref.number);
  });

  function formatTimestamp(iso: string): string {
    const parsed = new Date(iso);
    return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleString();
  }

  const activeIssue = $derived(detailedIssue ?? issue);
</script>

<div
  class="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]"
  role="dialog"
  aria-modal="true"
  aria-label={`Stage history for ${issue.key}`}
  tabindex="-1"
  onkeydown={(event) => {
    if (event.key === 'Escape') onClose();
  }}
>
  <div class="flex h-full w-full max-w-xl flex-col border-l border-border bg-surface shadow-xl">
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
          aria-label="Refresh stage history"
          onclick={() => void loadDetails(issue.ref.repo, issue.ref.number)}
          disabled={status === 'loading'}
        >
          <RefreshCw class="size-4" aria-hidden="true" />
        </Button>
        <Button size="icon" variant="ghost" aria-label="Close stage history" onclick={onClose}>
          <X class="size-4" aria-hidden="true" />
        </Button>
      </div>
    </div>

    <div class="flex-1 space-y-5 overflow-y-auto px-5 py-4">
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
            onclick={() => void loadDetails(issue.ref.repo, issue.ref.number)}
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

        <section>
          <h3 class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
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
                  <span class="absolute -left-[21px] top-1.5 size-2 rounded-full bg-primary" aria-hidden="true"></span>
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
        </section>
      {/if}
    </div>
  </div>
</div>
