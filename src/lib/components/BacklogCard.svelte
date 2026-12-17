<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- External github.com PR links are not SvelteKit routes. */
  import type { Snippet } from 'svelte';
  import { Clock, GitPullRequest, Bot, CheckCheck, MessageSquareWarning, UserRoundCheck } from '@lucide/svelte';
  import PrChecks from './PrChecks.svelte';
  import PrState from './PrState.svelte';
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
  const prs = $derived(
    compact ? x.pullRequests : x.pullRequests.filter((p) => p.state === 'open' || p.state === 'draft')
  );
  const reviews = {
    approved: { icon: CheckCheck, label: 'Approved', tone: 'text-success' },
    'changes-requested': { icon: MessageSquareWarning, label: 'Changes requested', tone: 'text-destructive' },
    'review-required': { icon: UserRoundCheck, label: 'Review required', tone: 'text-muted-foreground' }
  };
</script>

<div
  class={[
    'flex min-w-0 flex-wrap items-center gap-3 text-xs hover:bg-accent/40',
    compact ? 'rounded-lg border bg-surface p-2.5 shadow-xs' : 'px-4 py-3'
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
    <div class="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
      {#if container(x)}<Chip tone="primary">{isEpic(x) ? 'Epic' : 'Story'}</Chip>{/if}
      {#if bot(x)}<Chip tone="primary"><Bot class="size-3" />Bot</Chip>{/if}
      {#if !reason}{x.fields.Priority ?? ''}
        {#if epic}<span>Epic #{epic.ref.number}{compact ? '' : ' · ' + epic.title}</span>{/if}
        {x.jira}
        {x.fixVersion ?? ''}{/if}
      {#if x.dwellHours !== undefined}<span
          class={[
            'inline-flex items-center gap-1',
            (reason && x.dwellHours > 24) || stale(x) ? 'font-semibold text-destructive' : ''
          ]}
          ><Clock class="size-3" />{x.dwellApproximate ? '≈' : ''}{formatDwellDuration(x.dwellHours)}{stale(x)
            ? ' in review'
            : ''}</span
        >{/if}
      {#if !reason && (blocked(x) || x.status === 'Your turn')}<Chip tone="warning">{waiting(x) || 'Your turn'}</Chip
        >{/if}
      {#each prs as p (p.url)}
        {#if compact}
          <span
            class="inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-xl border bg-surface-muted px-2 py-0.5 text-[11px]"
          >
            <a
              href={prUrl(p.repo, p.number)}
              target="_blank"
              rel="noreferrer"
              title={`${p.repo}#${p.number} · ${p.title}`}
              class="inline-flex min-w-30 flex-auto items-center gap-1.5 text-foreground hover:underline"
            >
              <PrState state={p.state} compact />
              <span class="flex min-w-0 font-medium"
                ><span class="truncate">{p.repo.split('/').at(-1)}</span><span class="shrink-0">#{p.number}</span></span
              >
            </a>
            {#if p.reviewState !== 'none' && (p.state === 'open' || p.state === 'draft')}
              {@const review = reviews[p.reviewState]}
              <span title={review.label} class={review.tone}
                ><review.icon class="size-3.5" aria-hidden="true" /><span class="sr-only">{review.label}</span></span
              >
            {/if}
            <span class="shrink-0 border-l pl-1.5"><PrChecks pr={p} compact /></span>
          </span>
        {:else}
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
        {/if}
      {/each}
      {#if reason && x.recommendation}<span class="break-words">{x.recommendation}</span>{/if}
    </div>
  </div>
  {@render children?.()}
</div>
