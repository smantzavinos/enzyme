export const OUTLINE_COLUMN_IDS = ['assignees', 'labels', 'percent', 'dates', 'duration', 'jira', 'github'] as const;

export type OutlineColumnId = (typeof OUTLINE_COLUMN_IDS)[number];

export const DEFAULT_OUTLINE_COLUMNS: OutlineColumnId[] = ['percent', 'duration'];

export const OUTLINE_COLUMNS_STORAGE_KEY = 'enzyme-outline-columns';
export const LEGACY_SHOW_JIRA_STATUS_KEY = 'enzyme-show-jira-status';

const COLUMN_IDS = new Set<string>(OUTLINE_COLUMN_IDS);

export type OutlineColumnWidths = Partial<Record<OutlineColumnId, number>>;

export interface OutlineColumnLayout {
  columns: OutlineColumnId[];
  widths: OutlineColumnWidths;
}

export const OUTLINE_COLUMN_META: Record<
  OutlineColumnId,
  {
    label: string;
    headerClass: string;
    cellClass: string;
    defaultWidthPx: number;
    minWidthPx: number;
    maxWidthPx: number;
  }
> = {
  assignees: {
    label: 'People',
    headerClass: 'min-w-0 truncate text-center',
    cellClass: 'min-w-0 truncate text-center text-[0.65rem] text-muted-foreground',
    defaultWidthPx: 112,
    minWidthPx: 64,
    maxWidthPx: 280
  },
  labels: {
    label: 'Labels',
    headerClass: 'min-w-0 truncate text-center',
    cellClass: 'min-w-0 truncate text-center text-[0.65rem] text-accent-foreground',
    defaultWidthPx: 96,
    minWidthPx: 56,
    maxWidthPx: 240
  },
  percent: {
    label: 'Progress',
    headerClass: 'truncate text-center',
    cellClass: 'truncate text-center text-[0.65rem] tabular-nums',
    defaultWidthPx: 72,
    minWidthPx: 48,
    maxWidthPx: 160
  },
  dates: {
    label: 'Dates',
    headerClass: 'truncate text-center',
    cellClass: 'min-w-0 truncate text-center text-[0.7rem] text-muted-foreground tabular-nums',
    defaultWidthPx: 156,
    minWidthPx: 96,
    maxWidthPx: 280
  },
  duration: {
    label: 'Effort',
    headerClass: 'truncate text-center',
    cellClass: 'truncate text-center text-[0.7rem] tabular-nums text-muted-foreground',
    defaultWidthPx: 68,
    minWidthPx: 48,
    maxWidthPx: 140
  },
  jira: {
    label: 'Jira',
    headerClass: 'min-w-0 truncate text-center',
    cellClass: 'min-w-0 truncate text-center text-[0.7rem] text-muted-foreground',
    defaultWidthPx: 96,
    minWidthPx: 56,
    maxWidthPx: 200
  },
  github: {
    label: 'GitHub',
    headerClass: 'min-w-0 truncate text-center',
    cellClass: 'min-w-0 truncate text-center text-[0.7rem] text-muted-foreground',
    defaultWidthPx: 148,
    minWidthPx: 72,
    maxWidthPx: 260
  }
};

export function isOutlineColumnId(value: unknown): value is OutlineColumnId {
  return typeof value === 'string' && COLUMN_IDS.has(value);
}

function parseColumnList(value: unknown): OutlineColumnId[] {
  if (!Array.isArray(value)) return [];
  const columns: OutlineColumnId[] = [];
  const seen = new Set<OutlineColumnId>();
  value.forEach((entry) => {
    if (!isOutlineColumnId(entry) || seen.has(entry)) return;
    seen.add(entry);
    columns.push(entry);
  });
  return columns;
}

function parseColumnWidths(value: unknown): OutlineColumnWidths {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const widths: OutlineColumnWidths = {};
  Object.entries(value).forEach(([key, raw]) => {
    if (!isOutlineColumnId(key) || typeof raw !== 'number' || !Number.isFinite(raw)) return;
    widths[key] = clampOutlineColumnWidth(key, raw);
  });
  return widths;
}

export function parseOutlineLayout(stored: string | null, migrateJira = false): OutlineColumnLayout {
  if (stored) {
    try {
      const parsed: unknown = JSON.parse(stored);
      if (Array.isArray(parsed)) {
        const columns = parseColumnList(parsed);
        if (columns.length) return { columns, widths: {} };
      } else if (parsed && typeof parsed === 'object') {
        const record = parsed as Record<string, unknown>;
        const columns = parseColumnList(record.columns);
        if (columns.length) return { columns, widths: parseColumnWidths(record.widths) };
      }
    } catch {
      /* fall through to defaults */
    }
  }
  const columns: OutlineColumnId[] =
    migrateJira && !DEFAULT_OUTLINE_COLUMNS.includes('jira')
      ? [...DEFAULT_OUTLINE_COLUMNS, 'jira']
      : [...DEFAULT_OUTLINE_COLUMNS];
  return { columns, widths: {} };
}

export function parseOutlineColumns(stored: string | null, migrateJira = false): OutlineColumnId[] {
  return parseOutlineLayout(stored, migrateJira).columns;
}

export function serializeOutlineLayout(layout: OutlineColumnLayout): string {
  return JSON.stringify({ columns: layout.columns, widths: layout.widths });
}

export function clampOutlineColumnWidth(id: OutlineColumnId, width: number): number {
  const { minWidthPx, maxWidthPx } = OUTLINE_COLUMN_META[id];
  return Math.min(maxWidthPx, Math.max(minWidthPx, Math.round(width)));
}

export function outlineColumnWidthPx(id: OutlineColumnId, widths: OutlineColumnWidths): number {
  return widths[id] ?? OUTLINE_COLUMN_META[id].defaultWidthPx;
}

export function setOutlineColumnWidth(
  widths: OutlineColumnWidths,
  id: OutlineColumnId,
  width: number
): OutlineColumnWidths {
  const next = { ...widths };
  const clamped = clampOutlineColumnWidth(id, width);
  if (clamped === OUTLINE_COLUMN_META[id].defaultWidthPx) delete next[id];
  else next[id] = clamped;
  return next;
}

export function outlineGridTemplate(columns: readonly OutlineColumnId[], widths: OutlineColumnWidths = {}): string {
  return ['minmax(0, 1fr)', ...columns.map((id) => `${outlineColumnWidthPx(id, widths)}px`)].join(' ');
}

export function toggleOutlineColumn(
  columns: readonly OutlineColumnId[],
  id: OutlineColumnId,
  visible: boolean
): OutlineColumnId[] {
  const next = columns.filter((entry) => entry !== id);
  if (visible) next.push(id);
  return next;
}

export function moveOutlineColumn(
  columns: readonly OutlineColumnId[],
  id: OutlineColumnId,
  direction: -1 | 1
): OutlineColumnId[] {
  const index = columns.indexOf(id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= columns.length) return [...columns];
  const next = [...columns];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved);
  return next;
}
