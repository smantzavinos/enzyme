import type { GitHubExecutionItem, GitHubLinkedPullRequest, GitHubSingleSelectOption } from './github';
import { readPreference, writePreference } from './preferences';

export type ExecutionQueueLayout = 'board' | 'list';
export type ExecutionStageRole = 'backlog' | 'active' | 'done' | 'other';
export type ExecutionBadgeTone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'info';

export interface ExecutionStageColumn {
  id: string;
  name: string;
  optionId?: string;
  color?: string;
  role: ExecutionStageRole;
  items: GitHubExecutionItem[];
  totalCount: number;
  stalledCount: number;
}

const QUEUE_LAYOUT_STORAGE_KEY = 'enzyme-execution-queue-layout-v1';

export function parseQueueLayoutPreference(raw: string | null): ExecutionQueueLayout {
  return raw === 'list' ? 'list' : 'board';
}

export function readQueueLayoutPreference(): ExecutionQueueLayout {
  return parseQueueLayoutPreference(readPreference(QUEUE_LAYOUT_STORAGE_KEY));
}

export function writeQueueLayoutPreference(layout: ExecutionQueueLayout): void {
  writePreference(QUEUE_LAYOUT_STORAGE_KEY, layout);
}

function resolveStageRole(
  name: string,
  activeSet: ReadonlySet<string>,
  doneSet: ReadonlySet<string>
): ExecutionStageRole {
  const key = name.trim().toLowerCase();
  if (doneSet.has(key)) return 'done';
  if (activeSet.has(key)) return 'active';
  if (key === 'backlog' || key === 'ready' || key === 'todo' || key === 'to do' || key === 'triage') {
    return 'backlog';
  }
  return 'other';
}

export function buildStageColumns(params: {
  statusOptions: readonly GitHubSingleSelectOption[];
  activeStatusNames: readonly string[];
  doneStatusNames: readonly string[];
  allItems: readonly GitHubExecutionItem[];
  filteredItems: readonly GitHubExecutionItem[];
  stageFilter: string;
}): ExecutionStageColumn[] {
  const { statusOptions, activeStatusNames, doneStatusNames, allItems, filteredItems, stageFilter } = params;
  const activeSet = new Set(activeStatusNames.map((name) => name.trim().toLowerCase()));
  const doneSet = new Set(doneStatusNames.map((name) => name.trim().toLowerCase()));

  const columns: ExecutionStageColumn[] = [];
  const byName = new Map<string, ExecutionStageColumn>();

  for (const option of statusOptions) {
    const column: ExecutionStageColumn = {
      id: option.id,
      name: option.name,
      optionId: option.id,
      ...(option.color ? { color: option.color } : {}),
      role: resolveStageRole(option.name, activeSet, doneSet),
      items: [],
      totalCount: 0,
      stalledCount: 0
    };
    byName.set(option.name, column);
    columns.push(column);
  }

  let noStatusColumn: ExecutionStageColumn | undefined;
  const ensureNoStatus = (): ExecutionStageColumn => {
    if (!noStatusColumn) {
      noStatusColumn = {
        id: '__none__',
        name: 'No Status',
        role: 'other',
        items: [],
        totalCount: 0,
        stalledCount: 0
      };
    }
    return noStatusColumn;
  };

  const ensureUnknown = (stageName: string): ExecutionStageColumn => {
    const existing = byName.get(stageName);
    if (existing) return existing;
    const extra: ExecutionStageColumn = {
      id: `stage:${stageName}`,
      name: stageName,
      role: resolveStageRole(stageName, activeSet, doneSet),
      items: [],
      totalCount: 0,
      stalledCount: 0
    };
    byName.set(stageName, extra);
    columns.push(extra);
    return extra;
  };

  for (const item of allItems) {
    const stageName = item.issue.status;
    if (!stageName) {
      ensureNoStatus().totalCount += 1;
    } else {
      ensureUnknown(stageName).totalCount += 1;
    }
  }

  for (const item of filteredItems) {
    const stageName = item.issue.status;
    const target = stageName ? ensureUnknown(stageName) : ensureNoStatus();
    target.items.push(item);
    if (item.issue.stalled) {
      target.stalledCount += 1;
    }
  }

  if (noStatusColumn) {
    columns.push(noStatusColumn);
  }

  if (stageFilter === '__none__') {
    return [ensureNoStatus()];
  }
  if (stageFilter !== 'all') {
    return columns.filter((column) => column.name === stageFilter);
  }
  return columns;
}

/**
 * Map GitHub Project v2 single-select colors (or stage role) exclusively to
 * Enzyme semantic design tokens so light/dark themes remain consistent.
 */
export function stageDotColorClass(column: Pick<ExecutionStageColumn, 'color' | 'role'>): string {
  switch (column.color?.toUpperCase()) {
    case 'GREEN':
      return 'bg-success';
    case 'BLUE':
      return 'bg-info';
    case 'YELLOW':
    case 'ORANGE':
      return 'bg-warning';
    case 'RED':
    case 'PINK':
      return 'bg-destructive';
    case 'PURPLE':
      return 'bg-primary';
    case 'GRAY':
      return 'bg-muted-foreground';
    default:
      break;
  }

  switch (column.role) {
    case 'done':
      return 'bg-success';
    case 'active':
      return 'bg-info';
    case 'backlog':
    case 'other':
      return 'bg-muted-foreground';
  }
}

export function pullRequestSummaryTone(prs: readonly GitHubLinkedPullRequest[]): ExecutionBadgeTone {
  if (prs.length === 0) return 'neutral';
  const open = prs.filter((pr) => pr.state === 'open' || pr.state === 'draft');
  if (open.some((pr) => pr.checkState === 'failing' || pr.reviewState === 'changes-requested')) {
    return 'danger';
  }
  if (prs.every((pr) => pr.state === 'merged')) {
    return 'success';
  }
  if (open.some((pr) => pr.reviewState === 'review-required' || pr.requestedReviewers.length > 0)) {
    return 'warning';
  }
  return 'info';
}

export function assigneeInitials(handle: string, displayName?: string): string {
  const source = (displayName ?? '').trim();
  if (source) {
    const parts = source.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
    }
    return source.slice(0, 2).toUpperCase();
  }
  const cleanHandle = handle.replace(/^@/, '').trim();
  return cleanHandle.slice(0, 2).toUpperCase() || '?';
}

export function collectLinkedLabels(entry: GitHubExecutionItem): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const wbs of entry.linkedWbsItems) {
    for (const label of wbs.labels) {
      const normalized = label.toLowerCase();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        result.push(label);
      }
    }
  }
  return result.sort((a, b) => a.localeCompare(b));
}
