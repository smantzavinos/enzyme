<script lang="ts">
  import { describeScheduleReason } from '$lib/explain';
  import { buildGanttModel, groupBracketPath, milestonePath, type GanttBar, type GanttZoomLevel } from '$lib/gantt';
  import type { ScheduleResult } from '$lib/scheduling';
  import { cn } from '$lib/utils';
  import type { VisibleItem, WbsProject } from '$lib/wbs';

  let {
    rows,
    project,
    schedule,
    rowHeight,
    today,
    zoom,
    selectedId,
    availableWidth,
    availableHeight,
    onSelect
  }: {
    rows: VisibleItem[];
    project: WbsProject;
    schedule: ScheduleResult;
    rowHeight: number;
    today: string;
    /** Discrete zoom stop: sets column width and ruler detail. */
    zoom: GanttZoomLevel;
    selectedId?: string;
    /** Space left by the outline, so the chart always fills the board. */
    availableWidth: number;
    availableHeight: number;
    onSelect: (itemId: string) => void;
  } = $props();

  const RULER_HEIGHT = 52;
  const model = $derived(
    buildGanttModel(project, schedule, rows, {
      rowHeight,
      today,
      zoom,
      minWidth: availableWidth,
      minHeight: availableHeight - RULER_HEIGHT
    })
  );

  /**
   * The chart is a decorative mirror of the outline: it is aria-hidden and every
   * value it shows is also available as text in the tree and planning panel.
   */
  let hovered = $state<GanttBar | undefined>();

  const barHeight = $derived(Math.min(18, model.rowHeight - 14));

  /** Maps a pointer position to the bar whose row it falls in. */
  function rowAt(offsetY: number): GanttBar | undefined {
    const rowIndex = Math.floor(offsetY / model.rowHeight);
    return model.bars.find((bar) => bar.rowIndex === rowIndex);
  }
</script>

<!--
  Not a scroll container: the board scrolls, so chart rows stay locked to their
  outline rows and the horizontal scrollbar stays reachable at the board edge.
-->
<div class="relative shrink-0 self-start" data-testid="gantt" style="width: {model.width}px">
  <!-- Ruler: DOM, so it can stay sticky and truncate month labels. Clipped,
       because the axis may carry a partial day column past the pane edge. -->
  <div class="sticky top-0 z-20 h-[3.25rem] overflow-hidden border-b border-border bg-surface">
    <div class="relative h-7 border-b border-border/70">
      {#each model.bands as band (band.key)}
        <span
          class="absolute top-0 flex h-7 items-center truncate px-2 text-[0.7rem] font-semibold tracking-wide text-muted-foreground"
          style="left: {band.x}px; width: {band.width}px">{band.label}</span
        >
      {/each}
    </div>
    <div class="relative h-6">
      {#each model.ticks as tick (tick.key)}
        <span
          class={cn(
            'absolute top-0 flex h-6 items-center justify-center truncate text-[0.65rem] tabular-nums',
            tick.muted ? 'text-muted-foreground/45' : 'text-muted-foreground'
          )}
          style="left: {tick.x}px; width: {tick.width}px">{tick.label}</span
        >
      {/each}
    </div>
  </div>

  <!-- Plot: one SVG, one coordinate system, geometry straight from gantt.ts. -->
  <div class="relative">
    <!--
        The chart mirrors the accessible tree: it is aria-hidden, and every
        pointer affordance here duplicates a keyboard-reachable control.
      -->
    <svg
      width={model.width}
      height={model.backgroundHeight}
      data-row-count={model.bars.length}
      aria-hidden="true"
      class="block cursor-pointer"
      onpointermove={(event) => (hovered = rowAt(event.offsetY))}
      onpointerleave={() => (hovered = undefined)}
      onclick={(event) => {
        const bar = rowAt(event.offsetY);
        if (bar) onSelect(bar.itemId);
      }}
    >
      <defs>
        <marker
          id="gantt-arrow"
          markerUnits="userSpaceOnUse"
          markerWidth="7"
          markerHeight="7"
          refX="6"
          refY="3.5"
          orient="auto"
        >
          <path d="M0,1 L6,3.5 L0,6 z" class="fill-muted-foreground/70" />
        </marker>
      </defs>

      {#each model.nonWorkingDays as day (day.date)}
        <rect x={day.x} y="0" width={model.dayWidth} height={model.backgroundHeight} class="fill-surface-muted/60" />
      {/each}

      {#each model.bars as bar (bar.itemId)}
        <rect
          x="0"
          y={bar.centerY - model.rowHeight / 2}
          width={model.width}
          height={model.rowHeight}
          class={cn(
            'transition-[fill]',
            bar.itemId === selectedId
              ? 'fill-primary-soft/50'
              : hovered?.itemId === bar.itemId
                ? 'fill-accent/40'
                : 'fill-transparent'
          )}
        />
      {/each}

      <path d={model.gridPath} class="stroke-border/50" stroke-width="1" fill="none" />

      {#each model.bars as bar (bar.itemId)}
        <line
          x1="0"
          x2={model.width}
          y1={bar.centerY + model.rowHeight / 2}
          y2={bar.centerY + model.rowHeight / 2}
          class="stroke-border/60"
        />
      {/each}

      {#if model.todayX !== undefined}
        <line x1={model.todayX} x2={model.todayX} y1="0" y2={model.backgroundHeight} class="stroke-destructive/70" />
      {/if}

      {#each model.links as link (link.id)}
        <path
          d={link.path}
          fill="none"
          stroke-width="1.25"
          stroke-linejoin="round"
          marker-end="url(#gantt-arrow)"
          stroke-dasharray={link.type === 'start-to-start' ? '4 3' : undefined}
          class={cn(
            'transition-[stroke]',
            link.fromId === selectedId || link.toId === selectedId ? 'stroke-primary' : 'stroke-muted-foreground/55'
          )}
        />
      {/each}

      {#each model.bars as bar (bar.itemId)}
        {@const active = bar.itemId === selectedId}
        {#if bar.kind === 'milestone'}
          <path
            d={milestonePath(bar)}
            class={cn('stroke-surface transition-[fill]', active ? 'fill-primary' : 'fill-foreground/85')}
            stroke-width="2"
          />
        {:else if bar.kind === 'group'}
          <path d={groupBracketPath(bar)} class={cn(active ? 'fill-primary' : 'fill-foreground/70')} />
        {:else}
          {@const progressWidth = (bar.width * Math.min(100, Math.max(0, bar.percentComplete))) / 100}
          <rect
            x={bar.x}
            y={bar.centerY - barHeight / 2}
            width={bar.width}
            height={barHeight}
            rx="5"
            class={cn(
              'transition-[fill]',
              active ? 'fill-primary/35' : hovered?.itemId === bar.itemId ? 'fill-primary/30' : 'fill-primary/20'
            )}
          />
          {#if progressWidth > 0}
            <rect
              x={bar.x}
              y={bar.centerY - barHeight / 2}
              width={progressWidth}
              height={barHeight}
              rx="5"
              class={cn(
                'transition-[fill]',
                active ? 'fill-primary' : hovered?.itemId === bar.itemId ? 'fill-primary/80' : 'fill-primary/65'
              )}
            />
          {/if}
        {/if}
      {/each}

      <!-- No hit areas needed: pointer position maps directly to a row. -->
    </svg>

    {#if hovered}
      {@const scheduled = schedule.items[hovered.itemId]}
      <div
        class="pointer-events-none absolute z-30 max-w-72 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs leading-relaxed shadow-lg shadow-black/10"
        style="left: {hovered.x}px; top: {hovered.centerY + model.rowHeight / 2 + 8}px"
      >
        <p class="font-medium">{hovered.number} {hovered.title}</p>
        <p class="mt-0.5 tabular-nums">{hovered.startDate} → {hovered.finishDate}</p>
        <p class="mt-0.5 tabular-nums text-muted-foreground">{Math.round(hovered.percentComplete)}% complete</p>
        {#if scheduled}
          <p class="mt-0.5 text-muted-foreground">{describeScheduleReason(project, scheduled.reason)}</p>
        {/if}
      </div>
    {/if}
  </div>
</div>
