<script lang="ts">
  import { CalendarClock, GitBranch, Layers, Milestone } from '@lucide/svelte';
  import ItemAssignees from '$lib/components/ItemAssignees.svelte';
  import ItemLabels from '$lib/components/ItemLabels.svelte';
  import GitHubDetails from '$lib/components/GitHubDetails.svelte';
  import JiraDetails from '$lib/components/JiraDetails.svelte';
  import ItemPlanningControls from '$lib/components/ItemPlanningControls.svelte';
  import ItemReadOnlyDetails from '$lib/components/ItemReadOnlyDetails.svelte';
  import Chip from '$lib/components/ui/Chip.svelte';
  import { panelClass } from '$lib/components/ui/styles';
  import type { WbsCommand } from '$lib/commands';
  import { describeItemProgress, describeScheduleReason, formatItemStatus, formatPercentComplete } from '$lib/explain';
  import type { GitHubOverlayState } from '$lib/github';
  import type { JiraOverlayState } from '$lib/jira';
  import type { ScheduledItem } from '$lib/scheduling';
  import { cn } from '$lib/utils';
  import { itemPercentComplete, itemStatus, type VisibleItem, type WbsProject } from '$lib/wbs';

  let {
    item,
    number,
    scheduled,
    project,
    dependencyCandidates,
    jiraOverlay,
    githubOverlay,
    disabled,
    readOnly = false,
    onCommand,
    onSelectPredecessor,
    onRefreshJira,
    onRefreshGitHub,
    onCreateAndLinkGitHubIssue,
    onError
  }: {
    item: VisibleItem['item'];
    number: string;
    scheduled: ScheduledItem;
    project: WbsProject;
    /** Numbered items that may legally become predecessors of this item. */
    dependencyCandidates: VisibleItem[];
    jiraOverlay?: JiraOverlayState;
    githubOverlay?: GitHubOverlayState;
    disabled: boolean;
    readOnly?: boolean;
    onCommand: (command: WbsCommand) => void;
    onSelectPredecessor: (itemId: string) => void;
    onRefreshJira: () => void;
    onRefreshGitHub?: () => void;
    onCreateAndLinkGitHubIssue?: (request: {
      itemId: string;
      title: string;
      body?: string;
      repo?: string;
      assignees?: string[];
    }) => Promise<boolean>;
    onError: (message: string) => void;
  } = $props();

  const isGroup = $derived(item.children.length > 0);
  const missedDeadline = $derived(item.deadline !== undefined && scheduled.finishDate > item.deadline);
  const percent = $derived(itemPercentComplete(item));
  const status = $derived(itemStatus(item));
</script>

<!-- shrink-0 keeps the full panel intact so the sidebar scrolls instead of clipping it. -->
<section class={cn(panelClass, 'shrink-0 overflow-hidden')} aria-labelledby="planning-heading">
  <header class="border-b border-border bg-surface-muted/60 px-4 py-3">
    <p class="font-mono text-[0.7rem] text-muted-foreground">{number}</p>
    <h2 id="planning-heading" class="mt-0.5 text-base leading-snug font-semibold tracking-tight">
      Plan: {item.title}
    </h2>
    <div class="mt-2 flex flex-wrap gap-1.5">
      {#if isGroup}
        <Chip tone="info"><Layers class="size-3" aria-hidden="true" />Group of {item.children.length}</Chip>
      {:else if scheduled.milestone}
        <Chip tone="warning"><Milestone class="size-3" aria-hidden="true" />Milestone</Chip>
      {:else}
        <Chip tone="primary">{item.durationDays}d duration</Chip>
      {/if}
      {#if item.dependencies.length}
        <Chip><GitBranch class="size-3" aria-hidden="true" />{item.dependencies.length} predecessor(s)</Chip>
      {/if}
      {#if item.constraint}
        <Chip tone="info"><CalendarClock class="size-3" aria-hidden="true" />Constrained</Chip>
      {/if}
      {#if item.deadline}
        <Chip tone={missedDeadline ? 'danger' : 'success'}>
          <CalendarClock class="size-3" aria-hidden="true" />{missedDeadline ? 'Deadline missed' : 'Deadline set'}
        </Chip>
      {/if}
      {#if item.notes}
        <Chip>Has notes</Chip>
      {/if}
      <Chip tone={status === 'done' ? 'success' : status === 'in-progress' ? 'info' : 'neutral'}>
        {describeItemProgress(item)}
      </Chip>
    </div>
  </header>

  <dl class="grid grid-cols-2 gap-px bg-border">
    <div class="bg-surface px-4 py-3">
      <dt class="text-xs text-muted-foreground">Start</dt>
      <dd class="mt-0.5 text-sm font-semibold tabular-nums">{scheduled.startDate}</dd>
    </div>
    <div class="bg-surface px-4 py-3">
      <dt class="text-xs text-muted-foreground">Finish</dt>
      <dd class="mt-0.5 text-sm font-semibold tabular-nums">{scheduled.finishDate}</dd>
    </div>
    <div class="bg-surface px-4 py-3">
      <dt class="text-xs text-muted-foreground">Deadline</dt>
      <dd
        class={missedDeadline
          ? 'mt-0.5 text-sm font-semibold text-destructive tabular-nums'
          : 'mt-0.5 text-sm font-semibold tabular-nums'}
      >
        {item.deadline ?? '—'}
      </dd>
    </div>
    <div class="bg-surface px-4 py-3">
      <dt class="text-xs text-muted-foreground">Deadline status</dt>
      <dd class={missedDeadline ? 'mt-0.5 text-sm font-semibold text-destructive' : 'mt-0.5 text-sm font-semibold'}>
        {item.deadline ? (missedDeadline ? 'Missed' : 'On time') : 'Not set'}
      </dd>
    </div>
    <div class="bg-surface px-4 py-3">
      <dt class="text-xs text-muted-foreground">Complete</dt>
      <dd class="mt-0.5 text-sm font-semibold tabular-nums">{formatPercentComplete(percent)}</dd>
    </div>
    <div class="bg-surface px-4 py-3">
      <dt class="text-xs text-muted-foreground">Status</dt>
      <dd class="mt-0.5 text-sm font-semibold">{formatItemStatus(status)}</dd>
    </div>
    <div class="col-span-2 bg-surface px-4 py-3">
      <dt class="text-xs text-muted-foreground">Controlled by</dt>
      <dd class="mt-0.5 text-sm leading-snug">{describeScheduleReason(project, scheduled.reason)}</dd>
    </div>
  </dl>

  {#if isGroup}
    <p class="border-t border-border bg-info-soft/50 px-4 py-2.5 text-xs leading-relaxed text-info">
      Dates roll up from descendants. The stored {item.durationDays}-day duration stays dormant until this item has no
      children.
    </p>
  {/if}

  {#if readOnly}
    <ItemReadOnlyDetails {item} {project} {onSelectPredecessor} />
  {:else}
    <div class="border-t border-border p-4">
      <ItemAssignees
        {item}
        {project}
        {disabled}
        onAssign={(assigneeIds: string[]) => onCommand({ type: 'set-item-assignees', targetId: item.id, assigneeIds })}
        onCreate={(name: string) => onCommand({ type: 'create-person', name, assignToId: item.id })}
        {onError}
      />
    </div>

    <div class="border-t border-border p-4">
      <ItemLabels
        labels={item.labels ?? []}
        {disabled}
        onChange={(labels: string[]) => onCommand({ type: 'set-item-labels', targetId: item.id, labels })}
        {onError}
      />
    </div>

    <div class="border-t border-border p-4">
      <JiraDetails {item} overlay={jiraOverlay} {disabled} {onCommand} onRefresh={onRefreshJira} />
    </div>

    <div class="border-t border-border p-4">
      <GitHubDetails
        {item}
        {project}
        overlay={githubOverlay}
        {disabled}
        {onCommand}
        onRefresh={() => onRefreshGitHub?.()}
        onCreateAndLink={(request: {
          itemId: string;
          title: string;
          body?: string;
          repo?: string;
          assignees?: string[];
        }) => onCreateAndLinkGitHubIssue?.(request) ?? Promise.resolve(false)}
      />
    </div>

    <ItemPlanningControls
      {item}
      {project}
      {dependencyCandidates}
      {disabled}
      {onCommand}
      {onSelectPredecessor}
      {onError}
      class="border-t border-border p-4"
    />
  {/if}
</section>
