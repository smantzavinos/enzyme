<script lang="ts">
  import Button from '$lib/components/ui/Button.svelte';
  import Chip from '$lib/components/ui/Chip.svelte';
  import { formatGitHubIssueRef } from '$lib/github';
  import { allItems, itemAssignees, visibleItems, type WbsItem, type WbsProject } from '$lib/wbs';

  let {
    item,
    project,
    onSelectPredecessor
  }: {
    item: WbsItem;
    project: WbsProject;
    onSelectPredecessor: (id: string) => void;
  } = $props();

  const assignees = $derived(itemAssignees(project.people ?? [], item));
  const numbered = $derived(
    new Map(
      visibleItems(project, new Set(allItems(project).map((entry) => entry.id))).map((entry) => [entry.item.id, entry])
    )
  );
</script>

<div class="space-y-5 border-t border-border p-4 text-sm">
  <section>
    <h3 class="mb-2 text-xs font-semibold text-muted-foreground uppercase">Assignees</h3>
    <p>{assignees.map((person) => person.name).join(', ') || 'Unassigned'}</p>
  </section>
  <section>
    <h3 class="mb-2 text-xs font-semibold text-muted-foreground uppercase">Labels</h3>
    <div class="flex flex-wrap gap-1.5">
      {#each item.labels ?? [] as label (label)}<Chip>{label}</Chip>{:else}<p>No labels</p>{/each}
    </div>
  </section>
  <section>
    <h3 class="mb-2 text-xs font-semibold text-muted-foreground uppercase">Start constraint</h3>
    <p>{item.constraint ? `Start no earlier than ${item.constraint.date}` : 'As soon as possible'}</p>
  </section>
  <section>
    <h3 class="mb-2 text-xs font-semibold text-muted-foreground uppercase">Notes</h3>
    <p class="break-words whitespace-pre-wrap">{item.notes || 'No notes'}</p>
  </section>
  <section>
    <h3 class="mb-2 text-xs font-semibold text-muted-foreground uppercase">Jira reference</h3>
    <p>{item.jira?.issueKey ?? 'Not linked'}</p>
    {#if item.jira}<p class="mt-1 text-xs text-muted-foreground">
        Live Jira details are not included in this snapshot.
      </p>{/if}
  </section>
  <section>
    <h3 class="mb-2 text-xs font-semibold text-muted-foreground uppercase">GitHub references</h3>
    {#if item.githubIssues?.length}
      <ul class="space-y-1">
        {#each item.githubIssues as ref (`${ref.repo}#${ref.number}`)}
          <li class="font-mono text-xs">{formatGitHubIssueRef(ref)}</li>
        {/each}
      </ul>
      <p class="mt-1 text-xs text-muted-foreground">Live GitHub details are not included in this snapshot.</p>
    {:else}
      <p>Not linked</p>
    {/if}
  </section>
  <section>
    <h3 class="mb-2 text-xs font-semibold text-muted-foreground uppercase">Predecessors</h3>
    <ul aria-label="Predecessors" class="space-y-2">
      {#each item.dependencies as dependency (dependency.predecessorId)}
        {@const predecessor = numbered.get(dependency.predecessorId)}
        {#if predecessor}
          <li class="flex items-center gap-2">
            <Button
              variant="link"
              size="sm"
              class="min-w-0 flex-1 justify-start whitespace-normal text-left"
              aria-label="Select predecessor {predecessor.number} {predecessor.item.title} in outline"
              onclick={() => onSelectPredecessor(predecessor.item.id)}
            >
              {predecessor.number}
              {predecessor.item.title}
            </Button>
            <Chip
              >{dependency.type === 'finish-to-start' ? 'FS' : 'SS'}{dependency.lagDays
                ? ` +${dependency.lagDays}d`
                : ''}</Chip
            >
          </li>
        {/if}
      {:else}<li>No predecessors</li>{/each}
    </ul>
  </section>
</div>
