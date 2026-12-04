<script lang="ts">
  import { FolderKanban } from '@lucide/svelte';

  let {
    prefix,
    title,
    commands
  }: {
    prefix: string;
    title: string;
    commands: { key: string; label: string }[];
  } = $props();
</script>

<section
  aria-label={`${title} keyboard commands`}
  aria-live="polite"
  class="fixed bottom-5 left-1/2 z-50 w-[min(34rem,calc(100vw-2rem))] -translate-x-1/2 rounded-xl border border-border bg-surface p-3 shadow-xl"
>
  <div class="mb-2 flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
    <FolderKanban class="size-4" aria-hidden="true" />
    <span class="kbd">{prefix}</span>
    <span>{title}</span>
    <span class="ml-auto font-normal normal-case">Esc to cancel</span>
  </div>
  <ul class="grid gap-1 sm:grid-cols-2">
    {#each commands as command (command.key)}
      <li class="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm">
        <span class="kbd">{command.key}</span>
        <span>{command.label}</span>
      </li>
    {/each}
  </ul>
</section>
