<script lang="ts">
  import { untrack } from 'svelte';
  import { PencilLine } from '@lucide/svelte';
  import ItemPlanningControls from '$lib/components/ItemPlanningControls.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Field from '$lib/components/ui/Field.svelte';
  import Modal from '$lib/components/ui/Modal.svelte';
  import { inputClass } from '$lib/components/ui/styles';
  import type { WbsCommand } from '$lib/commands';
  import type { VisibleItem, WbsItem, WbsProject } from '$lib/wbs';

  type EditorMode = 'edit' | 'sibling' | 'child' | 'first';
  type EditorDraft = { title: string; durationDays: number };

  let {
    mode,
    parentTitle,
    initialTitle,
    initialDuration,
    item,
    project,
    dependencyCandidates,
    disabled,
    onSave,
    onCommand,
    onError,
    onCancel
  }: {
    mode: EditorMode;
    /** Context shown for creation modes, e.g. the sibling or parent title. */
    parentTitle?: string;
    initialTitle: string;
    initialDuration: string;
    item?: WbsItem;
    project: WbsProject;
    dependencyCandidates: VisibleItem[];
    disabled: boolean;
    onSave: (draft: EditorDraft) => void;
    onCommand: (command: WbsCommand) => void;
    onError: (message: string) => void;
    onCancel: () => void;
  } = $props();

  let title = $state(untrack(() => initialTitle));
  let duration = $state(untrack(() => initialDuration));
  let error = $state('');

  const description = $derived.by(() => {
    if (mode === 'edit') return 'Edit its title, duration, constraint, deadline, and predecessors.';
    if (mode === 'first') return 'The first item of this project.';
    if (!parentTitle) return mode === 'sibling' ? 'Added as a sibling.' : 'Added as a child.';
    return mode === 'sibling' ? `Added after “${parentTitle}”.` : `Added inside “${parentTitle}”.`;
  });

  function save() {
    if (disabled) return;
    const cleanTitle = title.trim();
    const durationDays = duration === '' ? 1 : Number(duration);
    if (!cleanTitle) {
      error = 'A title is required.';
      return;
    }
    if (!Number.isFinite(durationDays) || durationDays < 0) {
      error = 'Duration must be a non-negative number.';
      return;
    }
    onSave({ title: cleanTitle, durationDays });
  }

  function keydown(event: KeyboardEvent) {
    if (event.key !== 'Enter' || !event.ctrlKey) return;
    event.preventDefault();
    save();
  }
</script>

<Modal
  title={mode === 'edit' ? 'Edit work item' : 'New work item'}
  {description}
  size={mode === 'edit' ? 'lg' : 'md'}
  onClose={onCancel}
>
  {#snippet icon()}<PencilLine class="size-4.5" aria-hidden="true" />{/snippet}

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="space-y-3" onkeydown={keydown}>
    <Field label="Title">
      <input id="title-editor" bind:value={title} class={inputClass} placeholder="Describe the work" />
    </Field>
    <Field label="Duration days" hint="Working days. Use 0 for a milestone; groups roll up from their children.">
      <input type="number" min="0" step="any" bind:value={duration} class={inputClass} />
    </Field>
    {#if error}
      <p role="alert" class="rounded-lg bg-destructive-soft px-3 py-2 text-xs font-medium text-destructive">{error}</p>
    {/if}

    {#if mode === 'edit' && item}
      <ItemPlanningControls
        {item}
        {project}
        {dependencyCandidates}
        {disabled}
        {onCommand}
        {onError}
        class="border-t border-border pt-4"
      />
    {/if}
  </div>

  {#snippet footer()}
    <span class="mr-auto text-xs text-muted-foreground">
      <span class="kbd">Ctrl</span> + <span class="kbd">↵</span> to save
    </span>
    <Button variant="secondary" onclick={onCancel}>Cancel</Button>
    <Button variant="primary" onclick={save} {disabled}>Save</Button>
  {/snippet}
</Modal>
