<script lang="ts">
  import { untrack } from 'svelte';
  import { Copy, FolderPlus } from '@lucide/svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Field from '$lib/components/ui/Field.svelte';
  import Modal from '$lib/components/ui/Modal.svelte';
  import { inputClass } from '$lib/components/ui/styles';

  let {
    mode,
    currentTitle,
    disabled,
    onCreate,
    onCancel
  }: {
    mode: 'create' | 'clone';
    currentTitle: string;
    disabled: boolean;
    onCreate: (title: string, filename: string) => Promise<string | undefined>;
    onCancel: () => void;
  } = $props();

  const initialTitle = untrack(() => (mode === 'clone' ? `${currentTitle} copy` : 'Untitled project'));
  let title = $state(initialTitle);
  let filename = $state(filenameFor(initialTitle));
  let filenameEdited = $state(false);
  let error = $state('');

  function filenameFor(value: string): string {
    const slug = value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return `${slug || 'project'}.json`;
  }

  function updateTitle(value: string) {
    title = value;
    if (!filenameEdited) filename = filenameFor(value);
  }

  async function submit() {
    if (disabled) return;
    const cleanTitle = title.trim();
    let cleanFilename = filename.trim();
    if (!cleanTitle) {
      error = 'A project title is required.';
      return;
    }
    if (!cleanFilename.endsWith('.json')) cleanFilename += '.json';
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(cleanFilename)) {
      error = 'Use a .json filename containing letters, numbers, dots, dashes, or underscores.';
      return;
    }
    filename = cleanFilename;
    error = (await onCreate(cleanTitle, cleanFilename)) ?? '';
  }

  function keydown(event: KeyboardEvent) {
    if (event.key !== 'Enter' || !event.ctrlKey) return;
    event.preventDefault();
    void submit();
  }
</script>

<Modal
  title={mode === 'clone' ? 'Clone project' : 'New project'}
  description={mode === 'clone'
    ? 'Create an independent copy of the current plan with new project and work-item identities.'
    : 'Create an empty project using a Monday–Friday calendar starting today.'}
  onClose={onCancel}
>
  {#snippet icon()}
    {#if mode === 'clone'}<Copy class="size-4.5" aria-hidden="true" />{:else}<FolderPlus
        class="size-4.5"
        aria-hidden="true"
      />{/if}
  {/snippet}

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="space-y-3" onkeydown={keydown}>
    <Field label="Project title">
      <input
        value={title}
        oninput={(event) => updateTitle(event.currentTarget.value)}
        class={inputClass}
        placeholder="Project name"
      />
    </Field>
    <Field label="Filename" hint="Saved in data/. The .json suffix is added automatically.">
      <input
        bind:value={filename}
        oninput={() => (filenameEdited = true)}
        class={inputClass}
        spellcheck="false"
        placeholder="project.json"
      />
    </Field>
    {#if error}
      <p role="alert" class="rounded-lg bg-destructive-soft px-3 py-2 text-xs font-medium text-destructive">{error}</p>
    {/if}
  </div>

  {#snippet footer()}
    <span class="mr-auto text-xs text-muted-foreground"
      ><span class="kbd">Ctrl</span> + <span class="kbd">↵</span> to create</span
    >
    <Button variant="secondary" onclick={onCancel}>Cancel</Button>
    <Button variant="primary" onclick={() => void submit()} {disabled}>
      {mode === 'clone' ? 'Clone project' : 'Create project'}
    </Button>
  {/snippet}
</Modal>
