<script lang="ts">
  import { Flag } from '@lucide/svelte';
  import { cn } from '$lib/utils';
  import { selectClass } from '$lib/components/ui/styles';
  import type { JiraSprint } from '$lib/jira';

  let {
    sprints,
    selectedId,
    status,
    error,
    onOpen,
    onChange
  }: {
    sprints: JiraSprint[];
    selectedId: number | undefined;
    status: 'idle' | 'loading' | 'ready' | 'error';
    error: string;
    onOpen: () => void;
    onChange: (id: number | undefined) => void;
  } = $props();

  const selected = $derived(sprints.find((sprint) => sprint.id === selectedId));
  const summary = $derived(
    status === 'loading'
      ? 'Loading sprints…'
      : selected
        ? selected.name
        : status === 'error'
          ? 'Sprint error'
          : 'All sprints'
  );

  function stateLabel(state: JiraSprint['state']): string {
    if (state === 'active') return 'Active';
    if (state === 'future') return 'Future';
    if (state === 'closed') return 'Closed';
    return 'Sprint';
  }
</script>

<details
  class="relative z-50"
  aria-label="Filter by Jira sprint"
  ontoggle={(event) => {
    if (event.currentTarget.open) onOpen();
  }}
>
  <summary class={cn(selectClass, 'flex h-8 min-w-40 list-none items-center py-1 pr-8 pl-8 text-xs')}>
    <Flag class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
    {summary}
  </summary>
  <div class="absolute top-full right-0 z-50 mt-1 min-w-64 rounded-lg border border-border bg-surface p-2 shadow-md">
    {#if status === 'loading'}
      <p class="px-1.5 py-2 text-xs text-muted-foreground">Loading sprints…</p>
    {:else if status === 'error'}
      <p class="px-1.5 py-2 text-xs text-destructive">{error}</p>
      <button
        type="button"
        class="mt-1 w-full rounded-md px-1.5 py-1 text-left text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground"
        onclick={() => onOpen()}
      >
        Retry
      </button>
    {:else if !sprints.length}
      <p class="px-1.5 py-2 text-xs text-muted-foreground">No sprints found.</p>
    {:else}
      <ul class="max-h-64 space-y-1 overflow-y-auto">
        {#each sprints as sprint (sprint.id)}
          <li>
            <label class="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-accent">
              <input
                type="radio"
                name="jira-sprint-filter"
                class="size-3.5 accent-primary"
                checked={selectedId === sprint.id}
                onchange={() => onChange(sprint.id)}
              />
              <span class="min-w-0 flex-1 truncate">{sprint.name}</span>
              <span class="shrink-0 text-[0.65rem] tracking-wide text-muted-foreground uppercase"
                >{stateLabel(sprint.state)}</span
              >
            </label>
          </li>
        {/each}
      </ul>
    {/if}
    {#if selectedId !== undefined}
      <button
        type="button"
        class="mt-1 w-full rounded-md px-1.5 py-1 text-left text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground"
        onclick={() => onChange(undefined)}
      >
        Clear sprint filter
      </button>
    {/if}
  </div>
</details>
