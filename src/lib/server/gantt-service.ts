import { buildPlannedGantt, type PlannedGantt } from '$lib/planned-gantt';
import { calculateSchedule, type ScheduleResult } from '$lib/scheduling';
import { type VisibleItem, type WbsProject } from '$lib/wbs';
import { estimatedScheduleDays } from '$lib/schedule-bounds';
import { loadProject } from './project-service';

export interface PreparedGantt {
  project: WbsProject;
  revision: string;
  schedule: ScheduleResult;
  rows: VisibleItem[];
  gantt: PlannedGantt;
}

export type PrepareGanttResult =
  | { ok: true; value: PreparedGantt }
  | {
      ok: false;
      error: { code: 'project-not-found' | 'render-too-large'; message: string; details?: string[] };
    };

export interface PrepareGanttOptions {
  /** Reject pathological export inputs before the scheduler performs date-by-date calculation. */
  maxEstimatedWorkDays?: number;
}

/** One authoritative calculation path shared by semantic JSON and image rendering. */
export async function prepareGantt(
  projectFile: string,
  options: PrepareGanttOptions = {}
): Promise<PrepareGanttResult> {
  const loaded = await loadProject(projectFile);
  if (!loaded.ok)
    return {
      ok: false,
      error: {
        code: 'project-not-found',
        message: loaded.error.message,
        ...(loaded.error.details ? { details: loaded.error.details } : {})
      }
    };
  const { project, revision } = loaded.snapshot;
  if (options.maxEstimatedWorkDays !== undefined && estimatedScheduleDays(project) > options.maxEstimatedWorkDays)
    return {
      ok: false,
      error: {
        code: 'render-too-large',
        message: 'The planned schedule is too large to render safely as one image.'
      }
    };
  const schedule = calculateSchedule(project);
  const planned = buildPlannedGantt(project, revision, schedule);
  return { ok: true, value: { project, revision, schedule, rows: planned.rows, gantt: planned.gantt } };
}
