<script lang="ts">
  import { Tag } from '@lucide/svelte';
  import Button from './ui/Button.svelte';
  import { inputClass, selectClass } from './ui/styles';
  import { cn } from '$lib/utils';
  import type { BulkLabelAction } from '$lib/wbs';

  let {
    selectedCount,
    matchCount,
    allSelected,
    disabled,
    onSelectAll,
    onApply
  }: {
    selectedCount: number;
    matchCount: number;
    allSelected: boolean;
    disabled: boolean;
    onSelectAll: (selected: boolean) => void;
    onApply: (action: BulkLabelAction, label?: string) => void;
  } = $props();

  let action = $state<BulkLabelAction>('add');
  let label = $state('');
  const labelRequired = $derived(action !== 'clear');
  const canApply = $derived(
    selectedCount > 0 && !disabled && (!labelRequired || (label.trim().length > 0 && label.trim().length <= 40))
  );

  function apply() {
    if (!canApply) return;
    onApply(action, action === 'clear' ? undefined : label.trim());
  }
</script>

<div
  class="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface-muted px-2.5 py-2"
  aria-label="Bulk labels"
>
  <label class="flex items-center gap-2 text-xs font-medium">
    <input
      type="checkbox"
      checked={allSelected}
      disabled={!matchCount || disabled}
      onchange={(event) => onSelectAll(event.currentTarget.checked)}
    />
    Select all {matchCount} matches
  </label>
  <span class="text-xs text-muted-foreground" aria-live="polite">{selectedCount} selected</span>
  <span class="mx-0.5 h-5 w-px bg-border" aria-hidden="true"></span>
  <label class="sr-only" for="bulk-label-action">Bulk label action</label>
  <select
    id="bulk-label-action"
    class={cn(selectClass, 'h-8 w-auto min-w-24 py-1 text-xs')}
    bind:value={action}
    {disabled}
  >
    <option value="add">Add label</option>
    <option value="remove">Remove label</option>
    <option value="clear">Clear labels</option>
  </select>
  {#if labelRequired}
    <label class="sr-only" for="bulk-label-value">Label</label>
    <input
      id="bulk-label-value"
      class={cn(inputClass, 'h-8 w-36 py-1 text-xs')}
      placeholder="Label"
      maxlength="40"
      bind:value={label}
      {disabled}
      onkeydown={(event) => {
        if (event.key === 'Enter') apply();
      }}
    />
  {/if}
  <Button size="sm" variant={action === 'clear' ? 'danger' : 'secondary'} onclick={apply} disabled={!canApply}>
    <Tag class="size-3.5" aria-hidden="true" />
    {action === 'add' ? 'Add' : action === 'remove' ? 'Remove' : 'Clear'} for {selectedCount}
  </Button>
</div>
