<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { UserRound, Check, Plus } from '@lucide/svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Field from '$lib/components/ui/Field.svelte';
  import Modal from '$lib/components/ui/Modal.svelte';
  import { inputClass } from '$lib/components/ui/styles';
  import { cn } from '$lib/utils';
  import type { Person } from '$lib/wbs';

  const MAX_ASSIGNEES = 20;

  let {
    targetTitle,
    people,
    initialAssigneeIds,
    disabled,
    onSave,
    onCreate,
    onClose
  }: {
    targetTitle: string;
    people: Person[];
    initialAssigneeIds: string[];
    disabled: boolean;
    onSave: (assigneeIds: string[]) => Promise<boolean>;
    onCreate: (name: string) => Promise<string | undefined>;
    onClose: () => void;
  } = $props();

  const listboxId = $props.id();
  let query = $state('');
  let activeIndex = $state(0);
  let candidateListbox = $state<HTMLElement>();
  let localError = $state('');
  let submitting = $state(false);
  let newName = $state('');
  let createdPeople = $state<Person[]>([]);
  let selectedIds = $state(untrack(() => new Set(initialAssigneeIds)));

  const roster = $derived(
    [...people, ...createdPeople.filter((person) => !people.some((entry) => entry.id === person.id))].sort(
      (left, right) => left.name.localeCompare(right.name)
    )
  );
  const matches = $derived.by(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return roster;
    return roster.filter((person) => person.name.toLocaleLowerCase().includes(needle));
  });
  const active = $derived(matches[Math.min(activeIndex, Math.max(0, matches.length - 1))]);
  const activeOptionId = $derived(active ? `${listboxId}-option-${active.id}` : undefined);
  const selectedList = $derived(roster.filter((person) => selectedIds.has(person.id)));
  const dirty = $derived.by(() => {
    if (selectedIds.size !== initialAssigneeIds.length) return true;
    return initialAssigneeIds.some((id) => !selectedIds.has(id));
  });

  function requestClose() {
    if (!submitting) onClose();
  }

  async function setActiveIndex(index: number) {
    activeIndex = Math.max(0, Math.min(matches.length - 1, index));
    await tick();
    candidateListbox?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }

  function toggle(person: Person | undefined) {
    if (!person || disabled || submitting) return;
    const next = new Set(selectedIds);
    if (next.has(person.id)) next.delete(person.id);
    else {
      if (next.size >= MAX_ASSIGNEES) {
        localError = 'An item may have at most 20 assignees.';
        return;
      }
      next.add(person.id);
    }
    selectedIds = next;
    localError = '';
  }

  async function save() {
    if (disabled || submitting || !dirty) return;
    submitting = true;
    localError = '';
    const applied = await onSave([...selectedIds]);
    submitting = false;
    if (applied) onClose();
  }

  async function createNew() {
    const name = newName.trim();
    if (!name || disabled || submitting) return;
    if (name.length > 80) {
      localError = 'Person names may contain at most 80 characters.';
      return;
    }
    if (selectedIds.size >= MAX_ASSIGNEES) {
      localError = 'An item may have at most 20 assignees.';
      return;
    }
    submitting = true;
    localError = '';
    const createdId = await onCreate(name);
    submitting = false;
    if (!createdId) return;
    createdPeople = [...createdPeople, { id: createdId, name }];
    newName = '';
    const next = new Set(selectedIds);
    next.add(createdId);
    selectedIds = next;
  }

  function searchKeydown(event: KeyboardEvent) {
    const key = event.key.toLowerCase();
    const isResultShortcut =
      !event.metaKey &&
      !event.altKey &&
      ((event.ctrlKey && (key === 'n' || key === 'p')) ||
        (!event.ctrlKey && (key === 'arrowdown' || key === 'arrowup')));
    if (isResultShortcut && matches.length) {
      void setActiveIndex(activeIndex + (key === 'n' || key === 'arrowdown' ? 1 : -1));
      event.preventDefault();
      return;
    }
    if (event.key === ' ' && active) {
      toggle(active);
      event.preventDefault();
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void save();
  }
</script>

<Modal
  title="Assign people"
  description="Search the roster and Space-toggle who owns “{targetTitle}”. Enter saves the selection."
  size="lg"
  onClose={requestClose}
>
  {#snippet icon()}<UserRound class="size-4.5" aria-hidden="true" />{/snippet}

  {#if selectedList.length}
    <p class="mb-3 text-xs text-muted-foreground">
      Assigned: {selectedList.map((person) => person.name).join(', ')}
    </p>
  {:else}
    <p class="mb-3 text-xs text-muted-foreground">No one assigned yet.</p>
  {/if}

  <Field label="Search people">
    <input
      id="assignee-search"
      type="search"
      value={query}
      autocomplete="off"
      autocapitalize="none"
      autocorrect="off"
      spellcheck={false}
      placeholder="Name…"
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
    aria-multiselectable="true"
    aria-label="People"
    class="mt-3 max-h-64 overflow-y-auto rounded-lg border border-border p-1"
  >
    {#if matches.length}
      {#each matches as person, index (person.id)}
        {@const assigned = selectedIds.has(person.id)}
        <button
          id={`${listboxId}-option-${person.id}`}
          type="button"
          role="option"
          tabindex="-1"
          aria-selected={index === activeIndex}
          aria-checked={assigned}
          class={cn(
            'flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm transition-colors',
            index === activeIndex ? 'bg-primary-soft text-accent-foreground' : 'hover:bg-accent'
          )}
          onpointermove={() => void setActiveIndex(index)}
          onclick={() => toggle(person)}
          disabled={disabled || submitting}
        >
          <span
            class={cn(
              'flex size-4 shrink-0 items-center justify-center rounded-sm border',
              assigned ? 'border-primary bg-primary text-primary-foreground' : 'border-border-strong'
            )}
            aria-hidden="true"
          >
            {#if assigned}<Check class="size-3" />{/if}
          </span>
          <span class="min-w-0 flex-1 truncate">{person.name}</span>
        </button>
      {/each}
    {:else}
      <p class="px-3 py-8 text-center text-sm text-muted-foreground">
        {people.length ? 'No matching people.' : 'The project has no people yet. Add someone below.'}
      </p>
    {/if}
  </div>
  {#if localError}
    <p class="mt-2 text-sm text-destructive">{localError}</p>
  {/if}

  <form
    class="mt-4 flex items-end gap-2"
    onsubmit={(event) => {
      event.preventDefault();
      void createNew();
    }}
  >
    <Field label="New person" class="min-w-0 flex-1" hint="Adds them to the project roster and this draft.">
      <input
        bind:value={newName}
        maxlength="80"
        autocomplete="off"
        class={inputClass}
        disabled={disabled || submitting}
      />
    </Field>
    <Button type="submit" size="sm" variant="secondary" disabled={disabled || submitting || !newName.trim()}>
      <Plus class="size-3.5" aria-hidden="true" />Add person
    </Button>
  </form>

  {#snippet footer()}
    <Button onclick={requestClose} disabled={submitting}>Cancel</Button>
    <Button variant="primary" onclick={() => void save()} disabled={disabled || submitting || !dirty}>
      {submitting ? 'Saving…' : 'Save assignees'}
    </Button>
  {/snippet}
</Modal>
