<script lang="ts">
  import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from '@lucide/svelte';
  import type { GitHubPrState } from '$lib/github';

  let { state, compact = false }: { state: GitHubPrState; compact?: boolean } = $props();
  const states = {
    open: { icon: GitPullRequest, label: 'Ready', description: 'Open for review, not necessarily ready to merge' },
    draft: { icon: GitPullRequestDraft, label: 'Draft', description: 'Work in progress' },
    merged: { icon: GitMerge, label: 'Merged', description: 'Merged into the base branch' },
    closed: { icon: GitPullRequestClosed, label: 'Closed', description: 'Closed without merging' }
  };
  const Icon = $derived(states[state].icon);
</script>

<span
  class={[
    'inline-flex shrink-0 items-center font-semibold',
    compact ? 'gap-1 text-[11px] @min-[14rem]:w-16' : 'gap-1.5 text-xs'
  ]}
  style:color={`var(--pr-${state})`}
  title={states[state].description}
>
  <Icon class={compact ? 'size-3.5' : 'size-4'} aria-hidden="true" /><span
    class={compact ? 'sr-only @min-[14rem]:not-sr-only' : ''}>{states[state].label}</span
  >
</span>
