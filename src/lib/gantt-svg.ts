import { buildGanttModel, groupBracketPath, milestonePath, type GanttZoomLevel } from './gantt';
import type { ScheduleResult } from './scheduling';
import type { VisibleItem, WbsProject } from './wbs';

export type GanttSvgTheme = 'light' | 'dark';

export interface GanttSvgOptions {
  zoom: GanttZoomLevel;
  width: number;
  theme: GanttSvgTheme;
}

const LABEL_WIDTH = 340;
const TITLE_HEIGHT = 64;
const RULER_HEIGHT = 52;
const ROW_HEIGHT = 36;
const MAX_RENDER_DAYS = 10_000;
const MAX_RENDER_WIDTH = 100_000;

export class GanttSvgTooLargeError extends Error {
  constructor() {
    super('The planned schedule is too large to render safely as one image.');
    this.name = 'GanttSvgTooLargeError';
  }
}

const palettes = {
  light: {
    background: '#ffffff',
    surface: '#f8fafc',
    muted: '#64748b',
    foreground: '#172033',
    border: '#d9e0ea',
    nonWorking: '#eef2f7',
    primary: '#335eea',
    link: '#64748b'
  },
  dark: {
    background: '#111827',
    surface: '#182235',
    muted: '#9aa8bc',
    foreground: '#edf2f8',
    border: '#344156',
    nonWorking: '#1d293b',
    primary: '#7c9cff',
    link: '#9aa8bc'
  }
} as const;

function escapeXml(value: string): string {
  const xmlSafe = [...value]
    .map((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      const valid =
        codePoint === 0x09 ||
        codePoint === 0x0a ||
        codePoint === 0x0d ||
        (codePoint >= 0x20 && codePoint <= 0xd7ff) ||
        (codePoint >= 0xe000 && codePoint <= 0xfffd) ||
        (codePoint >= 0x10000 && codePoint <= 0x10ffff);
      return valid ? character : '\uFFFD';
    })
    .join('');
  return xmlSafe
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function text(value: string, x: number, y: number, attributes = ''): string {
  return `<text x="${x}" y="${y}" ${attributes}>${escapeXml(value)}</text>`;
}

/** Render a standalone, deterministic SVG containing both WBS labels and timeline geometry. */
export function renderGanttSvg(
  project: WbsProject,
  schedule: ScheduleResult,
  rows: VisibleItem[],
  options: GanttSvgOptions
): string {
  const colors = palettes[options.theme];
  const requestedChartWidth = Math.max(1, options.width - LABEL_WIDTH);
  const projectSpan = schedule.projectFinish
    ? Math.round(
        (Date.parse(`${schedule.projectFinish}T00:00:00.000Z`) - Date.parse(`${schedule.projectStart}T00:00:00.000Z`)) /
          86_400_000
      )
    : 0;
  if (projectSpan > MAX_RENDER_DAYS) throw new GanttSvgTooLargeError();
  const model = buildGanttModel(project, schedule, rows, {
    zoom: options.zoom,
    rowHeight: ROW_HEIGHT,
    minWidth: requestedChartWidth
  });
  const width = LABEL_WIDTH + model.width;
  if (model.days.length > MAX_RENDER_DAYS || width > MAX_RENDER_WIDTH) throw new GanttSvgTooLargeError();
  const plotTop = TITLE_HEIGHT + RULER_HEIGHT;
  const height = plotTop + Math.max(model.height, ROW_HEIGHT);
  const parts: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title description">`,
    `<title id="title">${escapeXml(project.title)} planned Gantt chart</title>`,
    `<desc id="description">${rows.length} work items scheduled from ${escapeXml(schedule.projectStart)}${schedule.projectFinish ? ` to ${escapeXml(schedule.projectFinish)}` : ''}.</desc>`,
    `<rect width="${width}" height="${height}" fill="${colors.background}"/>`,
    `<defs><marker id="arrow" markerUnits="userSpaceOnUse" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0,1 L6,3.5 L0,6 z" fill="${colors.link}"/></marker><clipPath id="labels"><rect width="${LABEL_WIDTH - 12}" height="${height}"/></clipPath></defs>`,
    `<g font-family="Inter, ui-sans-serif, sans-serif">`,
    text(project.title, 18, 29, `font-size="18" font-weight="700" fill="${colors.foreground}"`),
    text(
      schedule.projectFinish ? `${schedule.projectStart} – ${schedule.projectFinish}` : schedule.projectStart,
      18,
      49,
      `font-size="11" fill="${colors.muted}"`
    ),
    `<rect x="0" y="${TITLE_HEIGHT}" width="${width}" height="${RULER_HEIGHT}" fill="${colors.surface}"/>`,
    `<line x1="0" x2="${width}" y1="${TITLE_HEIGHT}" y2="${TITLE_HEIGHT}" stroke="${colors.border}"/>`,
    `<line x1="0" x2="${width}" y1="${plotTop}" y2="${plotTop}" stroke="${colors.border}"/>`,
    text('Work breakdown structure', 18, TITLE_HEIGHT + 31, `font-size="11" font-weight="600" fill="${colors.muted}"`)
  ];

  for (const band of model.bands)
    parts.push(
      text(
        band.label,
        LABEL_WIDTH + band.x + 8,
        TITLE_HEIGHT + 19,
        `font-size="10" font-weight="600" fill="${colors.muted}"`
      )
    );
  for (const tick of model.ticks)
    parts.push(
      text(
        tick.label,
        LABEL_WIDTH + tick.x + tick.width / 2,
        TITLE_HEIGHT + 43,
        `font-size="9" text-anchor="middle" fill="${colors.muted}"`
      )
    );

  for (const day of model.nonWorkingDays)
    parts.push(
      `<rect x="${LABEL_WIDTH + day.x}" y="${plotTop}" width="${model.dayWidth}" height="${Math.max(model.height, ROW_HEIGHT)}" fill="${colors.nonWorking}"/>`
    );

  for (const tick of model.ticks)
    parts.push(
      `<line x1="${LABEL_WIDTH + tick.x}" x2="${LABEL_WIDTH + tick.x}" y1="${plotTop}" y2="${height}" stroke="${colors.border}" stroke-opacity="0.65"/>`
    );

  rows.forEach((row, index) => {
    const centerY = plotTop + index * ROW_HEIGHT + ROW_HEIGHT / 2;
    const bottom = plotTop + (index + 1) * ROW_HEIGHT;
    parts.push(
      `<line x1="0" x2="${width}" y1="${bottom}" y2="${bottom}" stroke="${colors.border}" stroke-opacity="0.7"/>`
    );
    parts.push(
      text(
        `${row.number}  ${row.item.title}`,
        18 + Math.max(0, row.depth - 1) * 16,
        centerY + 4,
        `clip-path="url(#labels)" font-size="11" font-weight="${row.item.children.length ? 600 : 400}" fill="${colors.foreground}"`
      )
    );
  });

  parts.push(
    `<line x1="${LABEL_WIDTH}" x2="${LABEL_WIDTH}" y1="${TITLE_HEIGHT}" y2="${height}" stroke="${colors.border}"/>`
  );

  for (const link of model.links)
    parts.push(
      `<path d="${link.path}" transform="translate(${LABEL_WIDTH} ${plotTop})" fill="none" stroke="${colors.link}" stroke-width="1.25" stroke-linejoin="round" marker-end="url(#arrow)"${link.type === 'start-to-start' ? ' stroke-dasharray="4 3"' : ''}/>`
    );

  for (const bar of model.bars) {
    const yOffset = plotTop;
    if (bar.kind === 'milestone')
      parts.push(
        `<path d="${milestonePath(bar)}" transform="translate(${LABEL_WIDTH} ${yOffset})" fill="${colors.primary}"/>`
      );
    else if (bar.kind === 'group')
      parts.push(
        `<path d="${groupBracketPath(bar)}" transform="translate(${LABEL_WIDTH} ${yOffset})" fill="${colors.foreground}" fill-opacity="0.8"/>`
      );
    else {
      parts.push(
        `<rect x="${LABEL_WIDTH + bar.x}" y="${yOffset + bar.centerY - 8}" width="${bar.width}" height="16" rx="4" fill="${colors.primary}" fill-opacity="0.35"/>`
      );
      const progressWidth = (bar.width * Math.min(100, Math.max(0, bar.percentComplete))) / 100;
      if (progressWidth > 0)
        parts.push(
          `<rect x="${LABEL_WIDTH + bar.x}" y="${yOffset + bar.centerY - 8}" width="${progressWidth}" height="16" rx="4" fill="${colors.primary}"/>`
        );
    }
  }

  parts.push('</g></svg>');
  return parts.join('');
}
