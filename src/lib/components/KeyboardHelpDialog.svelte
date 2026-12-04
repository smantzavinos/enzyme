<script lang="ts">
  import { Keyboard } from '@lucide/svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Modal from '$lib/components/ui/Modal.svelte';

  let { onClose, readOnly = false }: { onClose: () => void; readOnly?: boolean } = $props();

  const allGroups: { title: string; shortcuts: { keys: string[]; description: string }[] }[] = [
    {
      title: 'Navigate',
      shortcuts: [
        { keys: ['j', '↓'], description: 'Move down' },
        { keys: ['k', '↑'], description: 'Move up' },
        { keys: ['Ctrl+e'], description: 'Scroll viewport down one row' },
        { keys: ['Ctrl+y'], description: 'Scroll viewport up one row' },
        { keys: ['Ctrl+d'], description: 'Scroll and select down half a page' },
        { keys: ['Ctrl+u'], description: 'Scroll and select up half a page' },
        { keys: ['/'], description: 'Focus title search' },
        { keys: ['Space'], description: 'Select or clear the matching row' },
        { keys: ['Esc'], description: 'Clear title search and return to the tree' },
        { keys: ['h', '←'], description: 'Collapse or go to parent' },
        { keys: ['l', '→'], description: 'Expand or go to first child' },
        { keys: ['H'], description: 'Collapse the selected subtree' },
        { keys: ['L'], description: 'Expand the selected subtree' }
      ]
    },
    {
      title: 'Edit',
      shortcuts: [
        { keys: ['e', '↵'], description: 'Edit the selected item' },
        { keys: ['o'], description: 'Add a sibling below' },
        { keys: ['O'], description: 'Add a child' },
        { keys: ['d'], description: 'Search and add a dependency' },
        { keys: ['m'], description: 'Search and reparent the selected subtree' },
        { keys: ['n'], description: 'Edit notes for the selected item' },
        { keys: ['a'], description: 'Search and assign people' },
        { keys: ['Ctrl+n', 'Ctrl+p'], description: 'Next/previous search result' },
        { keys: ['x'], description: 'Delete the subtree' }
      ]
    },
    {
      title: 'Restructure',
      shortcuts: [
        { keys: ['Alt+j', 'Alt+↓'], description: 'Move down among siblings' },
        { keys: ['Alt+k', 'Alt+↑'], description: 'Move up among siblings' },
        { keys: ['Alt+l', 'Alt+→'], description: 'Indent under previous sibling' },
        { keys: ['Alt+h', 'Alt+←'], description: 'Outdent one level' },
        { keys: ['m'], description: 'Move under a searched parent' }
      ]
    },
    {
      title: 'Timeline',
      shortcuts: [
        { keys: ['+'], description: 'Zoom in (quarter → month → week → day)' },
        { keys: ['-'], description: 'Zoom out' }
      ]
    },
    {
      title: 'Layout',
      shortcuts: [{ keys: ['\\'], description: 'Show or hide the details sidebar' }]
    },
    {
      title: 'Project',
      shortcuts: [
        { keys: ['p', 'n'], description: 'Create a new project' },
        { keys: ['p', 'd'], description: 'Duplicate the current project' },
        { keys: ['p', 'c'], description: 'Open project calendar' },
        { keys: ['p', 's'], description: 'Focus project selector' },
        { keys: ['p', 'r'], description: 'Reload project' }
      ]
    },
    {
      title: 'General',
      shortcuts: [
        { keys: ['?'], description: 'Show this help' },
        { keys: ['p', '?'], description: 'Show help from project menu' },
        { keys: ['Esc'], description: 'Close dialogs and cancel edits' }
      ]
    }
  ];
  const groups = $derived(
    readOnly
      ? allGroups
          .filter((group) => group.title !== 'Edit' && group.title !== 'Restructure')
          .map((group) => ({
            ...group,
            shortcuts: group.shortcuts
              .filter(
                (shortcut) =>
                  !shortcut.keys.includes('Space') && (group.title !== 'Project' || shortcut.keys.includes('c'))
              )
              .map((shortcut) =>
                shortcut.description === 'Close dialogs and cancel edits'
                  ? { ...shortcut, description: 'Close dialogs' }
                  : shortcut
              )
          }))
      : allGroups
  );
</script>

<Modal
  title="Keyboard commands"
  description={readOnly
    ? 'Navigate this read-only plan. Project data cannot be changed.'
    : 'Enzyme is keyboard-first. Every structural change is a server command.'}
  size="lg"
  {onClose}
>
  {#snippet icon()}<Keyboard class="size-4.5" aria-hidden="true" />{/snippet}

  <div class="grid gap-5 sm:grid-cols-2">
    {#each groups as group (group.title)}
      <section>
        <h3 class="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{group.title}</h3>
        <ul class="space-y-1.5">
          {#each group.shortcuts as shortcut (shortcut.description)}
            <li class="flex items-center gap-2 text-sm">
              <span class="flex w-28 shrink-0 gap-1">
                {#each shortcut.keys as key (key)}<span class="kbd">{key}</span>{/each}
              </span>
              <span class="text-muted-foreground">{shortcut.description}</span>
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  </div>

  {#snippet footer()}
    <Button id="close-help" variant="primary" onclick={onClose}>Close</Button>
  {/snippet}
</Modal>
