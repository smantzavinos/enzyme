<script lang="ts">
  import { untrack } from 'svelte';
  import { StickyNote } from '@lucide/svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Field from '$lib/components/ui/Field.svelte';
  import Modal from '$lib/components/ui/Modal.svelte';
  import { textareaClass } from '$lib/components/ui/styles';

  let {
    targetTitle,
    initialNotes,
    disabled,
    onSave,
    onClose
  }: {
    targetTitle: string;
    initialNotes: string;
    disabled: boolean;
    onSave: (notes: string) => Promise<boolean>;
    onClose: () => void;
  } = $props();

  let notes = $state(untrack(() => initialNotes));
  let localError = $state('');
  let submitting = $state(false);
  const dirty = $derived(notes !== initialNotes);

  function requestClose() {
    if (!submitting) onClose();
  }

  async function save(value: string) {
    if (disabled || submitting) return;
    const trimmed = value.trim();
    if (trimmed.length > 4000) {
      localError = 'Notes may contain at most 4000 characters.';
      return;
    }
    if (trimmed === initialNotes) {
      onClose();
      return;
    }
    submitting = true;
    localError = '';
    const applied = await onSave(trimmed);
    submitting = false;
    if (applied) onClose();
  }

  function discard() {
    notes = initialNotes;
    localError = '';
  }

  function keydown(event: KeyboardEvent) {
    if (event.key !== 'Enter' || !event.ctrlKey) return;
    event.preventDefault();
    void save(notes);
  }
</script>

<Modal
  title="Edit notes"
  description="Notes for “{targetTitle}”. Ctrl+Enter saves. Closing without saving discards the draft."
  size="lg"
  onClose={requestClose}
>
  {#snippet icon()}<StickyNote class="size-4.5" aria-hidden="true" />{/snippet}

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="space-y-2" onkeydown={keydown}>
    <Field label="Description">
      <textarea id="notes-editor" bind:value={notes} rows="8" maxlength="4000" class={textareaClass}></textarea>
    </Field>
    {#if localError}
      <p class="text-sm text-destructive">{localError}</p>
    {/if}
  </div>

  {#snippet footer()}
    {#if dirty}
      <Button onclick={discard} disabled={submitting}>Discard</Button>
    {/if}
    {#if initialNotes && !dirty}
      <Button variant="link" class="mr-auto px-0" onclick={() => void save('')} disabled={disabled || submitting}>
        Clear notes
      </Button>
    {/if}
    <Button onclick={requestClose} disabled={submitting}>Cancel</Button>
    <Button variant="primary" onclick={() => void save(notes)} disabled={disabled || submitting || !dirty}>
      {submitting ? 'Saving…' : 'Save notes'}
    </Button>
  {/snippet}
</Modal>
