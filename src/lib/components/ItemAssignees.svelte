<script lang="ts">
  import { Plus, UserRound, X } from '@lucide/svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Chip from '$lib/components/ui/Chip.svelte';
  import Field from '$lib/components/ui/Field.svelte';
  import { inputClass, selectClass } from '$lib/components/ui/styles';
  import { itemAssignees, type Person, type WbsItem, type WbsProject } from '$lib/wbs';

  let {
    item,
    project,
    disabled,
    onAssign,
    onCreate,
    onError
  }: {
    item: WbsItem;
    project: WbsProject;
    disabled: boolean;
    onAssign: (assigneeIds: string[]) => void;
    onCreate: (name: string) => void;
    onError: (message: string) => void;
  } = $props();

  let draft = $state('');
  let selectedPersonId = $state('');

  const assigned = $derived(itemAssignees(project.people ?? [], item));
  const assignedIds = $derived(new Set(assigned.map((person) => person.id)));
  const available = $derived((project.people ?? []).filter((person) => !assignedIds.has(person.id)));

  function addExisting() {
    if (!selectedPersonId) return;
    if (assignedIds.size >= 20) {
      onError('An item may have at most 20 assignees.');
      return;
    }
    onAssign([...assignedIds, selectedPersonId]);
    selectedPersonId = '';
  }

  function addNew() {
    const name = draft.trim();
    if (!name) return;
    if (name.length > 80) {
      onError('Person names may contain at most 80 characters.');
      return;
    }
    if (assignedIds.size >= 20) {
      onError('An item may have at most 20 assignees.');
      return;
    }
    onCreate(name);
    draft = '';
  }

  function remove(person: Person) {
    onAssign(assigned.filter((entry) => entry.id !== person.id).map((entry) => entry.id));
  }
</script>

<div>
  <h3 class="mb-2 flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
    <UserRound class="size-3.5" aria-hidden="true" />Assignees
  </h3>
  {#if assigned.length}
    <ul aria-label="Item assignees" class="mb-3 flex flex-wrap gap-1.5">
      {#each assigned as person (person.id)}
        <li>
          <Chip tone="info" class="pr-1">
            {person.name}
            <button
              type="button"
              class="rounded-full p-0.5 hover:bg-surface/70 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
              aria-label="Unassign {person.name}"
              onclick={() => remove(person)}
              {disabled}
            >
              <X class="size-3" aria-hidden="true" />
            </button>
          </Chip>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="mb-2 text-xs text-muted-foreground">No one assigned. Groups and tasks keep their own lists.</p>
  {/if}

  {#if available.length}
    <form
      class="mb-3 flex items-end gap-2"
      onsubmit={(event) => {
        event.preventDefault();
        addExisting();
      }}
    >
      <Field label="Existing person" class="min-w-0 flex-1">
        <select bind:value={selectedPersonId} class={selectClass} {disabled}>
          <option value="">Select…</option>
          {#each available as person (person.id)}
            <option value={person.id}>{person.name}</option>
          {/each}
        </select>
      </Field>
      <Button type="submit" size="sm" disabled={disabled || !selectedPersonId}>Assign</Button>
    </form>
  {/if}

  <form
    class="flex items-end gap-2"
    onsubmit={(event) => {
      event.preventDefault();
      addNew();
    }}
  >
    <Field label="New person" class="min-w-0 flex-1" hint="Adds them to the project roster.">
      <input bind:value={draft} maxlength="80" autocomplete="off" class={inputClass} {disabled} />
    </Field>
    <Button type="submit" size="sm" variant="primary" disabled={disabled || !draft.trim()}>
      <Plus class="size-3.5" aria-hidden="true" />Add person
    </Button>
  </form>
</div>
