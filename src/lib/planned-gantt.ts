import type { ScheduleDiagnostic, ScheduleReason, ScheduleResult } from './scheduling';
import {
  allItems,
  itemAssignees,
  itemPercentComplete,
  itemStatus,
  visibleItems,
  type Dependency,
  type Person,
  type VisibleItem,
  type WbsProject,
  type WorkItemStatus
} from './wbs';

export type PlannedGanttItemKind = 'task' | 'group' | 'milestone';

export interface PlannedGanttRow {
  itemId: string;
  parentId?: string;
  number: string;
  depth: number;
  title: string;
  kind: PlannedGanttItemKind;
  /** Persisted planning target; it does not influence derived dates. */
  deadline?: string;
  percentComplete: number;
  status: WorkItemStatus;
  assignees?: Person[];
  durationDays: number;
  startDate: string;
  finishDate: string;
  reason: ScheduleReason;
  dependencies: Dependency[];
}

export interface PlannedGantt {
  schemaVersion: 1;
  projectId: string;
  revision: string;
  title: string;
  projectStart: string;
  projectFinish?: string;
  rows: PlannedGanttRow[];
  diagnostics: ScheduleDiagnostic[];
}

export type PlannedGanttResponse =
  | { ok: true; gantt: PlannedGantt }
  | {
      ok: false;
      error: { code: 'invalid-request' | 'project-not-found'; message: string; details?: string[] };
    };

export interface PlannedGanttBuild {
  gantt: PlannedGantt;
  rows: VisibleItem[];
}

/** Build the stable semantic API representation without leaking rendering geometry. */
export function buildPlannedGantt(project: WbsProject, revision: string, schedule: ScheduleResult): PlannedGanttBuild {
  const rows = visibleItems(project, new Set(allItems(project).map((item) => item.id)));
  return {
    rows,
    gantt: {
      schemaVersion: 1,
      projectId: project.projectId,
      revision,
      title: project.title,
      projectStart: schedule.projectStart,
      ...(schedule.projectFinish ? { projectFinish: schedule.projectFinish } : {}),
      rows: rows.flatMap((row) => {
        const scheduled = schedule.items[row.item.id];
        if (!scheduled) return [];
        const assignees = itemAssignees(project.people ?? [], row.item);
        return [
          {
            itemId: row.item.id,
            ...(row.parentId ? { parentId: row.parentId } : {}),
            number: row.number,
            depth: row.depth,
            title: row.item.title,
            kind: scheduled.milestone ? 'milestone' : scheduled.group ? 'group' : 'task',
            ...(row.item.deadline ? { deadline: row.item.deadline } : {}),
            percentComplete: itemPercentComplete(row.item),
            status: itemStatus(row.item),
            ...(assignees.length ? { assignees } : {}),
            durationDays: scheduled.finishOffsetDays - scheduled.startOffsetDays,
            startDate: scheduled.startDate,
            finishDate: scheduled.finishDate,
            reason: structuredClone(scheduled.reason),
            dependencies: structuredClone(row.item.dependencies)
          }
        ];
      }),
      diagnostics: structuredClone(schedule.diagnostics)
    }
  };
}

export function parsePlannedGanttResponse(
  input: unknown
): { ok: true; value: PlannedGanttResponse } | { ok: false; error: string } {
  if (!isRecord(input) || typeof input.ok !== 'boolean') return { ok: false, error: 'Response must contain ok.' };
  if (!input.ok) {
    if (
      !isRecord(input.error) ||
      (input.error.code !== 'invalid-request' && input.error.code !== 'project-not-found') ||
      typeof input.error.message !== 'string' ||
      (input.error.details !== undefined &&
        (!Array.isArray(input.error.details) || !input.error.details.every((detail) => typeof detail === 'string')))
    )
      return { ok: false, error: 'Invalid planned Gantt error response.' };
    return {
      ok: true,
      value: {
        ok: false,
        error: {
          code: input.error.code,
          message: input.error.message,
          ...(input.error.details ? { details: input.error.details } : {})
        }
      }
    };
  }
  if (!isPlannedGantt(input.gantt)) return { ok: false, error: 'Invalid planned Gantt response.' };
  return { ok: true, value: { ok: true, gantt: input.gantt } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

function isReason(value: unknown): value is ScheduleReason {
  if (!isRecord(value) || typeof value.type !== 'string') return false;
  if (value.type === 'project-start') return true;
  if (value.type === 'constraint') return typeof value.itemId === 'string' && isDate(value.date);
  return (
    value.type === 'dependency' &&
    typeof value.itemId === 'string' &&
    typeof value.predecessorId === 'string' &&
    (value.dependencyType === 'finish-to-start' || value.dependencyType === 'start-to-start')
  );
}

function isDependency(value: unknown): value is Dependency {
  return (
    isRecord(value) &&
    typeof value.predecessorId === 'string' &&
    (value.type === 'finish-to-start' || value.type === 'start-to-start') &&
    typeof value.lagDays === 'number' &&
    Number.isFinite(value.lagDays) &&
    value.lagDays >= 0
  );
}

function isRow(value: unknown): value is PlannedGanttRow {
  return (
    isRecord(value) &&
    typeof value.itemId === 'string' &&
    (value.parentId === undefined || typeof value.parentId === 'string') &&
    typeof value.number === 'string' &&
    Number.isInteger(value.depth) &&
    typeof value.depth === 'number' &&
    value.depth > 0 &&
    typeof value.title === 'string' &&
    (value.kind === 'task' || value.kind === 'group' || value.kind === 'milestone') &&
    (value.deadline === undefined || isDate(value.deadline)) &&
    typeof value.percentComplete === 'number' &&
    Number.isFinite(value.percentComplete) &&
    value.percentComplete >= 0 &&
    value.percentComplete <= 100 &&
    (value.status === 'not-started' || value.status === 'in-progress' || value.status === 'done') &&
    typeof value.durationDays === 'number' &&
    Number.isFinite(value.durationDays) &&
    value.durationDays >= 0 &&
    isDate(value.startDate) &&
    isDate(value.finishDate) &&
    isReason(value.reason) &&
    Array.isArray(value.dependencies) &&
    value.dependencies.every(isDependency) &&
    (value.assignees === undefined ||
      (Array.isArray(value.assignees) &&
        value.assignees.every(
          (person) => isRecord(person) && typeof person.id === 'string' && typeof person.name === 'string'
        )))
  );
}

function isDiagnostic(value: unknown): value is ScheduleDiagnostic {
  return (
    isRecord(value) &&
    (value.severity === 'error' || value.severity === 'warning') &&
    (value.code === 'invalid-dependency' ||
      value.code === 'duplicate-dependency' ||
      value.code === 'hierarchy-dependency' ||
      value.code === 'dependency-cycle' ||
      value.code === 'empty-group' ||
      value.code === 'missed-deadline') &&
    typeof value.message === 'string' &&
    (value.itemId === undefined || typeof value.itemId === 'string') &&
    (value.code !== 'missed-deadline' ||
      (value.severity === 'warning' &&
        typeof value.itemId === 'string' &&
        isDate(value.deadline) &&
        isDate(value.finishDate) &&
        value.finishDate > value.deadline))
  );
}

function isPlannedGantt(value: unknown): value is PlannedGantt {
  return (
    isRecord(value) &&
    value.schemaVersion === 1 &&
    typeof value.projectId === 'string' &&
    typeof value.revision === 'string' &&
    typeof value.title === 'string' &&
    isDate(value.projectStart) &&
    (value.projectFinish === undefined || isDate(value.projectFinish)) &&
    Array.isArray(value.rows) &&
    value.rows.every(isRow) &&
    Array.isArray(value.diagnostics) &&
    value.diagnostics.every(isDiagnostic)
  );
}
