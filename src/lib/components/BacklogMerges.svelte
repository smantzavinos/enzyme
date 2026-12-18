<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- External GitHub pull requests. */
  import { onMount } from 'svelte';
  import { prUrl, recentMerges, type BacklogContext } from '$lib/backlog';
  import { formatDwellDuration, formatGitHubIssueRef } from '$lib/github';
  import { cn } from '$lib/utils';
  import { panelClass, selectClass } from './ui/styles';
  import Chip from './ui/Chip.svelte';
  import PrState from './PrState.svelte';

  let { ctx, hours = $bindable() }: { ctx: BacklogContext; hours: number } = $props();
  let now = $state(Date.now());
  onMount(() => {
    const timer = setInterval(() => (now = Date.now()), 60000);
    return () => clearInterval(timer);
  });
  const merges = $derived(recentMerges(ctx.scoped, now, hours));
</script>

<section class={[panelClass, 'divide-y']} aria-label="Recently merged">
  <div class="flex flex-wrap items-center gap-2 bg-surface-muted/50 px-4 py-2">
    <h2 class="font-semibold">Merged pull requests</h2>
    <Chip>{merges.length}</Chip>
    <select aria-label="Merge window" class={cn(selectClass, 'ml-auto h-7 w-auto px-2 text-xs')} bind:value={hours}>
      <option value={6}>Last 6 hours</option>
      <option value={24}>Last 24 hours</option>
      <option value={72}>Last 3 days</option>
      <option value={168}>Last 7 days</option>
      <option value={720}>Last 30 days</option>
    </select>
  </div>
  {#each merges as { pr, merged, issues } (formatGitHubIssueRef(pr))}
    <article class="flex flex-wrap items-start gap-3 px-4 py-3">
      <PrState state="merged" />
      <div class="min-w-0 flex-[1_1_16rem] space-y-1.5">
        <a
          class="font-medium wrap-anywhere hover:underline"
          href={prUrl(pr.repo, pr.number)}
          target="_blank"
          rel="noreferrer"
        >
          <span class="mr-1 font-mono text-primary">{formatGitHubIssueRef(pr)}</span>
          {pr.title}
        </a>
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
          <span>@{pr.author}</span>
          {#each issues as x (x.id)}
            <button
              class="cursor-pointer text-left wrap-anywhere hover:text-primary hover:underline"
              title={x.key}
              onclick={() => ctx.inspect(x)}>#{x.ref.number} {x.title}</button
            >
          {/each}
        </div>
      </div>
      <time class="text-muted-foreground tabular-nums" datetime={pr.mergedAt} title={new Date(merged).toLocaleString()}
        >{formatDwellDuration((now - merged) / 3600000)} ago</time
      >
    </article>
  {:else}
    <p class="p-4 text-muted-foreground">No linked pull requests merged in this time window.</p>
  {/each}
</section>
