import { json } from '@sveltejs/kit';
import { prepareGantt } from '$lib/server/gantt-service';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url }) => {
  const projectFile = url.searchParams.get('project');
  if (!projectFile)
    return json(
      { ok: false, error: { code: 'invalid-request', message: 'A project file is required.' } },
      { status: 400 }
    );
  const result = await prepareGantt(projectFile);
  return result.ok
    ? json({ ok: true, gantt: result.value.gantt })
    : json({ ok: false, error: result.error }, { status: 404 });
};
