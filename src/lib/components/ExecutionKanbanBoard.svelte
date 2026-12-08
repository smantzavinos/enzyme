<script lang="ts">
  import { AlertTriangle, ChevronsLeft, ChevronsRight } from '@lucide/svelte';
  import ExecutionIssueCard from '$lib/components/ExecutionIssueCard.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Chip from '$lib/components/ui/Chip.svelte';
  import { stageDotColorClass, type ExecutionStageColumn } from '$lib/execution-board';
  import type {
    ActiveNativeTask,
    GitHubExecutionItem,
    GitHubIssueOverlay,
    GitHubSingleSelectOption
  } from '$lib/github';
  import { cn } from '$lib/utils';
  import type { Person } from '$lib/wbs';

  let {
    columns,
    statusOptions,
    showFixVersionBadge = false,
    hasActiveFilters,
    includeNativeTasks,
    nativeTasks,
    today,
    rosterPeople,
    peopleById,
    peopleByHandle,
    mutatingKeys,
    movingTargets,
    mutationErrors,
    editingAssigneesKey,
    draftAssignees,
    manualHandleInput,
    onMoveIssueToStage,
    onInspectIssue,
    onJumpToPlanItem,
    onDismissError,
    onToggleAssigneeEditor,
    onToggleDraftAssignee,
    onManualHandleInputChange,
    onAddManualHandle,
    onCancelAssignees,
    onSaveAssignees
  }: {
    columns: readonly ExecutionStageColumn[];
    statusOptions: readonly GitHubSingleSelectOption[];
    showFixVersionBadge?: boolean;
    hasActiveFilters: boolean;
    includeNativeTasks: boolean;
    nativeTasks: readonly ActiveNativeTask[];
    today: string;
    rosterPeople: readonly Person[];
    peopleById: ReadonlyMap<string, Person>;
    peopleByHandle: ReadonlyMap<string, Person>;
    mutatingKeys: Readonly<Record<string, boolean>>;
    movingTargets: Readonly<Record<string, string>>;
    mutationErrors: Readonly<Record<string, string>>;
    editingAssigneesKey?: string;
    draftAssignees: readonly string[];
    manualHandleInput: string;
    onMoveIssueToStage: (entry: GitHubExecutionItem, nextOptionId: string, selectEl?: HTMLSelectElement) => void;
    onInspectIssue: (issue: GitHubIssueOverlay, tab: 'prs' | 'history') => void;
    onJumpToPlanItem: (itemId: string) => void;
    onDismissError: (issueKey: string) => void;
    onToggleAssigneeEditor: (entry: GitHubExecutionItem) => void;
    onToggleDraftAssignee: (handle: string) => void;
    onManualHandleInputChange: (value: string) => void;
    onAddManualHandle: () => void;
    onCancelAssignees: () => void;
    onSaveAssignees: (entry: GitHubExecutionItem) => void;
  } = $props();

  let collapsedColumns = $state<Record<string, boolean>>({});
  let draggingIssueKey = $state<string | undefined>();
  let dragOverColumnId = $state<string | undefined>();

  const itemsByKey = $derived.by(() => {
    const map = new Map<string, GitHubExecutionItem>();
    for (const column of columns) {
      for (const item of column.items) {
        map.set(item.issue.key, item);
      }
    }
    return map;
  });

  function toggleColumnCollapse(columnId: string) {
    collapsedColumns = {
      ...collapsedColumns,
      [columnId]: !collapsedColumns[columnId]
    };
  }

  function handleCardDragStart(event: DragEvent, entry: GitHubExecutionItem) {
    draggingIssueKey = entry.issue.key;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', entry.issue.key);
    }
  }

  function handleCardDragEnd() {
    draggingIssueKey = undefined;
    dragOverColumnId = undefined;
  }

  function isSameColumnAsDragged(column: ExecutionStageColumn): boolean {
    if (!draggingIssueKey || !column.optionId) return false;
    const dragged = itemsByKey.get(draggingIssueKey);
    return dragged?.issue.statusOptionId === column.optionId;
  }

  function handleColumnDragOver(event: DragEvent, column: ExecutionStageColumn) {
    if (!column.optionId) return;
    if (isSameColumnAsDragged(column)) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
    if (dragOverColumnId !== column.id) {
      dragOverColumnId = column.id;
    }
  }

  function handleColumnDragLeave(event: DragEvent, column: ExecutionStageColumn) {
    if (
      event.relatedTarget instanceof Node &&
      event.currentTarget instanceof Node &&
      event.currentTarget.contains(event.relatedTarget)
    ) {
      return;
    }
    if (dragOverColumnId === column.id) {
      dragOverColumnId = undefined;
    }
  }

  function handleColumnDrop(event: DragEvent, column: ExecutionStageColumn) {
    event.preventDefault();
    const issueKey = draggingIssueKey ?? event.dataTransfer?.getData('text/plain') ?? '';
    draggingIssueKey = undefined;
    dragOverColumnId = undefined;
    if (!column.optionId || !issueKey) return;
    const entry = itemsByKey.get(issueKey);
    if (!entry || entry.issue.statusOptionId === column.optionId) return;
    onMoveIssueToStage(entry, column.optionId);
  }
</script>

<div
  class="relative flex min-h-0 flex-1 items-stretch gap-3 overflow-x-auto pb-2"
  role="region"
  aria-label="Queue and delivery Kanban board"
>
  {#each columns as column (column.id)}
    {@const isCollapsed = Boolean(collapsedColumns[column.id])}
    {@const isDropTarget = dragOverColumnId === column.id && Boolean(column.optionId)}
    {@const countLabel =
      hasActiveFilters && column.totalCount !== column.items.length
        ? `${column.items.length}/${column.totalCount}`
        : `${column.items.length}`}

    {#if isCollapsed}
      <section
        aria-label={`Stage ${column.name}`}
        data-stage-column={column.name}
        data-collapsed="true"
        ondragover={(event) => handleColumnDragOver(event, column)}
        ondragleave={(event) => handleColumnDragLeave(event, column)}
        ondrop={(event) => handleColumnDrop(event, column)}
        class={cn(
          'flex min-h-[24rem] w-11 shrink-0 flex-col items-center gap-2.5 rounded-xl border border-border bg-surface-muted/50 py-2.5 transition-colors',
          isDropTarget && 'border-primary bg-primary-soft/25 ring-2 ring-primary/30'
        )}
      >
        <button
          type="button"
          onclick={() => toggleColumnCollapse(column.id)}
          aria-label={`Expand ${column.name} column`}
          title={`Expand ${column.name} column`}
          class="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface hover:text-foreground"
        >
          <ChevronsRight class="size-3.5" aria-hidden="true" />
        </button>

        <span class={cn('size-2 shrink-0 rounded-full', stageDotColorClass(column))} aria-hidden="true"></span>

        <Chip tone="neutral">{countLabel}</Chip>

        {#if column.stalledCount > 0}
          <span
            class="inline-flex items-center justify-center rounded-full bg-warning-soft p-1 text-warning"
            title={`${column.stalledCount} stalled`}
          >
            <AlertTriangle class="size-3" aria-hidden="true" />
          </span>
        {/if}

        <h2
          class="mt-1 select-none text-xs font-semibold tracking-wide text-muted-foreground [writing-mode:vertical-rl]"
        >
          {column.name}
        </h2>
      </section>
    {:else}
      <section
        aria-label={`Stage ${column.name}`}
        data-stage-column={column.name}
        ondragover={(event) => handleColumnDragOver(event, column)}
        ondragleave={(event) => handleColumnDragLeave(event, column)}
        ondrop={(event) => handleColumnDrop(event, column)}
        class={cn(
          'flex min-h-[24rem] max-h-full min-w-[17.5rem] max-w-[22rem] flex-1 shrink-0 flex-col overflow-hidden rounded-xl border border-border bg-surface-muted/50 transition-colors',
          isDropTarget && 'border-primary bg-primary-soft/20 ring-2 ring-primary/30'
        )}
      >
        <!-- Column Header -->
        <header
          class="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-surface-muted/70 px-3 py-2.5"
        >
          <div class="flex min-w-0 items-center gap-2">
            <span class={cn('size-2 shrink-0 rounded-full', stageDotColorClass(column))} aria-hidden="true"></span>
            <h2 class="truncate text-xs font-semibold tracking-tight text-foreground">{column.name}</h2>
            <Chip tone="neutral">{countLabel}</Chip>
            {#if column.stalledCount > 0}
              <Chip tone="warning">{column.stalledCount} stalled</Chip>
            {/if}
          </div>

          <button
            type="button"
            onclick={() => toggleColumnCollapse(column.id)}
            aria-label={`Collapse ${column.name} column`}
            title={`Collapse ${column.name} column`}
            class="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface hover:text-foreground"
          >
            <ChevronsLeft class="size-3.5" aria-hidden="true" />
          </button>
        </header>

        <!-- Column Cards -->
        <div class="relative flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-2.5">
          {#if isDropTarget}
            <div
              class="rounded-lg border border-dashed border-primary bg-primary-soft/30 px-3 py-2 text-center text-[11px] font-medium text-accent-foreground"
            >
              Drop to move to {column.name}
            </div>
          {/if}

          {#if column.items.length === 0}
            <div
              class={cn(
                'flex flex-1 items-center justify-center rounded-lg border border-dashed px-3 py-8 text-center text-xs text-muted-foreground',
                isDropTarget ? 'border-primary/60 text-accent-foreground' : 'border-border/80'
              )}
            >
              {#if isDropTarget}
                Release to move to {column.name}
              {:else if hasActiveFilters}
                No matching items
              {:else}
                No items in {column.name}
              {/if}
            </div>
          {:else}
            <ul class="flex flex-col gap-2.5">
              {#each column.items as entry (entry.issue.key)}
                {@const issueKey = entry.issue.key}
                <ExecutionIssueCard
                  {entry}
                  {statusOptions}
                  {showFixVersionBadge}
                  {rosterPeople}
                  {peopleByHandle}
                  isSaving={Boolean(mutatingKeys[issueKey])}
                  movingToStageName={movingTargets[issueKey]}
                  rowError={mutationErrors[issueKey]}
                  isDragging={draggingIssueKey === issueKey}
                  isEditingAssignees={editingAssigneesKey === issueKey}
                  {draftAssignees}
                  {manualHandleInput}
                  onDragStart={(event: DragEvent) => handleCardDragStart(event, entry)}
                  onDragEnd={handleCardDragEnd}
                  onStageChange={(nextOptionId: string, selectEl: HTMLSelectElement) =>
                    onMoveIssueToStage(entry, nextOptionId, selectEl)}
                  onInspect={(tab: 'prs' | 'history') => onInspectIssue(entry.issue, tab)}
                  {onJumpToPlanItem}
                  onDismissError={() => onDismissError(issueKey)}
                  onToggleAssigneeEditor={() => onToggleAssigneeEditor(entry)}
                  {onToggleDraftAssignee}
                  {onManualHandleInputChange}
                  {onAddManualHandle}
                  {onCancelAssignees}
                  onSaveAssignees={() => onSaveAssignees(entry)}
                />
              {/each}
            </ul>
          {/if}
        </div>
      </section>
    {/if}
  {/each}

  {#if includeNativeTasks}
    <section
      aria-label="Active native Enzyme tasks"
      class="flex min-h-[24rem] max-h-full min-w-[17.5rem] max-w-[22rem] flex-1 shrink-0 flex-col overflow-hidden rounded-xl border border-dashed border-border-strong bg-surface-muted/35"
    >
      <header
        class="flex shrink-0 items-center justify-between gap-2 border-b border-dashed border-border bg-surface-muted/50 px-3 py-2.5"
      >
        <div class="flex min-w-0 items-center gap-2">
          <span class="size-2 shrink-0 rounded-full bg-primary" aria-hidden="true"></span>
          <h2 class="truncate text-xs font-semibold tracking-tight text-foreground">Active Native Tasks</h2>
          <Chip tone="neutral">{nativeTasks.length}</Chip>
        </div>
        <span class="shrink-0 text-[10px] font-medium text-muted-foreground">Enzyme</span>
      </header>

      <div class="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-2.5">
        <p class="text-[11px] text-muted-foreground">
          Unlinked leaf items in progress or scheduled on/before {today}
        </p>

        {#if nativeTasks.length === 0}
          <div
            class="flex flex-1 items-center justify-center rounded-lg border border-dashed border-border/80 px-3 py-8 text-center text-xs text-muted-foreground"
          >
            No active native tasks match the current filters.
          </div>
        {:else}
          <ul class="flex flex-col gap-2.5">
            {#each nativeTasks as task (task.itemId)}
              <li
                class={cn(
                  'rounded-lg border border-border bg-surface p-3 shadow-xs transition-colors hover:border-border-strong',
                  task.missedDeadline && 'border-l-2 border-l-destructive'
                )}
              >
                <div class="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    class="cursor-pointer text-left text-[13px] leading-snug font-medium text-primary hover:underline"
                    onclick={() => onJumpToPlanItem(task.itemId)}
                  >
                    WBS {task.number}: {task.title}
                  </button>
                  <Chip tone={task.missedDeadline ? 'danger' : 'info'}>{task.percentComplete}%</Chip>
                </div>

                <!-- Slim progress bar -->
                <div class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted" aria-hidden="true">
                  <div
                    class={cn('h-full rounded-full transition-all', task.missedDeadline ? 'bg-destructive' : 'bg-info')}
                    style={`width: ${Math.max(0, Math.min(100, task.percentComplete))}%`}
                  ></div>
                </div>

                <p class="mt-2 text-[11px] text-muted-foreground">
                  {task.startDate} → {task.finishDate}
                  {#if task.assigneeIds.length}
                    · {task.assigneeIds.map((id) => peopleById.get(id)?.name ?? id).join(', ')}
                  {/if}
                </p>

                <div class="mt-2 flex justify-end border-t border-border/60 pt-2">
                  <Button size="sm" variant="ghost" onclick={() => onJumpToPlanItem(task.itemId)}>Open in Plan</Button>
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    </section>
  {/if}
</div>
