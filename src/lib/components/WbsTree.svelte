<script lang="ts">
  import { ChevronRight, Diamond, Dot } from '@lucide/svelte';
  import { formatDayLabel, formatDerivedEffortDays, formatItemStatus, formatPercentComplete } from '$lib/explain';
  import { formatGitHubIssueRef, type GitHubOverlayState } from '$lib/github';
  import type { JiraOverlayState } from '$lib/jira';
  import type { ScheduleResult } from '$lib/scheduling';
  import { cn } from '$lib/utils';
  import OutlineColumnHandle from '$lib/components/OutlineColumnHandle.svelte';
  import {
    OUTLINE_COLUMN_META,
    outlineColumnWidthPx,
    outlineGridTemplate,
    type OutlineColumnId,
    type OutlineColumnWidths
  } from '$lib/outline-columns';
  import { itemAssignees, itemPercentComplete, itemStatus, type Person, type VisibleItem } from '$lib/wbs';

  let {
    rows,
    schedule,
    selectedId,
    expanded,
    filtering,
    matchingIds,
    checkedIds,
    onCheck,
    jiraByItemId,
    githubByItemId = {},
    columns,
    columnWidths,
    onResizeColumn,
    rowHeight,
    onSelect,
    onToggle,
    people,
    onKeydown
  }: {
    rows: VisibleItem[];
    schedule: ScheduleResult;
    selectedId?: string;
    expanded: Set<string>;
    filtering: boolean;
    matchingIds: Set<string>;
    checkedIds: Set<string>;
    onCheck: (itemId: string, checked: boolean) => void;
    jiraByItemId: Record<string, JiraOverlayState>;
    githubByItemId?: Record<string, GitHubOverlayState>;
    columns: OutlineColumnId[];
    columnWidths: OutlineColumnWidths;
    onResizeColumn: (id: OutlineColumnId, width: number) => void;
    rowHeight: number;
    onSelect: (itemId: string) => void;
    onToggle: (itemId: string) => void;
    people: Person[];
    onKeydown: (event: KeyboardEvent) => void;
  } = $props();

  const gridTemplate = $derived(outlineGridTemplate(columns, columnWidths));
  const gridClass = 'grid items-center px-3';
  const columnRule =
    'relative h-full min-w-0 px-1.5 before:absolute before:inset-y-1/4 before:left-0 before:w-px before:bg-border/80';
</script>

<div class="flex min-h-full flex-col">
  <div
    class={cn(
      gridClass,
      'sticky top-0 z-20 h-[3.25rem] items-end border-b border-border bg-surface pb-1.5 text-[0.7rem] font-medium tracking-wide text-muted-foreground uppercase'
    )}
    style="grid-template-columns: {gridTemplate}"
  >
    <span class="min-w-0 truncate pr-1.5">Work item</span>
    {#each columns as column (column)}
      {@const meta = OUTLINE_COLUMN_META[column]}
      {@const width = outlineColumnWidthPx(column, columnWidths)}
      <div class={cn(columnRule, 'relative flex items-end justify-center')}>
        <span class={cn('min-w-0 flex-1', meta.headerClass)}>{meta.label}</span>
        <OutlineColumnHandle
          value={width}
          min={meta.minWidthPx}
          max={meta.maxWidthPx}
          label="Resize {meta.label} column"
          onResize={(next: number) => onResizeColumn(column, next)}
          onReset={() => onResizeColumn(column, meta.defaultWidthPx)}
        />
      </div>
    {/each}
  </div>
  <div role="tree" aria-label="Work breakdown structure" tabindex="-1" onkeydown={onKeydown}>
    {#each rows as row (row.item.id)}
      {@const scheduled = schedule.items[row.item.id]}
      {@const selected = row.item.id === selectedId}
      {@const isGroup = row.item.children.length > 0}
      {@const open = expanded.has(row.item.id)}
      {@const percent = itemPercentComplete(row.item)}
      {@const status = itemStatus(row.item)}
      {@const assignees = itemAssignees(people, row.item)}
      <div
        role="treeitem"
        id="item-{row.item.id}"
        tabindex={selected ? 0 : -1}
        aria-selected={selected}
        aria-level={row.depth}
        aria-expanded={isGroup ? open : undefined}
        onfocus={() => onSelect(row.item.id)}
        style="height: {rowHeight}px; grid-template-columns: {gridTemplate}"
        class={cn(
          gridClass,
          'relative cursor-default border-b border-border/60 text-sm transition-colors outline-none',
          'focus-visible:inset-ring-2 focus-visible:inset-ring-ring/70',
          selected ? 'bg-primary-soft/55' : 'hover:bg-surface-muted'
        )}
      >
        {#if selected}
          <span class="absolute inset-y-0 left-0 w-[3px] bg-primary" aria-hidden="true"></span>
        {/if}

        <div class="flex min-w-0 items-center gap-1.5 overflow-hidden">
          <!-- Hierarchy rails make deep nesting scannable without extra text. -->
          {#each [...Array(row.depth - 1).keys()] as level (level)}
            <span class="ml-2 h-full w-px shrink-0 bg-border/70" aria-hidden="true"></span>
          {/each}

          <button
            type="button"
            tabindex="-1"
            aria-hidden="true"
            disabled={filtering || !isGroup}
            onclick={(event) => {
              event.stopPropagation();
              if (isGroup) onToggle(row.item.id);
            }}
            class={cn(
              'ml-1.5 flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors',
              isGroup && !filtering
                ? 'cursor-pointer hover:bg-accent hover:text-accent-foreground'
                : 'cursor-default opacity-40'
            )}
          >
            {#if isGroup}
              <ChevronRight class={cn('size-4 transition-transform duration-150', open && 'rotate-90')} />
            {:else if row.item.durationDays === 0}
              <Diamond class="size-3.5" />
            {:else}
              <Dot class="size-4" />
            {/if}
          </button>

          {#if matchingIds.size}
            {#if matchingIds.has(row.item.id)}
              <input
                type="checkbox"
                checked={checkedIds.has(row.item.id)}
                aria-label="Select {row.number} {row.item.title}"
                onclick={(event) => event.stopPropagation()}
                onchange={(event) => onCheck(row.item.id, event.currentTarget.checked)}
                class="size-3.5 shrink-0 accent-primary"
              />
            {:else}
              <span class="size-3.5 shrink-0" aria-hidden="true"></span>
            {/if}
          {/if}

          <!-- Auto width: deep numbers like 1.2.3.4 must never collide with the title. -->
          <span class="shrink-0 pr-0.5 font-mono text-[0.7rem] text-muted-foreground tabular-nums">{row.number}</span>

          <span class={cn('min-w-0 flex-1 truncate pr-2', isGroup ? 'font-semibold' : 'font-normal')}
            >{row.item.title}</span
          >
        </div>

        {#each columns as column (column)}
          {#if column === 'assignees'}
            <span
              class={cn(columnRule, 'flex items-center justify-center', OUTLINE_COLUMN_META.assignees.cellClass)}
              aria-label={assignees.length
                ? `Assignees: ${assignees.map((person) => person.name).join(', ')}`
                : undefined}
              title={assignees.map((person) => person.name).join(', ')}
            >
              {assignees.map((person) => person.name).join(', ')}
            </span>
          {:else if column === 'labels'}
            <span
              class={cn(columnRule, 'flex items-center justify-center', OUTLINE_COLUMN_META.labels.cellClass)}
              aria-label={row.item.labels?.length ? `Labels: ${row.item.labels.join(', ')}` : undefined}
              title={row.item.labels?.join(', ')}
            >
              {#if row.item.labels?.length}#{row.item.labels.join(' #')}{/if}
            </span>
          {:else if column === 'percent'}
            <span
              class={cn(
                columnRule,
                'flex items-center justify-center',
                OUTLINE_COLUMN_META.percent.cellClass,
                status === 'done' ? 'text-success' : status === 'in-progress' ? 'text-info' : 'text-muted-foreground'
              )}
              title={formatItemStatus(status)}
              aria-label="{formatItemStatus(status)}, {formatPercentComplete(percent)} complete"
            >
              {formatPercentComplete(percent)}
            </span>
          {:else if column === 'dates'}
            <span
              class={cn(columnRule, 'flex items-center justify-center', OUTLINE_COLUMN_META.dates.cellClass)}
              title={scheduled
                ? `${formatDayLabel(scheduled.startDate)} → ${formatDayLabel(scheduled.finishDate)}`
                : undefined}
            >
              {#if scheduled}
                {formatDayLabel(scheduled.startDate)}<span class="px-1 opacity-50">→</span>{formatDayLabel(
                  scheduled.finishDate
                )}
              {/if}
            </span>
          {:else if column === 'duration'}
            <span
              class={cn(
                columnRule,
                'flex items-center justify-center',
                OUTLINE_COLUMN_META.duration.cellClass,
                isGroup && 'text-muted-foreground/70'
              )}
            >
              {isGroup
                ? `${formatDerivedEffortDays(row.item)}d`
                : row.item.durationDays === 0
                  ? 'milestone'
                  : `${row.item.durationDays}d`}
            </span>
          {:else if column === 'jira'}
            {@const jira = jiraByItemId[row.item.id]}
            <span
              class={cn(columnRule, 'flex items-center justify-center', OUTLINE_COLUMN_META.jira.cellClass)}
              aria-label={row.item.jira
                ? `Jira status: ${
                    jira?.state === 'ready'
                      ? jira.issue.status
                      : jira?.state === 'loading'
                        ? 'Loading'
                        : jira?.state === 'error'
                          ? 'Unavailable'
                          : 'Not refreshed'
                  }`
                : undefined}
              title={jira?.state === 'ready' ? jira.issue.status : undefined}
            >
              {#if row.item.jira}
                {jira?.state === 'ready'
                  ? jira.issue.status
                  : jira?.state === 'loading'
                    ? 'Loading…'
                    : jira?.state === 'error'
                      ? 'Unavailable'
                      : 'Not refreshed'}
              {/if}
            </span>
          {:else}
            {@const gh = githubByItemId[row.item.id]}
            {@const ghRefs = row.item.githubIssues ?? []}
            {@const ghReadyIssues =
              gh?.state === 'ready' ? gh.results.filter((entry) => entry.ok).map((entry) => entry.issue) : []}
            {@const ghPrTotal = ghReadyIssues.reduce((sum, entry) => sum + entry.pullRequests.length, 0)}
            {@const ghPrMerged = ghReadyIssues.reduce(
              (sum, entry) => sum + entry.pullRequests.filter((pr) => pr.state === 'merged').length,
              0
            )}
            {@const ghSummary = ghReadyIssues.length
              ? [
                  ghReadyIssues.map((entry) => entry.status ?? entry.state).join(', '),
                  ghPrTotal > 0 ? `${ghPrMerged}/${ghPrTotal} PRs` : ''
                ]
                  .filter(Boolean)
                  .join(' · ')
              : gh?.state === 'loading'
                ? 'Loading…'
                : gh?.state === 'error'
                  ? 'Unavailable'
                  : ghRefs.length
                    ? ghRefs.map(formatGitHubIssueRef).join(', ')
                    : ''}
            <span
              class={cn(columnRule, 'flex items-center justify-center', OUTLINE_COLUMN_META.github.cellClass)}
              aria-label={ghRefs.length ? `GitHub status: ${ghSummary || 'Not refreshed'}` : undefined}
              title={ghSummary || undefined}
            >
              {#if ghRefs.length}{ghSummary}{/if}
            </span>
          {/if}
        {/each}
      </div>
    {/each}
  </div>
</div>
