<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- Jira URLs are validated and constructed by the server. */
  import { CheckCircle2, Circle, ChevronRight, ExternalLink } from '@lucide/svelte';
  import type { JiraSubtaskSummary } from '$lib/jira';

  let {
    subtasks,
    label = 'Subtasks'
  }: {
    subtasks: JiraSubtaskSummary;
    label?: string;
  } = $props();
</script>

<details class="group mt-3 border-t border-border pt-2">
  <summary
    class="flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-foreground focus-visible:outline-ring"
  >
    <ChevronRight class="size-3.5 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />
    {label}: {subtasks.complete} of {subtasks.total} complete
  </summary>
  {#if subtasks.items.length}
    <ul class="mt-2 space-y-1.5 pl-5">
      {#each subtasks.items as subtask (subtask.key)}
        <li class="flex items-start gap-2 text-xs">
          {#if subtask.complete}
            <CheckCircle2 class="mt-0.5 size-3.5 shrink-0 text-success" aria-label="Complete" />
          {:else}
            <Circle class="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-label="Incomplete" />
          {/if}
          <span class="min-w-0 flex-1">
            <span class="flex flex-wrap items-baseline gap-x-1.5">
              <a
                class="inline-flex items-center gap-0.5 font-semibold text-primary hover:underline"
                href={subtask.url}
                target="_blank"
                rel="noreferrer"
              >
                {subtask.key}<ExternalLink class="size-2.5" aria-hidden="true" />
              </a>
              {#if subtask.parentKey}<span class="text-muted-foreground">in {subtask.parentKey}</span>{/if}
              <span class="text-muted-foreground">{subtask.status}</span>
            </span>
            <span class="mt-0.5 block leading-snug">{subtask.summary}</span>
          </span>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="mt-2 pl-5 text-xs text-muted-foreground">No subtasks</p>
  {/if}
</details>
