<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- Jira browse URLs are constructed by the server. */
  import { JIRA_ISSUE_TYPE_FILTERS, type JiraIssueTypeFilter, type JiraSprintIssue } from '$lib/jira';
  import { cn } from '$lib/utils';

  let {
    sprintName,
    issues,
    selectedTypes,
    loading,
    error,
    onChangeTypes
  }: {
    sprintName: string;
    issues: JiraSprintIssue[];
    selectedTypes: JiraIssueTypeFilter[];
    loading: boolean;
    error: string;
    onChangeTypes: (types: JiraIssueTypeFilter[]) => void;
  } = $props();

  const selected = $derived(new Set(selectedTypes));
  const labels: Record<JiraIssueTypeFilter, string> = {
    epic: 'Epic',
    story: 'Story',
    task: 'Task',
    bug: 'Bug'
  };

  function toggle(type: JiraIssueTypeFilter, checked: boolean) {
    if (checked) {
      if (selected.has(type)) return;
      onChangeTypes([...selectedTypes, type]);
      return;
    }
    onChangeTypes(selectedTypes.filter((entry) => entry !== type));
  }
</script>

<section class="rounded-xl border border-border bg-surface p-3 shadow-xs" aria-label="Unlinked Jira issues">
  <div class="flex flex-wrap items-center gap-2">
    <h2 class="text-xs font-semibold tracking-wide text-foreground">
      Unlinked in {sprintName}
      {#if !loading && !error}
        <span class="font-medium text-muted-foreground">({issues.length})</span>
      {/if}
    </h2>
    <fieldset class="ml-auto flex flex-wrap items-center gap-1">
      <legend class="sr-only">Filter unlinked issues by type</legend>
      {#each JIRA_ISSUE_TYPE_FILTERS as type (type)}
        <label
          class={cn(
            'cursor-pointer rounded-full border px-2 py-0.5 text-[0.7rem] font-medium tracking-wide',
            selected.has(type)
              ? 'border-primary bg-primary-soft text-accent-foreground'
              : 'border-border text-muted-foreground hover:bg-accent'
          )}
        >
          <input
            type="checkbox"
            class="sr-only"
            checked={selected.has(type)}
            onchange={(event) => toggle(type, event.currentTarget.checked)}
          />
          {labels[type]}
        </label>
      {/each}
    </fieldset>
  </div>
  {#if loading}
    <p class="mt-2 text-xs text-muted-foreground">Loading sprint issues…</p>
  {:else if error}
    <p class="mt-2 text-xs text-destructive">{error}</p>
  {:else if !issues.length}
    <p class="mt-2 text-xs text-muted-foreground">
      {selectedTypes.length
        ? 'No unlinked issues of the selected types.'
        : 'Every issue in this sprint is linked to the WBS.'}
    </p>
  {:else}
    <ul class="mt-2 max-h-40 space-y-1 overflow-y-auto">
      {#each issues as issue (issue.key)}
        <li class="flex min-w-0 items-baseline gap-2 text-xs">
          <a href={issue.url} class="shrink-0 font-medium text-primary hover:underline" target="_blank" rel="noreferrer"
            >{issue.key}</a
          >
          <span class="min-w-0 flex-1 truncate text-foreground">{issue.summary}</span>
          <span class="shrink-0 text-muted-foreground">{issue.issueType}</span>
        </li>
      {/each}
    </ul>
  {/if}
</section>
