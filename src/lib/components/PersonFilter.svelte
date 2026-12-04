<script lang="ts">
  import { Funnel } from '@lucide/svelte';
  import { cn } from '$lib/utils';
  import { selectClass } from '$lib/components/ui/styles';
  import type { Person } from '$lib/wbs';

  let {
    people,
    selectedIds,
    onChange
  }: {
    people: Person[];
    selectedIds: string[];
    onChange: (ids: string[]) => void;
  } = $props();

  const selected = $derived(new Set(selectedIds));
  const summary = $derived(
    selected.size === 0 ? 'All people' : selected.size === 1 ? '1 person' : `${selected.size} people`
  );

  function toggle(id: string, checked: boolean) {
    if (checked) {
      if (selected.has(id)) return;
      onChange([...selectedIds, id]);
      return;
    }
    onChange(selectedIds.filter((entry) => entry !== id));
  }
</script>

<details class="relative z-50" aria-label="Filter by people">
  <summary class={cn(selectClass, 'flex h-8 min-w-36 list-none items-center py-1 pr-8 pl-8 text-xs')}>
    <Funnel class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
    {summary}
  </summary>
  <fieldset
    class="absolute top-full right-0 z-50 mt-1 min-w-56 rounded-lg border border-border bg-surface p-2 shadow-md"
  >
    <legend class="sr-only">Filter by people</legend>
    <ul class="max-h-64 space-y-1 overflow-y-auto">
      {#each people as person (person.id)}
        <li>
          <label class="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-accent">
            <input
              type="checkbox"
              class="size-3.5 accent-primary"
              checked={selected.has(person.id)}
              onchange={(event) => toggle(person.id, event.currentTarget.checked)}
            />
            {person.name}
          </label>
        </li>
      {/each}
    </ul>
    {#if selected.size}
      <button
        type="button"
        class="mt-1 w-full rounded-md px-1.5 py-1 text-left text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground"
        onclick={() => onChange([])}
      >
        Clear people filter
      </button>
    {/if}
  </fieldset>
</details>
