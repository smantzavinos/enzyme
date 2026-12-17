<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- External GitHub checks tab. */
  import { Popover } from 'bits-ui';
  import { CircleCheck, CircleX, CircleMinus, Clock, ExternalLink, ChevronDown } from '@lucide/svelte';
  import type { GitHubLinkedPullRequest, GitHubPrCheck } from '$lib/github';
  import { prUrl } from '$lib/backlog';
  import Chip from './ui/Chip.svelte';

  let { pr, label, compact = false }: { pr: GitHubLinkedPullRequest; label?: string; compact?: boolean } = $props();
  const states = {
    failing: { icon: CircleX, tone: 'text-destructive', rank: 0 },
    pending: { icon: Clock, tone: 'text-warning', rank: 1 },
    passing: { icon: CircleCheck, tone: 'text-success', rank: 2 },
    skipped: { icon: CircleMinus, tone: 'text-muted-foreground', rank: 3 },
    neutral: { icon: CircleMinus, tone: 'text-muted-foreground', rank: 3 }
  };
  const checks = $derived<GitHubPrCheck[]>(
    [...(pr.checks ?? [])].sort((a, b) => states[a.result].rank - states[b.result].rank)
  );
  const status = $derived(pr.checkState === 'none' ? 'No CI' : `CI ${pr.checkState}`);
  const name = $derived(`Checks for ${pr.repo}#${pr.number}`);
  const ratio = $derived(
    checks.length && !pr.checksIncomplete
      ? `${checks.filter((check) => check.result === 'passing').length}/${checks.length}`
      : ''
  );
  function outcome(check: GitHubPrCheck) {
    if (check.detail === 'success') return 'Passed';
    if (check.detail === 'failure') return 'Failed';
    return check.detail.charAt(0).toUpperCase() + check.detail.slice(1);
  }
</script>

{#if pr.checkState === 'none' && !checks.length && !label && !pr.checksIncomplete}
  {#if compact}<span class="text-muted-foreground">No CI</span>{:else}<Chip>No CI</Chip>{/if}
{:else}
  <Popover.Root>
    <Popover.Trigger
      openOnHover
      openDelay={140}
      closeDelay={200}
      aria-label={`${label ?? status}${compact && ratio ? ` · ${ratio} passed` : ''} · ${name}`}
      class={[
        'cursor-pointer',
        compact
          ? 'rounded-sm font-semibold tabular-nums underline-offset-2 hover:underline'
          : 'rounded-full hover:ring-1 hover:ring-border-strong'
      ]}
    >
      {#if compact}
        <span class={pr.checkState === 'none' ? 'text-muted-foreground' : states[pr.checkState].tone}>
          {ratio ? `CI ${ratio}` : status}
        </span>
      {:else}
        <Chip
          tone={pr.checkState === 'failing'
            ? 'danger'
            : pr.checkState === 'passing'
              ? 'success'
              : pr.checkState === 'pending'
                ? 'warning'
                : 'neutral'}
        >
          {label ?? status}<ChevronDown class="size-3" aria-hidden="true" />
        </Chip>
      {/if}
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content
        role="dialog"
        aria-label={name}
        align="start"
        sideOffset={5}
        collisionPadding={12}
        class="z-[70] flex max-h-[min(24rem,var(--bits-popover-content-available-height))] w-[min(23rem,90vw)] flex-col rounded-xl border bg-surface text-xs text-foreground shadow-xl outline-none"
      >
        <div class="flex items-center justify-between gap-2 border-b px-3 py-2.5">
          <span class="min-w-0 font-semibold wrap-anywhere">{name}</span>
          {#if checks.length}<Chip>{checks.length}{pr.checksIncomplete ? '+' : ''}</Chip>{/if}
        </div>
        <ul class="min-h-0 divide-y overflow-y-auto overscroll-contain">
          {#each checks as check, i (i)}
            {@const state = states[check.result]}
            <li class="flex items-center gap-2 px-3 py-2">
              <state.icon class={'size-3.5 shrink-0 ' + state.tone} aria-hidden="true" />
              <span class="min-w-0 flex-1 wrap-anywhere">{check.name}</span>
              <span class={'shrink-0 text-[11px] font-medium ' + state.tone}>{outcome(check)}</span>
            </li>
          {:else}<li class="p-3 text-muted-foreground">GitHub did not return individual checks.</li>{/each}
        </ul>
        <div class="border-t px-3 py-2.5">
          {#if pr.checksIncomplete}<p class="mb-2 text-warning">Some checks could not be loaded.</p>{/if}
          <a
            class="inline-flex items-center gap-1 font-medium text-primary hover:underline"
            href={`${prUrl(pr.repo, pr.number)}/checks`}
            target="_blank"
            rel="noreferrer">View checks on GitHub <ExternalLink class="size-3" /></a
          >
        </div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>
{/if}
