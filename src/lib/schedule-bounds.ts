import { allItems, type WbsProject } from './wbs';

const DAY_MS = 86_400_000;

/** Conservative work-calendar bound, checked before date-by-date scheduling. */
export function estimatedScheduleDays(project: WbsProject): number {
  const items = allItems(project);
  const effort = items.reduce(
    (sum, item) =>
      sum +
      (item.children.length ? 0 : item.durationDays) +
      item.dependencies.reduce((lagSum, dependency) => lagSum + dependency.lagDays, 0),
    project.schedule.nonWorkingDates.length
  );
  const start = Date.parse(`${project.schedule.startDate}T00:00:00.000Z`);
  let latest = start;
  for (const item of items) {
    if (item.constraint) latest = Math.max(latest, Date.parse(`${item.constraint.date}T00:00:00.000Z`));
  }
  // Valid calendars can have only one working weekday.
  return (latest - start) / DAY_MS + effort * 7;
}
