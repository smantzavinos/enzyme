<script lang="ts">
  import { Columns3, ChevronUp, ChevronDown } from '@lucide/svelte';
  import { cn } from '$lib/utils';
  import { selectClass } from '$lib/components/ui/styles';
  import { OUTLINE_COLUMN_IDS, OUTLINE_COLUMN_META, type OutlineColumnId } from '$lib/outline-columns';

  let {
    columns,
    onToggle,
    onMove
  }: {
    columns: OutlineColumnId[];
    onToggle: (id: OutlineColumnId, visible: boolean) => void;
    onMove: (id: OutlineColumnId, direction: -1 | 1) => void;
  } = $props();

  const visible = $derived(new Set(columns));
</script>

<details class="relative z-50" aria-label="Outline columns">
  <summary class={cn(selectClass, 'flex h-8 min-w-28 list-none items-center gap-1 py-1 pr-8 pl-8 text-xs')}>
    <Columns3 class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
    Columns
  </summary>
  <fieldset
    class="absolute top-full right-0 z-50 mt-1 min-w-64 rounded-lg border border-border bg-surface p-2 shadow-md"
  >
    <legend class="sr-only">Outline columns</legend>
    <ul class="space-y-1">
      {#each OUTLINE_COLUMN_IDS as id (id)}
        {@const shown = visible.has(id)}
        {@const index = columns.indexOf(id)}
        <li class="flex items-center gap-1">
          <label
            class="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-accent"
          >
            <input
              type="checkbox"
              class="size-3.5 accent-primary"
              checked={shown}
              onchange={(event) => onToggle(id, event.currentTarget.checked)}
            />
            {OUTLINE_COLUMN_META[id].label}
          </label>
          {#if shown}
            <button
              type="button"
              class="rounded-md p-0.5 text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-30"
              aria-label="Move {OUTLINE_COLUMN_META[id].label} earlier"
              disabled={index <= 0}
              onclick={() => onMove(id, -1)}
            >
              <ChevronUp class="size-3.5" />
            </button>
            <button
              type="button"
              class="rounded-md p-0.5 text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-30"
              aria-label="Move {OUTLINE_COLUMN_META[id].label} later"
              disabled={index < 0 || index >= columns.length - 1}
              onclick={() => onMove(id, 1)}
            >
              <ChevronDown class="size-3.5" />
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  </fieldset>
</details>
