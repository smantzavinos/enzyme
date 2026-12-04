<script lang="ts">
  import { Plus, Tag, X } from '@lucide/svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Chip from '$lib/components/ui/Chip.svelte';
  import Field from '$lib/components/ui/Field.svelte';
  import { inputClass } from '$lib/components/ui/styles';

  let {
    labels,
    disabled,
    onChange,
    onError
  }: {
    labels: string[];
    disabled: boolean;
    onChange: (labels: string[]) => void;
    onError: (message: string) => void;
  } = $props();

  let draft = $state('');

  function addLabel() {
    const label = draft.trim();
    if (!label) return;
    if (label.length > 40) {
      onError('Labels may contain at most 40 characters.');
      return;
    }
    if (labels.some((existing) => existing.toLocaleLowerCase() === label.toLocaleLowerCase())) {
      onError('This label is already attached to the item.');
      return;
    }
    if (labels.length >= 20) {
      onError('An item may have at most 20 labels.');
      return;
    }
    onChange([...labels, label]);
    draft = '';
  }
</script>

<div>
  <h3 class="mb-2 flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
    <Tag class="size-3.5" aria-hidden="true" />Labels
  </h3>
  {#if labels.length}
    <ul aria-label="Item labels" class="mb-3 flex flex-wrap gap-1.5">
      {#each labels as label (label)}
        <li>
          <Chip tone="primary" class="pr-1">
            {label}
            <button
              type="button"
              class="rounded-full p-0.5 hover:bg-surface/70 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
              aria-label="Remove label {label}"
              onclick={() => onChange(labels.filter((entry) => entry !== label))}
              {disabled}
            >
              <X class="size-3" aria-hidden="true" />
            </button>
          </Chip>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="mb-2 text-xs text-muted-foreground">No labels attached.</p>
  {/if}
  <form
    class="flex items-end gap-2"
    onsubmit={(event) => {
      event.preventDefault();
      addLabel();
    }}
  >
    <Field label="New label" class="min-w-0 flex-1" hint="Up to 40 characters.">
      <input
        bind:value={draft}
        maxlength="40"
        autocomplete="off"
        class={inputClass}
        disabled={disabled || labels.length >= 20}
      />
    </Field>
    <Button type="submit" size="sm" variant="primary" disabled={disabled || !draft.trim()}>
      <Plus class="size-3.5" aria-hidden="true" />Add
    </Button>
  </form>
</div>
