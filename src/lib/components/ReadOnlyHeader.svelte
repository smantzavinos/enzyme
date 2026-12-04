<script lang="ts">
  import { Command, Moon, Sun, Workflow } from '@lucide/svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import { theme } from '$lib/theme.svelte';
  import type { ExportMetadata } from '$lib/export-snapshot';

  let {
    projectTitle,
    onShowHelp,
    metadata
  }: { projectTitle: string; onShowHelp: () => void; metadata?: ExportMetadata } = $props();
</script>

<header class="flex flex-wrap items-center gap-3 border-b border-border bg-surface px-5 py-3">
  <Workflow class="size-5 text-primary" aria-hidden="true" />
  <div class="min-w-0 flex-1">
    <h1 class="text-sm font-semibold">{projectTitle}</h1>
    <p class="text-xs text-muted-foreground">Read-only plan · Jira details and sprint data are not included</p>
    {#if metadata}
      <p class="mt-1 text-xs text-muted-foreground">
        Snapshot exported <time datetime={metadata.exportedAt}>{metadata.exportedAt}</time>
      </p>
      <details class="mt-1 text-xs text-muted-foreground">
        <summary class="cursor-pointer">Snapshot information</summary>
        <p class="mt-1 break-all font-mono">Revision: {metadata.revision}</p>
        <p>Viewer {metadata.viewerVersion} · Format {metadata.formatVersion}</p>
      </details>
    {/if}
  </div>
  <Button size="icon" variant="ghost" aria-label="Keyboard commands" onclick={onShowHelp}>
    <Command class="size-4" aria-hidden="true" />
  </Button>
  <Button
    size="icon"
    variant="ghost"
    aria-label={theme.dark ? 'Switch to light theme' : 'Switch to dark theme'}
    onclick={() => theme.toggle()}
  >
    {#if theme.dark}<Sun class="size-4" aria-hidden="true" />{:else}<Moon class="size-4" aria-hidden="true" />{/if}
  </Button>
</header>
