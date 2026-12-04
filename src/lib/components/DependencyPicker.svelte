<script lang="ts">
  import { tick } from 'svelte';
  import { GitBranch, Plus } from '@lucide/svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Field from '$lib/components/ui/Field.svelte';
  import Modal from '$lib/components/ui/Modal.svelte';
  import { inputClass, selectClass } from '$lib/components/ui/styles';
  import { cn } from '$lib/utils';
  import type { DependencyType, VisibleItem } from '$lib/wbs';

  let {
    targetTitle,
    candidates,
    disabled,
    onAdd,
    onClose
  }: {
    targetTitle: string;
    candidates: VisibleItem[];
    disabled: boolean;
    onAdd: (predecessorId: string, dependencyType: DependencyType, lagDays: number) => Promise<boolean>;
    onClose: () => void;
  } = $props();

  const listboxId = $props.id();
  let query = $state('');
  let activeIndex = $state(0);
  let candidateListbox = $state<HTMLElement>();
  let dependencyType = $state<DependencyType>('finish-to-start');
  let lag = $state('0');
  let localError = $state('');
  let submitting = $state(false);

  const matches = $derived.by(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return candidates;
    return candidates.filter((candidate) =>
      `${candidate.number} ${candidate.item.title}`.toLocaleLowerCase().includes(needle)
    );
  });
  const active = $derived(matches[Math.min(activeIndex, Math.max(0, matches.length - 1))]);
  const activeOptionId = $derived(active ? `${listboxId}-option-${active.item.id}` : undefined);

  async function add(candidate: VisibleItem | undefined) {
    if (!candidate || disabled || submitting) return;
    const lagDays = Number(lag);
    if (!Number.isFinite(lagDays) || lagDays < 0) {
      localError = 'Lag must be a non-negative number.';
      return;
    }
    localError = '';
    submitting = true;
    const applied = await onAdd(candidate.item.id, dependencyType, lagDays);
    submitting = false;
    if (applied) onClose();
  }

  function requestClose() {
    if (!submitting) onClose();
  }

  async function setActiveIndex(index: number) {
    activeIndex = Math.max(0, Math.min(matches.length - 1, index));
    await tick();
    candidateListbox?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }

  function moveActive(direction: -1 | 1) {
    void setActiveIndex(activeIndex + direction);
  }

  function searchKeydown(event: KeyboardEvent) {
    const key = event.key.toLowerCase();
    const isResultShortcut =
      !event.metaKey &&
      !event.altKey &&
      ((event.ctrlKey && (key === 'n' || key === 'p')) ||
        (!event.ctrlKey && (key === 'arrowdown' || key === 'arrowup')));
    if (isResultShortcut && matches.length) {
      moveActive(key === 'n' || key === 'arrowdown' ? 1 : -1);
      event.preventDefault();
      return;
    }
    if (event.key !== 'Enter') return;
    void add(active);
    event.preventDefault();
  }
</script>

<Modal
  title="Add dependency"
  description="Choose a predecessor for “{targetTitle}”. Type to filter, then press Enter to add it."
  size="lg"
  onClose={requestClose}
>
  {#snippet icon()}<GitBranch class="size-4.5" aria-hidden="true" />{/snippet}

  <Field label="Search work items">
    <input
      id="dependency-search"
      type="search"
      value={query}
      autocomplete="off"
      autocapitalize="none"
      autocorrect="off"
      spellcheck={false}
      placeholder="Number or title…"
      class={inputClass}
      oninput={(event) => {
        query = event.currentTarget.value;
        void setActiveIndex(0);
      }}
      aria-controls={listboxId}
      aria-activedescendant={activeOptionId}
      onkeydown={searchKeydown}
    />
  </Field>

  <div
    id={listboxId}
    bind:this={candidateListbox}
    role="listbox"
    aria-label="Dependency candidates"
    class="mt-3 max-h-64 overflow-y-auto rounded-lg border border-border p-1"
  >
    {#if matches.length}
      {#each matches as candidate, index (candidate.item.id)}
        <button
          id={`${listboxId}-option-${candidate.item.id}`}
          type="button"
          role="option"
          tabindex="-1"
          aria-selected={index === activeIndex}
          class={cn(
            'flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm transition-colors',
            index === activeIndex ? 'bg-primary-soft text-accent-foreground' : 'hover:bg-accent'
          )}
          onpointermove={() => void setActiveIndex(index)}
          onclick={() => void add(candidate)}
          disabled={disabled || submitting}
        >
          <span class="w-12 shrink-0 font-mono text-xs text-muted-foreground">{candidate.number}</span>
          <span class="min-w-0 flex-1 truncate">{candidate.item.title}</span>
          {#if index === activeIndex}<span class="text-xs text-muted-foreground">Enter</span>{/if}
        </button>
      {/each}
    {:else}
      <p class="px-3 py-8 text-center text-sm text-muted-foreground">
        {candidates.length ? 'No matching work items.' : 'No eligible predecessors are available.'}
      </p>
    {/if}
  </div>

  <div class="mt-3 grid grid-cols-2 gap-3">
    <Field label="Relationship">
      <select bind:value={dependencyType} class={selectClass}>
        <option value="finish-to-start">Finish to start</option>
        <option value="start-to-start">Start to start</option>
      </select>
    </Field>
    <Field label="Lag days">
      <input type="number" min="0" step="any" bind:value={lag} class={inputClass} />
    </Field>
  </div>

  {#if localError}<p role="alert" class="mt-2 text-sm text-destructive">{localError}</p>{/if}

  {#snippet footer()}
    <Button onclick={requestClose} disabled={submitting}>Cancel</Button>
    <Button variant="primary" onclick={() => void add(active)} disabled={disabled || submitting || !active}>
      <Plus class="size-4" aria-hidden="true" />{submitting ? 'Adding…' : 'Add dependency'}
    </Button>
  {/snippet}
</Modal>
