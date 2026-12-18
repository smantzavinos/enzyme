<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- External github.com PR links are not SvelteKit routes. */
  import type { Snippet } from 'svelte';
  import { Clock, GitPullRequest, Bot } from '@lucide/svelte';
  import ExecutionCardPrs from './ExecutionCardPrs.svelte';
  import { bot, container, isEpic, stale, blocked, waiting, prUrl, type BacklogContext, type Card } from '$lib/backlog';
  import { formatDwellDuration } from '$lib/github';
  import Chip from './ui/Chip.svelte';
  let {
    ctx,
    x,
    compact = false,
    reason = '',
    children
  }: { ctx: BacklogContext; x: Card; compact?: boolean; reason?: string; children?: Snippet } = $props();
  const epic = $derived(ctx.tree.epic(x));
  const details = $derived(
    [x.fields.Priority, epic && `Epic #${epic.ref.number}`, x.jira, x.fixVersion].filter(Boolean).join(' · ')
  );
  const activePrs = $derived(x.pullRequests.filter((p) => p.state === 'open' || p.state === 'draft'));
</script>

{#snippet waitBadge()}
  {#if !reason && (blocked(x) || x.status === 'Your turn')}<Chip tone="warning">{waiting(x) || 'Your turn'}</Chip>{/if}
{/snippet}

<div
  class={[
    'flex min-w-0 flex-wrap items-center text-xs hover:bg-accent/40',
    compact ? 'gap-2 rounded-lg border bg-surface p-2.5 shadow-xs' : 'gap-3 px-4 py-3'
  ]}
>
  {#if reason}<div class="w-26">
      <Chip tone={reason === 'Merge PR' ? 'success' : reason === 'Blocked' ? 'danger' : 'warning'}>{reason}</Chip>
    </div>{/if}
  <div class={['min-w-0 space-y-1', compact ? 'w-full' : 'flex-[1_1_16rem]']}>
    <button
      class="block w-full cursor-pointer text-left font-medium wrap-anywhere hover:text-primary {compact
        ? 'text-xs'
        : 'text-sm'}"
      onclick={() => ctx.inspect(x)}
      ><span title={x.key} class="mr-1 font-mono text-xs font-semibold text-primary">#{x.ref.number}</span>
      {x.title}</button
    >
    <div
      class={[
        'flex items-center gap-1.5 text-[11px] text-muted-foreground empty:hidden',
        compact ? 'min-w-0' : 'flex-wrap'
      ]}
    >
      {#if container(x)}<Chip tone="primary">{isEpic(x) ? 'Epic' : 'Story'}</Chip>{/if}
      {#if bot(x)}
        {#if compact}<span title="Bot"><Bot class="size-3.5 text-primary" /><span class="sr-only">Bot</span></span>
        {:else}<Chip tone="primary"><Bot class="size-3" />Bot</Chip>{/if}
      {/if}
      {#if compact}
        {@render waitBadge()}
        {#if details}<span class="truncate" title={details}>{details}</span>{/if}
      {:else if !reason}{x.fields.Priority ?? ''}
        {#if epic}<span>Epic #{epic.ref.number} · {epic.title}</span>{/if}
        {x.jira}
        {x.fixVersion ?? ''}{/if}
      {#if x.dwellHours !== undefined}<span
          class={[
            'inline-flex items-center gap-1',
            compact && 'ml-auto shrink-0 tabular-nums',
            (reason && x.dwellHours > 24) || stale(x) ? 'font-semibold text-destructive' : ''
          ]}
          title={x.status ? `Time in ${x.status}` : 'Time in stage'}
          ><Clock class="size-3" />{x.dwellApproximate ? '≈' : ''}{formatDwellDuration(x.dwellHours)}{!compact &&
          stale(x)
            ? ' in review'
            : ''}</span
        >{/if}
      {#if !compact}
        {@render waitBadge()}
        {#each activePrs as p (p.url)}
          <a href={prUrl(p.repo, p.number)} target="_blank" rel="noreferrer" class="hover:underline"
            ><Chip
              tone={p.checkState === 'failing' || p.reviewState === 'changes-requested'
                ? 'danger'
                : p.state === 'draft'
                  ? 'neutral'
                  : p.reviewState === 'approved' && p.checkState === 'passing'
                    ? 'success'
                    : 'info'}
              ><GitPullRequest class="size-3" />{p.state === 'draft' ? 'Draft' : 'Ready'} #{p.number} · CI {p.checkState ===
              'passing'
                ? '✓'
                : p.checkState}{p.reviewState === 'none' ? '' : ' · ' + p.reviewState}</Chip
            ></a
          >
        {/each}
        {#if reason && x.recommendation}<span class="break-words">{x.recommendation}</span>{/if}
      {/if}
    </div>
    {#if compact && x.pullRequests.length}<ExecutionCardPrs prs={x.pullRequests} />{/if}
  </div>
  {@render children?.()}
</div>
