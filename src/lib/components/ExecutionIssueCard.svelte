<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- GitHub URLs are validated external links, not app routes. */
  import { Clock, ExternalLink, GitPullRequest, GripVertical, History, Loader2, Tag, UserPlus } from '@lucide/svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Chip from '$lib/components/ui/Chip.svelte';
  import { inputClass } from '$lib/components/ui/styles';
  import {
    assigneeInitials,
    collectLinkedLabels,
    pullRequestSummaryTone,
    type ExecutionBadgeTone
  } from '$lib/execution-board';
  import {
    formatDwellDuration,
    summarizePullRequests,
    type GitHubExecutionItem,
    type GitHubSingleSelectOption
  } from '$lib/github';
  import { cn } from '$lib/utils';
  import type { Person } from '$lib/wbs';

  let {
    entry,
    statusOptions,
    showFixVersionBadge = false,
    rosterPeople,
    peopleByHandle,
    isSaving,
    movingToStageName,
    rowError,
    isDragging,
    isEditingAssignees,
    draftAssignees,
    manualHandleInput,
    onDragStart,
    onDragEnd,
    onStageChange,
    onInspect,
    onJumpToPlanItem,
    onDismissError,
    onToggleAssigneeEditor,
    onToggleDraftAssignee,
    onManualHandleInputChange,
    onAddManualHandle,
    onCancelAssignees,
    onSaveAssignees
  }: {
    entry: GitHubExecutionItem;
    statusOptions: readonly GitHubSingleSelectOption[];
    showFixVersionBadge?: boolean;
    rosterPeople: readonly Person[];
    peopleByHandle: ReadonlyMap<string, Person>;
    isSaving: boolean;
    movingToStageName?: string;
    rowError?: string;
    isDragging: boolean;
    isEditingAssignees: boolean;
    draftAssignees: readonly string[];
    manualHandleInput: string;
    onDragStart: (event: DragEvent) => void;
    onDragEnd: () => void;
    onStageChange: (nextOptionId: string, selectEl: HTMLSelectElement) => void;
    onInspect: () => void;
    onJumpToPlanItem: (itemId: string) => void;
    onDismissError: () => void;
    onToggleAssigneeEditor: () => void;
    onToggleDraftAssignee: (handle: string) => void;
    onManualHandleInputChange: (value: string) => void;
    onAddManualHandle: () => void;
    onCancelAssignees: () => void;
    onSaveAssignees: () => void;
  } = $props();

  const issue = $derived(entry.issue);
  const canDrag = $derived(statusOptions.length > 0 && !isSaving && !isEditingAssignees);
  const prTone = $derived(pullRequestSummaryTone(issue.pullRequests));
  const prSummary = $derived(summarizePullRequests(issue.pullRequests));
  const linkedLabels = $derived(collectLinkedLabels(entry));

  const prBadgeClasses: Record<ExecutionBadgeTone, string> = {
    neutral: 'bg-surface-muted/70 text-muted-foreground',
    primary: 'bg-primary-soft text-accent-foreground',
    success: 'bg-success-soft text-success',
    warning: 'bg-warning-soft text-warning',
    danger: 'bg-destructive-soft text-destructive',
    info: 'bg-info-soft text-info'
  };

  const assigneeTooltip = $derived(
    issue.assignees
      .map((handle) => {
        const person = peopleByHandle.get(handle.toLowerCase());
        return person ? `${person.name} (@${handle})` : `@${handle}`;
      })
      .join(', ')
  );
</script>

<li
  data-issue-key={issue.key}
  draggable={canDrag}
  ondragstart={(event) => {
    if (!canDrag) return;
    onDragStart(event);
  }}
  ondragend={onDragEnd}
  class={cn(
    'group rounded-lg border border-border bg-surface p-3 shadow-xs transition-all hover:border-border-strong hover:shadow-sm',
    issue.stalled && 'border-l-2 border-l-warning',
    canDrag && 'cursor-grab active:cursor-grabbing',
    isDragging && 'scale-[0.98] opacity-45 ring-1 ring-primary/40',
    isSaving && 'opacity-80'
  )}
>
  <!-- Top Meta Row: Drag grip + Issue key + Dwell badge -->
  <div class="flex items-start justify-between gap-2">
    <div class="flex min-w-0 items-center gap-1">
      {#if canDrag}
        <GripVertical
          class="size-3.5 shrink-0 text-muted-foreground/45 transition-colors group-hover:text-muted-foreground"
          aria-hidden="true"
        />
      {/if}
      <a
        href={issue.url}
        target="_blank"
        rel="noopener noreferrer"
        draggable="false"
        class="inline-flex min-w-0 items-center gap-1 truncate font-mono text-[11px] font-semibold text-primary hover:underline"
      >
        <span class="truncate">{issue.key}</span>
        <ExternalLink class="size-2.5 shrink-0" aria-hidden="true" />
      </a>
    </div>

    {#if issue.dwellHours !== undefined}
      <span
        class={cn(
          'inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] leading-none font-medium whitespace-nowrap',
          issue.stalled ? 'bg-warning-soft text-warning' : 'bg-surface-muted text-muted-foreground'
        )}
        title={issue.dwellApproximate
          ? 'Approximate dwell time (using project addition or issue creation timestamp)'
          : `In ${issue.status ?? 'stage'} since ${issue.dwellEnteredAt ?? ''}`}
      >
        <Clock class="size-2.5 shrink-0" aria-hidden="true" />
        {issue.dwellApproximate ? '≈ ' : ''}{formatDwellDuration(issue.dwellHours)}
        {#if issue.stalled}
          · Stalled
        {/if}
      </span>
    {/if}
  </div>

  <!-- Issue Title (click or Enter/Space opens details drawer; uses role="button" instead of <button> so Chromium allows dragging anywhere on the card) -->
  <div
    role="button"
    tabindex="0"
    onclick={onInspect}
    onkeydown={(event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onInspect();
      }
    }}
    class="mt-1.5 cursor-pointer text-left text-[13px] leading-snug font-medium text-foreground transition-colors hover:text-primary"
  >
    {issue.title}
  </div>

  <!-- Delivery & WBS Context -->
  <div class="mt-2.5 flex flex-col gap-1.5">
    <div class="flex flex-wrap items-center gap-1.5">
      <span
        class={cn(
          'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium',
          prBadgeClasses[prTone]
        )}
      >
        <GitPullRequest class="size-3 shrink-0" aria-hidden="true" />
        <span>{prSummary}</span>
      </span>

      {#if showFixVersionBadge}
        {#if issue.fixVersion}
          <span
            class="inline-flex items-center gap-1 rounded-md bg-info-soft px-1.5 py-0.5 text-[11px] font-medium text-info"
            title={`Fix Version: ${issue.fixVersion}`}
          >
            <Tag class="size-2.5 shrink-0" aria-hidden="true" />
            <span>{issue.fixVersion}</span>
          </span>
        {:else}
          <span
            class="inline-flex items-center gap-1 rounded-md border border-dashed border-border-strong bg-surface-muted/60 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground"
            title="No Fix Version assigned"
          >
            <Tag class="size-2.5 shrink-0" aria-hidden="true" />
            <span>No Fix Version</span>
          </span>
        {/if}
      {/if}
    </div>

    <div class="flex flex-wrap items-center gap-1">
      {#if entry.linkedWbsItems.length > 0}
        {#each entry.linkedWbsItems as wbs (wbs.itemId)}
          <button
            type="button"
            class={cn(
              'inline-flex max-w-full cursor-pointer items-center gap-1 truncate rounded-md border px-1.5 py-0.5 text-[11px] font-medium transition-colors',
              wbs.missedDeadline
                ? 'border-destructive/40 bg-destructive-soft/70 text-destructive hover:border-destructive'
                : 'border-border bg-surface-muted/60 text-foreground hover:border-primary hover:text-primary'
            )}
            onclick={() => onJumpToPlanItem(wbs.itemId)}
            title={wbs.missedDeadline
              ? `Missed deadline (${wbs.deadline ?? ''}) — jump to Plan workspace`
              : 'Jump to this item in Plan workspace'}
          >
            <span class="truncate">WBS {wbs.number}: {wbs.title}</span>
          </button>
        {/each}
      {:else}
        <Chip tone="neutral">Unlinked</Chip>
      {/if}

      {#each linkedLabels.slice(0, 3) as label (label)}
        <span class="rounded bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
          {label}
        </span>
      {/each}
      {#if linkedLabels.length > 3}
        <span class="rounded bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
          +{linkedLabels.length - 3}
        </span>
      {/if}
    </div>
  </div>

  <!-- Card Footer: Assignees + Stage Move + Details -->
  <div class="mt-2.5 flex items-center justify-between gap-1.5 border-t border-border/60 pt-2">
    <button
      type="button"
      disabled={isSaving}
      onclick={onToggleAssigneeEditor}
      title={issue.assignees.length > 0 ? `Assignees: ${assigneeTooltip} (click to edit)` : 'Assign people'}
      class="inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-1 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-surface-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
    >
      {#if issue.assignees.length > 0}
        <span class="flex shrink-0 -space-x-1">
          {#each issue.assignees.slice(0, 3) as handle (handle)}
            {@const person = peopleByHandle.get(handle.toLowerCase())}
            <span
              class="inline-flex size-5 items-center justify-center rounded-full border border-surface bg-primary-soft text-[9px] font-semibold text-accent-foreground"
            >
              {assigneeInitials(handle, person?.name)}
            </span>
          {/each}
        </span>
        <span class="truncate font-mono text-[11px] text-foreground">
          {issue.assignees.length <= 2
            ? issue.assignees.map((h) => `@${h}`).join(', ')
            : `@${issue.assignees[0]} +${issue.assignees.length - 1}`}
        </span>
      {:else}
        <UserPlus class="size-3.5 shrink-0" aria-hidden="true" />
        <span>Assign</span>
      {/if}
    </button>

    <div class="flex shrink-0 items-center gap-1">
      <label class="relative flex items-center">
        <span class="sr-only">Stage for {issue.key}</span>
        <select
          aria-label={`Stage for ${issue.key}`}
          value={issue.statusOptionId ?? ''}
          disabled={isSaving}
          onchange={(event) => onStageChange(event.currentTarget.value, event.currentTarget)}
          class="h-7 max-w-[7.5rem] cursor-pointer rounded-md border border-border bg-surface-muted/60 px-1.5 text-[11px] font-medium text-foreground transition-colors hover:border-border-strong focus-visible:border-primary focus-visible:outline-ring disabled:opacity-50"
        >
          {#if !issue.statusOptionId}
            <option value="">No Status</option>
          {/if}
          {#each statusOptions as opt (opt.id)}
            <option value={opt.id}>{opt.name}</option>
          {/each}
        </select>
      </label>

      <Button
        size="icon"
        variant="ghost"
        class="size-7"
        onclick={onInspect}
        aria-label={`Inspect history and PRs for ${issue.key}`}
        title="Inspect history & PRs"
      >
        <History class="size-3.5" aria-hidden="true" />
      </Button>
    </div>
  </div>

  <!-- Saving state (strictly non-optimistic) -->
  {#if isSaving}
    <p class="mt-2 inline-flex items-center gap-1.5 text-[11px] font-medium text-info">
      <Loader2 class="size-3 animate-spin" aria-hidden="true" />
      {#if movingToStageName}
        Updating GitHub — moving to {movingToStageName}…
      {:else}
        Updating GitHub…
      {/if}
    </p>
  {/if}

  <!-- Mutation error banner -->
  {#if rowError}
    <div
      role="alert"
      class="mt-2 flex items-start justify-between gap-2 rounded-md border border-destructive/40 bg-destructive-soft px-2.5 py-1.5 text-[11px] text-destructive"
    >
      <span>GitHub update failed: {rowError}</span>
      <button type="button" class="shrink-0 underline" onclick={onDismissError}>Dismiss</button>
    </div>
  {/if}

  <!-- Inline Assignee Editor -->
  {#if isEditingAssignees}
    <div class="mt-2.5 rounded-lg border border-border bg-surface-muted/50 p-2.5 text-xs">
      <p class="text-[11px] font-semibold text-foreground">Assignees for {issue.key}</p>
      <div class="mt-2 flex flex-wrap gap-1.5">
        {#each rosterPeople.filter((p) => Boolean(p.githubHandle)) as person (person.id)}
          {@const handle = person.githubHandle!.toLowerCase()}
          <label
            class="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-surface px-2 py-1 text-[11px]"
          >
            <input
              type="checkbox"
              checked={draftAssignees.includes(handle)}
              onchange={() => onToggleDraftAssignee(handle)}
            />
            <span>{person.name}</span>
            <span class="font-mono text-muted-foreground">@{handle}</span>
          </label>
        {/each}
        {#each draftAssignees.filter((h) => !peopleByHandle.has(h)) as extraHandle (extraHandle)}
          <label
            class="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-surface px-2 py-1 text-[11px]"
          >
            <input type="checkbox" checked={true} onchange={() => onToggleDraftAssignee(extraHandle)} />
            <span class="font-mono">@{extraHandle}</span>
          </label>
        {/each}
      </div>

      <div class="mt-2 flex items-center gap-1.5">
        <input
          type="text"
          placeholder="Add @handle…"
          value={manualHandleInput}
          oninput={(event) => onManualHandleInputChange(event.currentTarget.value)}
          onkeydown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              onAddManualHandle();
            }
          }}
          class={cn(inputClass, 'h-7 min-w-0 flex-1 px-2 text-xs')}
        />
        <Button size="sm" variant="secondary" onclick={onAddManualHandle}>Add</Button>
      </div>

      <div class="mt-2 flex items-center justify-end gap-1.5">
        <Button size="sm" variant="ghost" onclick={onCancelAssignees} disabled={isSaving}>Cancel</Button>
        <Button size="sm" onclick={onSaveAssignees} disabled={isSaving}>Save assignees</Button>
      </div>
    </div>
  {/if}
</li>
