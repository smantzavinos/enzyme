import { allItems, descendantIds, type Dependency, type WbsItem, type WbsProject } from './wbs';

export type ScheduleReason =
  | { type: 'project-start' }
  | { type: 'constraint'; itemId: string; date: string }
  | { type: 'dependency'; itemId: string; predecessorId: string; dependencyType: Dependency['type'] };

export interface ScheduledItem {
  startDate: string;
  finishDate: string;
  startOffsetDays: number;
  finishOffsetDays: number;
  reason: ScheduleReason;
  group: boolean;
  milestone: boolean;
}

export interface ScheduleDiagnostic {
  severity: 'error' | 'warning';
  code:
    | 'invalid-dependency'
    | 'duplicate-dependency'
    | 'hierarchy-dependency'
    | 'dependency-cycle'
    | 'empty-group'
    | 'missed-deadline';
  message: string;
  itemId?: string;
  /** Present only for a missed-deadline warning. */
  deadline?: string;
  /** The derived finish that exceeded the deadline. */
  finishDate?: string;
}

export interface ScheduleResult {
  items: Record<string, ScheduledItem>;
  projectStart: string;
  projectFinish?: string;
  diagnostics: ScheduleDiagnostic[];
}

const DAY_MS = 86_400_000;

function parseDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function formatDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function addCalendarDays(value: Date, days: number): Date {
  return new Date(value.getTime() + days * DAY_MS);
}

function calendar(project: WbsProject) {
  const weekdays = new Set<number>(project.schedule.workingWeekdays);
  const exceptions = new Set(project.schedule.nonWorkingDates);
  const isWorking = (date: Date) => weekdays.has(date.getUTCDay()) && !exceptions.has(formatDate(date));
  const nextWorking = (date: Date) => {
    let current = date;
    while (!isWorking(current)) current = addCalendarDays(current, 1);
    return current;
  };
  const start = nextWorking(parseDate(project.schedule.startDate));
  const offsetForDate = (value: string) => {
    const target = nextWorking(parseDate(value));
    if (target <= start) return 0;
    let offset = 0;
    for (let current = start; current < target; current = addCalendarDays(current, 1)) {
      if (isWorking(current)) offset += 1;
    }
    return offset;
  };
  const dateForDay = (day: number) => {
    let current = start;
    let remaining = Math.max(0, day);
    while (remaining > 0) {
      current = addCalendarDays(current, 1);
      if (isWorking(current)) remaining -= 1;
    }
    return formatDate(current);
  };
  return { start, offsetForDate, dateForDay };
}

function leaves(item: WbsItem): WbsItem[] {
  return item.children.length ? item.children.flatMap(leaves) : [item];
}

function itemIndex(project: WbsProject): Map<string, WbsItem> {
  return new Map(allItems(project).map((item) => [item.id, item]));
}

function entryLeaves(item: WbsItem, index: Map<string, WbsItem>): WbsItem[] {
  const members = descendantIds(item);
  const blocked = new Set<string>();
  for (const owner of allDescendants(item)) {
    for (const dependency of owner.dependencies) {
      if (!members.has(dependency.predecessorId)) continue;
      for (const leaf of leaves(owner)) blocked.add(leaf.id);
    }
  }
  const entries = leaves(item).filter((leaf) => !blocked.has(leaf.id));
  return entries.length ? entries : leaves(item).filter((leaf) => index.has(leaf.id));
}

function allDescendants(item: WbsItem): WbsItem[] {
  return [item, ...item.children.flatMap(allDescendants)];
}

function relationDiagnostics(project: WbsProject, index: Map<string, WbsItem>): ScheduleDiagnostic[] {
  const diagnostics: ScheduleDiagnostic[] = [];
  for (const item of allItems(project)) {
    const seen = new Set<string>();
    for (const dependency of item.dependencies) {
      const key = dependency.predecessorId;
      const predecessor = index.get(dependency.predecessorId);
      if (!predecessor || dependency.predecessorId === item.id) {
        diagnostics.push({
          severity: 'error',
          code: 'invalid-dependency',
          itemId: item.id,
          message: predecessor
            ? `“${item.title}” cannot depend on itself.`
            : `“${item.title}” references a predecessor that does not exist.`
        });
        continue;
      }
      if (seen.has(key)) {
        diagnostics.push({
          severity: 'error',
          code: 'duplicate-dependency',
          itemId: item.id,
          message: `“${item.title}” has more than one dependency on “${predecessor.title}”.`
        });
      }
      seen.add(key);
      if (descendantIds(item).has(predecessor.id) || descendantIds(predecessor).has(item.id)) {
        diagnostics.push({
          severity: 'error',
          code: 'hierarchy-dependency',
          itemId: item.id,
          message: `“${item.title}” cannot depend on its ancestor or descendant “${predecessor.title}”.`
        });
      }
    }
  }
  return diagnostics;
}

interface EffectiveDependency {
  owner: WbsItem;
  dependency: Dependency;
}

export function calculateSchedule(project: WbsProject): ScheduleResult {
  const index = itemIndex(project);
  const diagnostics = relationDiagnostics(project, index);
  const leafItems = allItems(project).filter((item) => item.children.length === 0);
  const incoming = new Map<string, EffectiveDependency[]>();
  const constraints = new Map<string, WbsItem[]>();
  const edges = new Map<string, Set<string>>(leafItems.map((item) => [item.id, new Set<string>()]));
  const indegree = new Map<string, number>(leafItems.map((item) => [item.id, 0]));

  for (const owner of allItems(project)) {
    const targets = entryLeaves(owner, index);
    if (owner.constraint) {
      for (const target of targets) constraints.set(target.id, [...(constraints.get(target.id) ?? []), owner]);
    }
    for (const dependency of owner.dependencies) {
      const predecessor = index.get(dependency.predecessorId);
      if (!predecessor) continue;
      for (const target of targets) {
        incoming.set(target.id, [...(incoming.get(target.id) ?? []), { owner, dependency }]);
        for (const source of leaves(predecessor)) {
          const outgoing = edges.get(source.id);
          if (!outgoing || outgoing.has(target.id)) continue;
          outgoing.add(target.id);
          indegree.set(target.id, (indegree.get(target.id) ?? 0) + 1);
        }
      }
    }
  }

  const queue = leafItems.filter((item) => indegree.get(item.id) === 0);
  const order: WbsItem[] = [];
  while (queue.length) {
    const item = queue.shift();
    if (!item) break;
    order.push(item);
    for (const target of edges.get(item.id) ?? []) {
      const remaining = (indegree.get(target) ?? 0) - 1;
      indegree.set(target, remaining);
      if (remaining === 0) {
        const targetItem = index.get(target);
        if (targetItem) queue.push(targetItem);
      }
    }
  }
  if (order.length !== leafItems.length) {
    diagnostics.push({
      severity: 'error',
      code: 'dependency-cycle',
      message: 'The dependency graph contains a direct or aggregate cycle.'
    });
  }

  const dates = calendar(project);
  const scheduled: Record<string, ScheduledItem> = {};
  const boundary = (item: WbsItem, edge: 'start' | 'finish'): number | undefined => {
    const values = leaves(item)
      .map((leaf) => scheduled[leaf.id])
      .filter((value): value is ScheduledItem => value !== undefined)
      .map((value) => (edge === 'start' ? value.startOffsetDays : value.finishOffsetDays));
    if (values.length !== leaves(item).length) return undefined;
    return edge === 'start' ? Math.min(...values) : Math.max(...values);
  };

  if (!diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
    for (const item of order) {
      let start = 0;
      let reason: ScheduleReason = { type: 'project-start' };
      for (const constrained of constraints.get(item.id) ?? []) {
        if (!constrained.constraint) continue;
        const candidate = dates.offsetForDate(constrained.constraint.date);
        if (candidate > start) {
          start = candidate;
          reason = { type: 'constraint', itemId: constrained.id, date: constrained.constraint.date };
        }
      }
      for (const effective of incoming.get(item.id) ?? []) {
        const predecessor = index.get(effective.dependency.predecessorId);
        if (!predecessor) continue;
        const edge = effective.dependency.type === 'finish-to-start' ? 'finish' : 'start';
        const predecessorBoundary = boundary(predecessor, edge);
        if (predecessorBoundary === undefined) continue;
        const candidate = predecessorBoundary + effective.dependency.lagDays;
        if (candidate > start) {
          start = candidate;
          reason = {
            type: 'dependency',
            itemId: effective.owner.id,
            predecessorId: predecessor.id,
            dependencyType: effective.dependency.type
          };
        }
      }
      const finish = start + item.durationDays;
      // A finish-to-start milestone occurs at a completion boundary. Display
      // that boundary on the inclusive working day it closes rather than as
      // the following working day.
      const displayStartDay =
        item.durationDays === 0 &&
        reason.type === 'dependency' &&
        reason.dependencyType === 'finish-to-start' &&
        start > 0
          ? Math.max(Math.ceil(start) - 1, 0)
          : Math.floor(start);
      scheduled[item.id] = {
        startDate: dates.dateForDay(displayStartDay),
        finishDate: dates.dateForDay(item.durationDays === 0 ? displayStartDay : Math.max(Math.ceil(finish) - 1, 0)),
        startOffsetDays: start,
        finishOffsetDays: finish,
        reason,
        group: false,
        milestone: item.durationDays === 0
      };
    }
  }

  const rollup = (item: WbsItem): ScheduledItem | undefined => {
    if (!item.children.length) return scheduled[item.id];
    const childSchedules = item.children.map(rollup).filter((value): value is ScheduledItem => value !== undefined);
    if (!childSchedules.length) {
      diagnostics.push({
        severity: 'warning',
        code: 'empty-group',
        itemId: item.id,
        message: `“${item.title}” is empty.`
      });
      return undefined;
    }
    const start = Math.min(...childSchedules.map((child) => child.startOffsetDays));
    const finish = Math.max(...childSchedules.map((child) => child.finishOffsetDays));
    const controlling = childSchedules.find((child) => child.startOffsetDays === start) ?? childSchedules[0];
    const result: ScheduledItem = {
      startDate: dates.dateForDay(Math.floor(start)),
      finishDate: dates.dateForDay(finish === start ? Math.floor(start) : Math.max(Math.ceil(finish) - 1, 0)),
      startOffsetDays: start,
      finishOffsetDays: finish,
      reason: controlling.reason,
      group: true,
      milestone: false
    };
    scheduled[item.id] = result;
    return result;
  };
  project.items.forEach(rollup);

  // Deadlines are persisted planning intent, never scheduling constraints. Walk in
  // WBS order after group roll-up so leaf, milestone, and derived group findings
  // are stable and each uses its derived inclusive finish date.
  for (const item of allItems(project)) {
    const scheduledItem = scheduled[item.id];
    if (!item.deadline || !scheduledItem || scheduledItem.finishDate <= item.deadline) continue;
    diagnostics.push({
      severity: 'warning',
      code: 'missed-deadline',
      itemId: item.id,
      deadline: item.deadline,
      finishDate: scheduledItem.finishDate,
      message: `“${item.title}” finishes on ${scheduledItem.finishDate}, after its deadline of ${item.deadline}.`
    });
  }

  const finishes = Object.values(scheduled).map((item) => item.finishOffsetDays);
  const projectFinishOffset = finishes.length ? Math.max(...finishes) : undefined;
  return {
    items: scheduled,
    projectStart: formatDate(dates.start),
    ...(projectFinishOffset === undefined
      ? {}
      : { projectFinish: dates.dateForDay(Math.max(Math.ceil(projectFinishOffset) - 1, 0)) }),
    diagnostics
  };
}
