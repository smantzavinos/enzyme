import type { ScheduleResult } from './scheduling';
import { itemPercentComplete, type VisibleItem, type WbsProject } from './wbs';

export interface GanttDay {
  /** ISO date (YYYY-MM-DD) of the column. */
  date: string;
  /** Pixel offset of the column from the left edge of the chart. */
  x: number;
  working: boolean;
  weekend: boolean;
}

/**
 * Zoom is a small set of designed stops rather than a continuous scale, because
 * each stop also changes the level of detail: the ruler units, the gridline
 * spacing, and whether individual non-working days are worth shading.
 * Ordered coarse to fine, so zooming in moves towards the end.
 */
export const GANTT_ZOOM_LEVELS = ['quarter', 'month', 'week', 'day'] as const;

export type GanttZoomLevel = (typeof GANTT_ZOOM_LEVELS)[number];

/** Calendar unit of one ruler segment. */
type TickUnit = 'day' | 'week' | 'month' | 'quarter' | 'year';

interface ZoomConfig {
  label: string;
  dayWidth: number;
  /** Lower ruler row, the gridlines, and the column the day labels describe. */
  minor: TickUnit;
  /** Upper ruler row, giving each minor tick its calendar context. */
  major: TickUnit;
  /**
   * Individual weekends are only legible while a day is a few pixels wide;
   * below that the shading degrades into noise across the whole chart.
   */
  shadeNonWorking: boolean;
}

export const GANTT_ZOOMS: Record<GanttZoomLevel, ZoomConfig> = {
  quarter: { label: 'Quarter', dayWidth: 2, minor: 'quarter', major: 'year', shadeNonWorking: false },
  month: { label: 'Month', dayWidth: 5, minor: 'month', major: 'year', shadeNonWorking: false },
  week: { label: 'Week', dayWidth: 12, minor: 'week', major: 'month', shadeNonWorking: true },
  day: { label: 'Day', dayWidth: 30, minor: 'day', major: 'month', shadeNonWorking: true }
};

export function isGanttZoomLevel(value: unknown): value is GanttZoomLevel {
  return GANTT_ZOOM_LEVELS.some((level) => level === value);
}

/** Steps the given number of stops, clamped to the coarsest and finest levels. */
export function stepGanttZoom(level: GanttZoomLevel, steps: number): GanttZoomLevel {
  const index = GANTT_ZOOM_LEVELS.indexOf(level) + steps;
  return GANTT_ZOOM_LEVELS[Math.min(Math.max(index, 0), GANTT_ZOOM_LEVELS.length - 1)];
}

/** One ruler segment: a day, week, month, quarter, or year of the axis. */
export interface GanttTick {
  key: string;
  x: number;
  width: number;
  label: string;
  /** Dimmed, because the segment is outside the working calendar. */
  muted: boolean;
}

export type GanttBarKind = 'task' | 'group' | 'milestone';

export interface GanttBar {
  itemId: string;
  title: string;
  number: string;
  kind: GanttBarKind;
  rowIndex: number;
  x: number;
  width: number;
  /** Vertical centre of the row, in pixels. */
  centerY: number;
  startDate: string;
  finishDate: string;
  percentComplete: number;
}

/** Summary-bar outline: a flat top rail with tapered end flags. */
export function groupBracketPath(bar: GanttBar): string {
  const top = bar.centerY - 4;
  const right = bar.x + bar.width;
  const flag = Math.min(6, bar.width / 2);
  return `M ${bar.x} ${top} H ${right} V ${top + 9} L ${right - flag} ${top + 3} H ${bar.x + flag} L ${bar.x} ${top + 9} Z`;
}

/** Diamond centred on the milestone date. */
export function milestonePath(bar: GanttBar, size = 7): string {
  return `M ${bar.x} ${bar.centerY - size} L ${bar.x + size} ${bar.centerY} L ${bar.x} ${bar.centerY + size} L ${bar.x - size} ${bar.centerY} Z`;
}

export interface GanttLink {
  id: string;
  fromId: string;
  toId: string;
  type: 'finish-to-start' | 'start-to-start';
  path: string;
}

export interface GanttModel {
  days: GanttDay[];
  /** Lower ruler row and gridlines, at the resolution of the zoom level. */
  ticks: GanttTick[];
  /** Upper ruler row, giving the minor ticks their calendar context. */
  bands: GanttTick[];
  zoom: GanttZoomLevel;
  bars: GanttBar[];
  links: GanttLink[];
  width: number;
  /** Height of the plotted rows. */
  height: number;
  /** Height of the grid background, which may exceed the plotted rows. */
  backgroundHeight: number;
  dayWidth: number;
  rowHeight: number;
  /** Single path with every vertical day gridline, drawn as one node. */
  gridPath: string;
  /** Columns that fall outside the working calendar, for background shading. */
  nonWorkingDays: GanttDay[];
  /** Pixel offset of today's column, when today falls inside the axis. */
  todayX?: number;
}

export interface GanttOptions {
  zoom?: GanttZoomLevel;
  /** Overrides the zoom level's column width; mainly for deterministic tests. */
  dayWidth?: number;
  rowHeight?: number;
  /** Injected so the "today" marker is deterministic in tests. */
  today?: string;
  /** Pad the axis so the grid fills at least this many pixels of pane width. */
  minWidth?: number;
  /** Extend the grid background to at least this many pixels of pane height. */
  minHeight?: number;
}

const DAY_MS = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parse(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`);
}

function format(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

/** Monday-aligned axis start keeps the week banding and month ruler tidy. */
function alignToWeekStart(time: number): number {
  const weekday = new Date(time).getUTCDay();
  return time - ((weekday + 6) % 7) * DAY_MS;
}

/** Starts the axis on a whole unit so the first ruler segment is never clipped. */
function alignToUnitStart(time: number, unit: TickUnit): number {
  const value = new Date(time);
  const year = value.getUTCFullYear();
  const month = value.getUTCMonth();
  switch (unit) {
    case 'day':
    case 'week':
      return alignToWeekStart(time);
    case 'month':
      return Date.UTC(year, month, 1);
    case 'quarter':
      return Date.UTC(year, month - (month % 3), 1);
    case 'year':
      return Date.UTC(year, 0, 1);
  }
}

function unitKey(time: number, unit: TickUnit): string {
  const value = new Date(time);
  const year = value.getUTCFullYear();
  const month = value.getUTCMonth();
  switch (unit) {
    case 'day':
      return format(time);
    case 'week':
      return format(alignToWeekStart(time));
    case 'month':
      return `${year}-${month}`;
    case 'quarter':
      return `${year}-Q${Math.floor(month / 3)}`;
    case 'year':
      return String(year);
  }
}

function unitLabel(time: number, unit: TickUnit): string {
  const value = new Date(time);
  switch (unit) {
    case 'day':
    case 'week':
      return String(value.getUTCDate());
    case 'month':
      return MONTHS[value.getUTCMonth()];
    case 'quarter':
      return `Q${Math.floor(value.getUTCMonth() / 3) + 1}`;
    case 'year':
      return String(value.getUTCFullYear());
  }
}

/** Upper ruler labels carry the year, since the minor row is only a number. */
function bandLabel(time: number, unit: TickUnit): string {
  const value = new Date(time);
  if (unit === 'month') return `${MONTHS[value.getUTCMonth()]} ${value.getUTCFullYear()}`;
  return unitLabel(time, unit);
}

/**
 * Collapses day columns into ruler segments of the given unit. A trailing
 * partial segment is kept and clipped, so the ruler always reaches the edge.
 */
function buildTicks(days: GanttDay[], unit: TickUnit, dayWidth: number, major: boolean): GanttTick[] {
  const ticks: GanttTick[] = [];
  for (const day of days) {
    const time = parse(day.date);
    const key = unitKey(time, unit);
    const previous = ticks.at(-1);
    if (previous?.key === key) {
      previous.width += dayWidth;
      continue;
    }
    ticks.push({
      key,
      x: day.x,
      width: dayWidth,
      label: major ? bandLabel(time, unit) : unitLabel(time, unit),
      // Only a day column represents exactly one calendar day's working state.
      muted: unit === 'day' && !day.working
    });
  }
  return ticks;
}

/**
 * Builds every pixel coordinate the Gantt view needs.
 *
 * Kept pure and framework-free so the geometry is unit-testable and the
 * component stays a thin renderer.
 */
export function buildGanttModel(
  project: WbsProject,
  schedule: ScheduleResult,
  rows: VisibleItem[],
  options: GanttOptions = {}
): GanttModel {
  const zoom = options.zoom ?? 'day';
  const zoomConfig = GANTT_ZOOMS[zoom];
  const dayWidth = options.dayWidth ?? zoomConfig.dayWidth;
  const rowHeight = options.rowHeight ?? 36;
  const workingWeekdays = new Set<number>(project.schedule.workingWeekdays);
  const nonWorking = new Set(project.schedule.nonWorkingDates);

  const dates = rows.flatMap((row) => {
    const item = schedule.items[row.item.id];
    return item ? [parse(item.startDate), parse(item.finishDate)] : [];
  });
  dates.push(parse(schedule.projectStart));
  if (schedule.projectFinish) dates.push(parse(schedule.projectFinish));

  const first = alignToUnitStart(Math.min(...dates) - 2 * DAY_MS, zoomConfig.minor);
  const last = Math.max(...dates) + 4 * DAY_MS;
  const spanDays = Math.round((last - first) / DAY_MS) + 1;
  const paneDays = options.minWidth ? Math.ceil(options.minWidth / dayWidth) : 0;
  const dayCount = Math.max(7, spanDays, paneDays);
  /**
   * The axis is drawn in whole day columns, but the reported width is exactly
   * the pane when the plan is narrower than it. Rounding up to a whole column
   * here would overflow the board by a few pixels and pin a scrollbar open.
   */
  const width = Math.max(Math.max(7, spanDays) * dayWidth, options.minWidth ?? 0);

  const days: GanttDay[] = [];
  for (let index = 0; index < dayCount; index += 1) {
    const time = first + index * DAY_MS;
    const date = format(time);
    const weekday = new Date(time).getUTCDay();
    days.push({
      date,
      x: index * dayWidth,
      weekend: !workingWeekdays.has(weekday),
      working: workingWeekdays.has(weekday) && !nonWorking.has(date)
    });
  }

  const columnFor = (date: string) => Math.round((parse(date) - first) / DAY_MS);
  const fraction = (value: number) => value - Math.floor(value);

  const bars: GanttBar[] = [];
  rows.forEach((row, rowIndex) => {
    const item = schedule.items[row.item.id];
    if (!item) return;
    /*
     * Offsets are fractional working days, so a 1.5-day task must end mid-column.
     * A whole-number finish offset means "end of the finish date".
     */
    const startFraction = fraction(item.startOffsetDays);
    const endsDisplayedMilestoneDay =
      item.milestone &&
      item.reason.type === 'dependency' &&
      item.reason.dependencyType === 'finish-to-start' &&
      item.startOffsetDays > 0 &&
      startFraction === 0;
    const startColumn = columnFor(item.startDate) + (endsDisplayedMilestoneDay ? 1 : startFraction);
    const finishFraction = fraction(item.finishOffsetDays);
    const finishColumn = columnFor(item.finishDate) + (finishFraction === 0 ? 1 : finishFraction);
    const x = startColumn * dayWidth;
    bars.push({
      itemId: row.item.id,
      title: row.item.title,
      number: row.number,
      kind: item.milestone ? 'milestone' : item.group ? 'group' : 'task',
      rowIndex,
      x,
      width: item.milestone ? 0 : Math.max(finishColumn * dayWidth - x, dayWidth * 0.4, 2),
      centerY: rowIndex * rowHeight + rowHeight / 2,
      startDate: item.startDate,
      finishDate: item.finishDate,
      percentComplete: itemPercentComplete(row.item)
    });
  });

  const barsById = new Map(bars.map((bar) => [bar.itemId, bar]));
  const links: GanttLink[] = [];
  for (const row of rows) {
    const target = barsById.get(row.item.id);
    if (!target) continue;
    for (const dependency of row.item.dependencies) {
      const source = barsById.get(dependency.predecessorId);
      if (!source) continue;
      links.push({
        id: `${dependency.predecessorId}->${row.item.id}`,
        fromId: dependency.predecessorId,
        toId: row.item.id,
        type: dependency.type,
        path: linkPath(source, target, dependency.type, rowHeight)
      });
    }
  }

  const todayX = options.today ? days.find((day) => day.date === options.today)?.x : undefined;
  const height = rows.length * rowHeight;
  const backgroundHeight = Math.max(height, options.minHeight ?? 0);
  const ticks = buildTicks(days, zoomConfig.minor, dayWidth, false);

  return {
    days,
    ticks,
    bands: buildTicks(days, zoomConfig.major, dayWidth, true),
    zoom,
    bars,
    links,
    width,
    height,
    backgroundHeight,
    dayWidth,
    rowHeight,
    gridPath: ticks.map((tick) => `M ${tick.x} 0 V ${backgroundHeight}`).join(' '),
    // Coarse levels drop day shading: see ZoomConfig.shadeNonWorking.
    nonWorkingDays: zoomConfig.shadeNonWorking ? days.filter((day) => !day.working) : [],
    todayX
  };
}

/**
 * Orthogonal connector routed like a desktop planning tool:
 * - a straight drop when the successor starts where the predecessor ends,
 * - a single elbow when there is horizontal room,
 * - otherwise a detour through the gap between the two rows.
 */
function linkPath(source: GanttBar, target: GanttBar, type: GanttLink['type'], rowHeight: number): string {
  const stub = 8;
  const startX = type === 'finish-to-start' ? source.x + source.width : source.x;
  const startY = source.centerY;
  const endX = target.x - 2;
  const endY = target.centerY;
  const turn = endX - stub;
  const approach = endY > startY ? endY - rowHeight / 4 : endY + rowHeight / 4;

  if (Math.abs(target.x - startX) <= stub) return `M ${startX} ${startY} V ${approach}`;

  if (type === 'start-to-start') {
    const lane = Math.min(startX, target.x) - stub;
    return `M ${startX} ${startY} H ${lane} V ${endY} H ${endX}`;
  }

  if (turn >= startX) return `M ${startX} ${startY} H ${turn} V ${endY} H ${endX}`;

  const lane = startY + (endY >= startY ? rowHeight / 2 : -rowHeight / 2);
  return `M ${startX} ${startY} h ${stub} V ${lane} H ${turn} V ${endY} H ${endX}`;
}
