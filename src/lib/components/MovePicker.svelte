<script lang="ts">
  import { tick } from 'svelte';
  import { FolderInput, CornerDownRight } from '@lucide/svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Field from '$lib/components/ui/Field.svelte';
  import Modal from '$lib/components/ui/Modal.svelte';
  import { inputClass } from '$lib/components/ui/styles';
  import { cn } from '$lib/utils';

  export type MoveParentCandidate = {
    parentId: string | null;
    number: string;
    title: string;
  };

  let {
    targetTitle,
    candidates,
    disabled,
    onMove,
    onClose
  }: {
    targetTitle: string;
    candidates: MoveParentCandidate[];
    disabled: boolean;
    onMove: (parentId: string | null) => Promise<boolean>;
    onClose: () => void;
  } = $props();

  const listboxId = $props.id();
  let query = $state('');
  let activeIndex = $state(0);
  let candidateListbox = $state<HTMLElement>();
  let submitting = $state(false);

  const matches = $derived.by(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return candidates;
    return candidates.filter((candidate) =>
      `${candidate.number} ${candidate.title}`.toLocaleLowerCase().includes(needle)
    );
  });
  const active = $derived(matches[Math.min(activeIndex, Math.max(0, matches.length - 1))]);
  const activeOptionId = $derived(active ? `${listboxId}-option-${active.parentId ?? 'root'}` : undefined);

  async function moveTo(candidate: MoveParentCandidate | undefined) {
    if (!candidate || disabled || submitting) return;
    submitting = true;
    const applied = await onMove(candidate.parentId);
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
    void moveTo(active);
    event.preventDefault();
  }
</script>

<Modal
  title="Move subtree"
  description="Choose a new parent for “{targetTitle}”. Type to filter, then press Enter to append it as the last child."
  size="lg"
  onClose={requestClose}
>
  {#snippet icon()}<FolderInput class="size-4.5" aria-hidden="true" />{/snippet}

  <Field label="Search work items">
    <input
      id="move-search"
      type="search"
      value={query}
      autocomplete="off"
      autocapitalize="none"
      autocorrect="off"
      spellcheck={false}
      placeholder="Number, title, or project root…"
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
    aria-label="Move destinations"
    class="mt-3 max-h-64 overflow-y-auto rounded-lg border border-border p-1"
  >
    {#if matches.length}
      {#each matches as candidate, index (`${candidate.parentId ?? 'root'}`)}
        <button
          id={`${listboxId}-option-${candidate.parentId ?? 'root'}`}
          type="button"
          role="option"
          tabindex="-1"
          aria-selected={index === activeIndex}
          class={cn(
            'flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm transition-colors',
            index === activeIndex ? 'bg-primary-soft text-accent-foreground' : 'hover:bg-accent'
          )}
          onpointermove={() => void setActiveIndex(index)}
          onclick={() => void moveTo(candidate)}
          disabled={disabled || submitting}
        >
          <span class="w-12 shrink-0 font-mono text-xs text-muted-foreground">{candidate.number || '—'}</span>
          <span class="min-w-0 flex-1 truncate">{candidate.title}</span>
          {#if index === activeIndex}<span class="text-xs text-muted-foreground">Enter</span>{/if}
        </button>
      {/each}
    {:else}
      <p class="px-3 py-8 text-center text-sm text-muted-foreground">
        {candidates.length ? 'No matching destinations.' : 'No eligible parents are available.'}
      </p>
    {/if}
  </div>

  {#snippet footer()}
    <Button onclick={requestClose} disabled={submitting}>Cancel</Button>
    <Button variant="primary" onclick={() => void moveTo(active)} disabled={disabled || submitting || !active}>
      <CornerDownRight class="size-4" aria-hidden="true" />{submitting ? 'Moving…' : 'Move here'}
    </Button>
  {/snippet}
</Modal>
