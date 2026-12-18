<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- External github.com PR links are not SvelteKit routes. */
  import { CheckCheck, MessageSquareWarning, UserRoundCheck } from '@lucide/svelte';
  import { prUrl } from '$lib/backlog';
  import type { GitHubLinkedPullRequest } from '$lib/github';
  import PrChecks from './PrChecks.svelte';
  import PrState from './PrState.svelte';

  let { prs }: { prs: GitHubLinkedPullRequest[] } = $props();
  const reviews = {
    approved: { icon: CheckCheck, label: 'Approved', tone: 'text-success' },
    'changes-requested': { icon: MessageSquareWarning, label: 'Changes requested', tone: 'text-destructive' },
    'review-required': { icon: UserRoundCheck, label: 'Review required', tone: 'text-muted-foreground' }
  };
</script>

<ul
  aria-label="Pull requests"
  class="@container grid grid-cols-[minmax(0,1fr)_auto] gap-y-1 text-[11px] text-muted-foreground"
>
  {#each prs as p (p.url)}
    <li
      class="col-span-full grid grid-cols-subgrid items-center rounded-xl border bg-surface-muted px-1.5 py-0.5 @min-[14rem]:px-2"
    >
      <div class="flex min-w-0 items-center gap-1 pr-1 @min-[14rem]:gap-1.5 @min-[14rem]:pr-1.5">
        <a
          href={prUrl(p.repo, p.number)}
          target="_blank"
          rel="noreferrer"
          title={`${p.repo}#${p.number} · ${p.title}`}
          class="flex min-w-0 flex-1 items-center gap-1 font-medium text-foreground hover:underline"
        >
          <PrState state={p.state} compact />
          <span class="flex min-w-0"
            ><span class="truncate">{p.repo.split('/').at(-1)}</span><span class="shrink-0">#{p.number}</span></span
          >
        </a>
        {#if p.reviewState !== 'none' && (p.state === 'open' || p.state === 'draft')}
          {@const review = reviews[p.reviewState]}
          <span title={review.label} class={review.tone}
            ><review.icon class="size-3.5" aria-hidden="true" /><span class="sr-only">{review.label}</span></span
          >
        {/if}
      </div>
      <span class="border-l pl-1 text-right whitespace-nowrap @min-[14rem]:pl-1.5"><PrChecks pr={p} compact /></span>
    </li>
  {/each}
</ul>
