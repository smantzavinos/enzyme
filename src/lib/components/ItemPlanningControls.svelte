<script lang="ts">
  import { untrack } from 'svelte';
  import { ArrowRight, Plus, Trash2 } from '@lucide/svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Chip from '$lib/components/ui/Chip.svelte';
  import Field from '$lib/components/ui/Field.svelte';
  import { inputClass, selectClass, textareaClass } from '$lib/components/ui/styles';
  import type { WbsCommand } from '$lib/commands';
  import { cn } from '$lib/utils';
  import {
    allItems,
    itemPercentComplete,
    visibleItems,
    type DependencyType,
    type VisibleItem,
    type WbsItem,
    type WbsProject
  } from '$lib/wbs';

  let {
    item,
    project,
    dependencyCandidates,
    disabled,
    onCommand,
    onSelectPredecessor,
    onError,
    class: className
  }: {
    item: WbsItem;
    project: WbsProject;
    dependencyCandidates: VisibleItem[];
    disabled: boolean;
    onCommand: (command: WbsCommand) => void;
    /** Provided by the details sidebar; the editor keeps predecessor text non-navigating. */
    onSelectPredecessor?: (itemId: string) => void;
    onError: (message: string) => void;
    class?: string;
  } = $props();

  let constraintDate = $state(untrack(() => item.constraint?.date ?? ''));
  let savedDeadlineItemId = $state(untrack(() => item.id));
  let savedDeadline = $state(untrack(() => item.deadline ?? ''));
  let deadlineDate = $state(untrack(() => item.deadline ?? ''));
  let savedPercentItemId = $state(untrack(() => item.id));
  let savedPercent = $state(untrack(() => (item.percentComplete === undefined ? '' : String(item.percentComplete))));
  let percentComplete = $state(untrack(() => (item.percentComplete === undefined ? '' : String(item.percentComplete))));
  let savedNotesItemId = $state(untrack(() => item.id));
  let savedNotes = $state(untrack(() => item.notes ?? ''));
  let notes = $state(untrack(() => item.notes ?? ''));
  const notesDirty = $derived(notes !== savedNotes);
  const isGroup = $derived(item.children.length > 0);
  const rolledUpPercent = $derived(itemPercentComplete(item));
  let predecessorId = $state('');
  let dependencyType = $state<DependencyType>('finish-to-start');
  let dependencyLag = $state('0');
  /** Existing predecessors retain their full-project WBS numbers while the outline is filtered or collapsed. */
  const predecessorById = $derived(
    new Map(
      visibleItems(project, new Set(allItems(project).map((entry) => entry.id))).map((entry) => [entry.item.id, entry])
    )
  );
  const predecessors = $derived.by(() =>
    item.dependencies.flatMap((dependency) => {
      const predecessor = predecessorById.get(dependency.predecessorId);
      return predecessor ? [{ dependency, item: predecessor.item, number: predecessor.number }] : [];
    })
  );

  $effect(() => {
    const authoritativeDeadline = item.deadline ?? '';
    if (item.id === savedDeadlineItemId && authoritativeDeadline === savedDeadline) return;
    savedDeadlineItemId = item.id;
    savedDeadline = authoritativeDeadline;
    deadlineDate = authoritativeDeadline;
  });

  $effect(() => {
    const authoritativePercent = item.percentComplete === undefined ? '' : String(item.percentComplete);
    if (item.id === savedPercentItemId && authoritativePercent === savedPercent) return;
    savedPercentItemId = item.id;
    savedPercent = authoritativePercent;
    percentComplete = authoritativePercent;
  });

  $effect(() => {
    const authoritativeNotes = item.notes ?? '';
    if (item.id === savedNotesItemId && authoritativeNotes === savedNotes) return;
    savedNotesItemId = item.id;
    savedNotes = authoritativeNotes;
    notes = authoritativeNotes;
  });

  function saveConstraint(date: string) {
    onCommand(
      date
        ? { type: 'set-item-constraint', targetId: item.id, date }
        : { type: 'clear-item-constraint', targetId: item.id }
    );
  }

  function saveDeadline(date: string) {
    onCommand(
      date ? { type: 'set-item-deadline', targetId: item.id, date } : { type: 'clear-item-deadline', targetId: item.id }
    );
  }

  function savePercent(value: string) {
    if (!value) {
      onCommand({ type: 'clear-item-percent-complete', targetId: item.id });
      return;
    }
    const percent = Number(value);
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      onError('Percent complete must be between 0 and 100.');
      return;
    }
    onCommand({ type: 'set-item-percent-complete', targetId: item.id, percentComplete: percent });
  }

  function saveNotes(value: string) {
    const trimmed = value.trim();
    if (!trimmed) {
      onCommand({ type: 'clear-item-notes', targetId: item.id });
      return;
    }
    if (trimmed.length > 4000) {
      onError('Notes may contain at most 4000 characters.');
      return;
    }
    onCommand({ type: 'set-item-notes', targetId: item.id, notes: trimmed });
  }

  function discardNotes() {
    notes = savedNotes;
  }

  function addDependency() {
    if (!predecessorId) return;
    const lagDays = Number(dependencyLag);
    if (!Number.isFinite(lagDays) || lagDays < 0) {
      onError('Dependency lag must be a non-negative number.');
      return;
    }
    onCommand({ type: 'add-dependency', targetId: item.id, predecessorId, dependencyType, lagDays });
    predecessorId = '';
    dependencyLag = '0';
  }
</script>

<div class={cn('space-y-5', className)}>
  <div>
    <h3 class="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Start constraint</h3>
    <div class="flex items-end gap-2">
      <Field label="Start no earlier than" class="flex-1">
        <input type="date" bind:value={constraintDate} class={inputClass} />
      </Field>
      <Button variant="primary" onclick={() => saveConstraint(constraintDate)} {disabled}>Save constraint</Button>
    </div>
    {#if item.constraint}
      <Button
        variant="link"
        size="sm"
        class="mt-1 px-0"
        onclick={() => {
          constraintDate = '';
          saveConstraint('');
        }}
        {disabled}
      >
        Clear constraint
      </Button>
    {/if}
  </div>

  <div>
    <h3 class="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Deadline</h3>
    <div class="flex items-end gap-2">
      <Field label="Deadline" class="flex-1">
        <input type="date" bind:value={deadlineDate} class={inputClass} />
      </Field>
      <Button variant="primary" onclick={() => saveDeadline(deadlineDate)} {disabled}>Save deadline</Button>
    </div>
    <p class="mt-1 text-xs leading-relaxed text-muted-foreground">
      A deadline is a planning target only; it does not delay or otherwise change the schedule.
    </p>
    {#if item.deadline}
      <Button variant="link" size="sm" class="mt-1 px-0" onclick={() => saveDeadline('')} {disabled}>
        Clear deadline
      </Button>
    {/if}
  </div>

  <div>
    <h3 class="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Progress</h3>
    {#if isGroup}
      <p class="rounded-lg border border-dashed border-border px-3 py-2.5 text-xs text-muted-foreground">
        Groups show rolled-up progress ({Math.round(rolledUpPercent)}%) from descendant effort. Edit leaf tasks to
        change completion.
      </p>
    {:else}
      <div class="flex items-end gap-2">
        <Field label="Percent complete" class="flex-1">
          <input type="number" min="0" max="100" step="any" bind:value={percentComplete} class={inputClass} />
        </Field>
        <Button variant="primary" onclick={() => savePercent(percentComplete)} {disabled}>Save progress</Button>
      </div>
      <p class="mt-1 text-xs leading-relaxed text-muted-foreground">
        0% is not started, 1–99% is in progress, and 100% is done. Clearing the field treats the item as 0%.
      </p>
      {#if item.percentComplete !== undefined}
        <Button variant="link" size="sm" class="mt-1 px-0" onclick={() => savePercent('')} {disabled}>
          Clear progress
        </Button>
      {/if}
    {/if}
  </div>

  <div>
    <h3 class="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Notes</h3>
    <Field label="Description">
      <textarea bind:value={notes} rows="5" maxlength="4000" class={textareaClass}></textarea>
    </Field>
    <p class="mt-1 text-xs leading-relaxed text-muted-foreground">
      Notes are stored on this item only. They do not roll up from children.
    </p>
    <div class="mt-2 flex flex-wrap items-center gap-2">
      <Button variant="primary" onclick={() => saveNotes(notes)} disabled={disabled || !notesDirty}>Save notes</Button>
      {#if notesDirty}
        <Button variant="secondary" onclick={discardNotes} {disabled}>Discard</Button>
      {/if}
      {#if item.notes && !notesDirty}
        <Button variant="link" size="sm" class="px-0" onclick={() => saveNotes('')} {disabled}>Clear notes</Button>
      {/if}
    </div>
  </div>

  <div>
    <h3 class="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Predecessors</h3>
    {#if item.dependencies.length}
      <ul aria-label="Predecessors" class="mb-3 space-y-1.5">
        {#each predecessors as predecessor (predecessor.dependency.predecessorId)}
          <li class="flex items-center gap-2 rounded-lg border border-border bg-surface-muted/60 px-2.5 py-1.5">
            <ArrowRight class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            {#if onSelectPredecessor}
              <button
                type="button"
                class="min-w-0 flex-1 truncate rounded-sm text-left text-sm hover:text-primary focus-visible:outline-ring"
                aria-label="Select predecessor {predecessor.number} {predecessor.item.title} in outline"
                onclick={() => onSelectPredecessor(predecessor.item.id)}
              >
                <span class="font-mono text-xs text-muted-foreground tabular-nums">{predecessor.number}</span>
                <span class="ml-1.5">{predecessor.item.title}</span>
              </button>
            {:else}
              <span class="min-w-0 flex-1 truncate text-sm">
                <span class="font-mono text-xs text-muted-foreground tabular-nums">{predecessor.number}</span>
                <span class="ml-1.5">{predecessor.item.title}</span>
              </span>
            {/if}
            <Chip tone={predecessor.dependency.type === 'finish-to-start' ? 'neutral' : 'info'}>
              {predecessor.dependency.type === 'finish-to-start' ? 'FS' : 'SS'}{predecessor.dependency.lagDays
                ? ` +${predecessor.dependency.lagDays}d`
                : ''}
            </Chip>
            <Button
              size="icon"
              variant="ghost"
              class="size-7"
              aria-label="Remove dependency on {predecessor.item.title}"
              onclick={() =>
                onCommand({
                  type: 'remove-dependency',
                  targetId: item.id,
                  predecessorId: predecessor.dependency.predecessorId
                })}
              {disabled}
            >
              <Trash2 class="size-3.5" aria-hidden="true" />
            </Button>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="mb-3 rounded-lg border border-dashed border-border px-3 py-2.5 text-xs text-muted-foreground">
        No predecessors. This item starts as soon as its constraint and calendar allow.
      </p>
    {/if}

    <div class="grid grid-cols-2 gap-2">
      <Field label="Predecessor" class="col-span-2">
        <select bind:value={predecessorId} class={selectClass}>
          <option value="">Select an item</option>
          {#each dependencyCandidates as candidate (candidate.item.id)}
            <option value={candidate.item.id}>{candidate.number} {candidate.item.title}</option>
          {/each}
        </select>
      </Field>
      <Field label="Relationship">
        <select bind:value={dependencyType} class={selectClass}>
          <option value="finish-to-start">Finish to start</option>
          <option value="start-to-start">Start to start</option>
        </select>
      </Field>
      <Field label="Lag days">
        <input type="number" min="0" step="any" bind:value={dependencyLag} class={inputClass} />
      </Field>
      <Button class="col-span-2" onclick={addDependency} disabled={disabled || !predecessorId}>
        <Plus class="size-3.5" aria-hidden="true" />Add dependency
      </Button>
    </div>
  </div>
</div>
