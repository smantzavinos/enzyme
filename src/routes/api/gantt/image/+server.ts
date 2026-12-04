import { isGanttZoomLevel } from '$lib/gantt';
import { GanttSvgTooLargeError, renderGanttSvg, type GanttSvgTheme } from '$lib/gantt-svg';
import { prepareGantt } from '$lib/server/gantt-service';
import type { RequestHandler } from './$types';

const DEFAULT_WIDTH = 1200;
const MIN_WIDTH = 640;
const MAX_WIDTH = 4000;

function error(message: string, status: number): Response {
  return Response.json({ ok: false, error: { code: 'invalid-request', message } }, { status });
}

export const GET: RequestHandler = async ({ url }) => {
  const projectFile = url.searchParams.get('project');
  if (!projectFile) return error('A project file is required.', 400);

  const format = url.searchParams.get('format') ?? 'svg';
  if (format !== 'svg') return error('Only the svg image format is currently supported.', 400);

  const zoomInput = url.searchParams.get('zoom') ?? 'week';
  if (!isGanttZoomLevel(zoomInput)) return error('Zoom must be quarter, month, week, or day.', 400);

  const themeInput = url.searchParams.get('theme') ?? 'light';
  if (themeInput !== 'light' && themeInput !== 'dark') return error('Theme must be light or dark.', 400);
  const theme: GanttSvgTheme = themeInput;

  const widthInput = url.searchParams.get('width');
  const width = widthInput === null ? DEFAULT_WIDTH : Number(widthInput);
  if (!Number.isInteger(width) || width < MIN_WIDTH || width > MAX_WIDTH)
    return error(`Width must be a whole number from ${MIN_WIDTH} through ${MAX_WIDTH}.`, 400);

  const result = await prepareGantt(projectFile, { maxEstimatedWorkDays: 10_000 });
  if (!result.ok)
    return Response.json(
      { ok: false, error: result.error },
      { status: result.error.code === 'render-too-large' ? 422 : 404 }
    );

  let svg: string;
  try {
    svg = renderGanttSvg(result.value.project, result.value.schedule, result.value.rows, {
      zoom: zoomInput,
      width,
      theme
    });
  } catch (reason) {
    if (reason instanceof GanttSvgTooLargeError)
      return Response.json(
        { ok: false, error: { code: 'render-too-large', message: reason.message } },
        { status: 422 }
      );
    throw reason;
  }
  return new Response(svg, {
    headers: {
      'content-type': 'image/svg+xml; charset=utf-8',
      'content-disposition': `inline; filename="${projectFile.replace(/\.json$/i, '')}-gantt.svg"`,
      'cache-control': 'no-store'
    }
  });
};
