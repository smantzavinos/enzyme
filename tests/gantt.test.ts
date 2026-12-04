import { describe, expect, it } from 'vitest';
import rawSeed from '../data/example-project.json';
import { buildGanttModel, isGanttZoomLevel, stepGanttZoom, type GanttZoomLevel } from '../src/lib/gantt';
import { calculateSchedule } from '../src/lib/scheduling';
import { validateProject } from '../src/lib/validation';
import { allItems, visibleItems, type WbsProject } from '../src/lib/wbs';

function seedProject(): WbsProject {
  const validation = validateProject(structuredClone(rawSeed));
  if (!validation.ok) throw new Error(validation.errors.join('; '));
  return validation.value;
}

function model(project: WbsProject, today?: string) {
  const schedule = calculateSchedule(project);
  const rows = visibleItems(project, new Set(allItems(project).map((item) => item.id)));
  return { schedule, rows, gantt: buildGanttModel(project, schedule, rows, { dayWidth: 10, rowHeight: 20, today }) };
}

describe('gantt geometry', () => {
  it('builds a Monday-aligned axis that covers every scheduled bar', () => {
    const { gantt } = model(seedProject());

    expect(new Date(`${gantt.days[0].date}T00:00:00.000Z`).getUTCDay()).toBe(1);
    expect(gantt.days[0].date < '2026-08-03').toBe(true);
    expect(gantt.width).toBe(gantt.days.length * 10);
    expect(gantt.bars.every((bar) => bar.x >= 0 && bar.x + bar.width <= gantt.width)).toBe(true);
    expect(gantt.days.find((day) => day.date === '2026-08-08')?.weekend).toBe(true);
  });

  it('positions tasks, groups, and milestones from their fractional working-day offsets', () => {
    const project = seedProject();
    const { gantt } = model(project);
    const column = (date: string) => gantt.days.findIndex((day) => day.date === date);

    const group = gantt.bars.find((bar) => bar.itemId === project.items[0].id);
    const milestone = gantt.bars.find((bar) => bar.itemId === project.items[0].children[1].id);
    const task = gantt.bars.find((bar) => bar.itemId === project.items[0].children[0].id);

    // The 1.5-day leaf ends halfway through its finish date, and the group mirrors it.
    expect(task).toMatchObject({ kind: 'task', x: column('2026-08-03') * 10, width: 15 });
    expect(group).toMatchObject({ kind: 'group', x: column('2026-08-03') * 10, width: 15 });
    expect(milestone).toMatchObject({ kind: 'milestone', width: 0, x: (column('2026-08-04') + 0.5) * 10 });
    expect(task?.centerY).toBe(gantt.rowHeight * task!.rowIndex + gantt.rowHeight / 2);
  });

  it('places a whole-day finish-to-start milestone at its predecessor finish boundary', () => {
    const project = seedProject();
    const predecessor = project.items[0].children[0];
    const milestoneItem = project.items[0].children[1];
    predecessor.durationDays = 1;

    const { schedule, gantt } = model(project);
    const milestone = gantt.bars.find((bar) => bar.itemId === milestoneItem.id);
    const predecessorBar = gantt.bars.find((bar) => bar.itemId === predecessor.id);

    expect(schedule.items[milestoneItem.id]).toMatchObject({
      startDate: '2026-08-03',
      finishDate: '2026-08-03'
    });
    expect(milestone).toMatchObject({ kind: 'milestone', startDate: '2026-08-03', finishDate: '2026-08-03' });
    if (!milestone || !predecessorBar) throw new Error('Expected milestone and predecessor bars.');
    expect(milestone.x).toBe(predecessorBar.x + predecessorBar.width);
  });

  it('routes connectors from each predecessor to its successor', () => {
    const project = seedProject();
    const { gantt } = model(project);
    const successor = project.items[1];
    const predecessorId = successor.dependencies[0].predecessorId;

    const link = gantt.links.find((entry) => entry.toId === successor.id);
    const source = gantt.bars.find((bar) => bar.itemId === predecessorId)!;
    const target = gantt.bars.find((bar) => bar.itemId === successor.id)!;

    // The seed hands off with no gap, so the connector drops straight down.
    expect(link?.type).toBe('finish-to-start');
    expect(link?.path).toBe(`M ${source.x + source.width} ${source.centerY} V ${target.centerY - 5}`);
  });

  it('routes an elbow when the successor starts later than the predecessor finishes', () => {
    const project = seedProject();
    project.items[1].constraint = { type: 'start-no-earlier-than', date: '2026-08-12' };
    const { gantt } = model(project);

    const link = gantt.links.find((entry) => entry.toId === project.items[1].id);
    const source = gantt.bars.find((bar) => bar.itemId === link!.fromId)!;
    const target = gantt.bars.find((bar) => bar.itemId === project.items[1].id)!;

    expect(link?.path).toBe(
      `M ${source.x + source.width} ${source.centerY} H ${target.x - 10} V ${target.centerY} H ${target.x - 2}`
    );
  });

  it('only marks today when it falls inside the axis', () => {
    const project = seedProject();
    expect(model(project, '2026-08-05').gantt.todayX).toBe(
      model(project, '2026-08-05').gantt.days.find((day) => day.date === '2026-08-05')?.x
    );
    expect(model(project, '2030-01-01').gantt.todayX).toBeUndefined();
  });

  it('omits connectors whose predecessor is hidden by a collapsed group', () => {
    const project = seedProject();
    const nestedPredecessor = project.items[0].children[0];
    project.items[1].dependencies = [{ predecessorId: nestedPredecessor.id, type: 'finish-to-start', lagDays: 0 }];
    const schedule = calculateSchedule(project);

    const expandedRows = visibleItems(project, new Set([project.items[0].id]));
    const expandedLinks = buildGanttModel(project, schedule, expandedRows, { dayWidth: 10 }).links;
    expect(
      expandedLinks.some((link) => link.fromId === nestedPredecessor.id && link.toId === project.items[1].id)
    ).toBe(true);

    const collapsedRows = visibleItems(project, new Set());
    const collapsed = buildGanttModel(project, schedule, collapsedRows, { dayWidth: 10 });
    expect(collapsed.bars).toHaveLength(collapsedRows.length);
    expect(collapsed.links).toEqual([]);
  });

  it('fills the pane exactly rather than overflowing it by part of a day', () => {
    const project = seedProject();
    const schedule = calculateSchedule(project);
    const rows = visibleItems(project, new Set());
    const gantt = buildGanttModel(project, schedule, rows, { dayWidth: 30, minWidth: 716 });

    // A few pixels of overflow would pin the board's scrollbar permanently open.
    expect(gantt.width).toBe(716);
    // The axis still covers the pane, so the grid reaches the right-hand edge.
    expect(gantt.days.at(-1)?.x).toBeGreaterThanOrEqual(716 - 30);
  });
});

describe('gantt zoom stops', () => {
  function zoomed(level: GanttZoomLevel) {
    const project = seedProject();
    const schedule = calculateSchedule(project);
    const rows = visibleItems(project, new Set(allItems(project).map((item) => item.id)));
    return buildGanttModel(project, schedule, rows, { zoom: level, rowHeight: 20 });
  }

  it('steps through the stops and clamps at both extremes', () => {
    expect(stepGanttZoom('day', 1)).toBe('day');
    expect(stepGanttZoom('day', -1)).toBe('week');
    expect(stepGanttZoom('week', -2)).toBe('quarter');
    expect(stepGanttZoom('quarter', -1)).toBe('quarter');
    expect(stepGanttZoom('quarter', 3)).toBe('day');
  });

  it('accepts only known zoom levels from stored preferences', () => {
    expect(isGanttZoomLevel('week')).toBe(true);
    expect(isGanttZoomLevel('decade')).toBe(false);
    expect(isGanttZoomLevel(null)).toBe(false);
  });

  it('narrows the columns and coarsens the ruler as it zooms out', () => {
    const day = zoomed('day');
    const week = zoomed('week');
    const month = zoomed('month');

    expect(day.dayWidth).toBeGreaterThan(week.dayWidth);
    expect(week.dayWidth).toBeGreaterThan(month.dayWidth);
    // One tick per day, then per week, then per month: fewer, wider segments.
    expect(day.ticks.length).toBe(day.days.length);
    // A trailing partial unit is kept and clipped, so only the last may differ.
    expect(week.ticks.slice(0, -1).every((tick) => tick.width === week.dayWidth * 7)).toBe(true);
    expect(month.ticks.length).toBeLessThan(week.ticks.length);
    expect(month.ticks[0].label).toBe('Aug');
    expect(month.bands[0].label).toBe('2026');
    // The day axis starts on the Monday before the plan, hence the July band.
    expect(day.bands[0].label).toBe('Jul 2026');
    expect(day.bands[1].label).toBe('Aug 2026');
    // Gridlines follow the ruler, so the grid coarsens with the labels.
    expect(day.gridPath.split('M').length - 1).toBe(day.ticks.length);
    expect(month.gridPath.split('M').length - 1).toBe(month.ticks.length);
  });

  it('starts each level on a whole ruler unit and labels quarters', () => {
    expect(new Date(`${zoomed('day').days[0].date}T00:00:00.000Z`).getUTCDay()).toBe(1);
    expect(zoomed('month').days[0].date).toBe('2026-08-01');

    const quarter = zoomed('quarter');
    expect(quarter.days[0].date).toBe('2026-07-01');
    expect(quarter.ticks[0].label).toBe('Q3');
  });

  it('drops day shading and keeps bars visible once days are only pixels wide', () => {
    expect(zoomed('week').nonWorkingDays.length).toBeGreaterThan(0);
    // Per-day shading at this density would swamp the chart in stripes.
    expect(zoomed('quarter').nonWorkingDays).toEqual([]);
    expect(
      zoomed('quarter')
        .bars.filter((bar) => bar.kind !== 'milestone')
        .every((bar) => bar.width >= 2)
    ).toBe(true);
  });
});
