import { json } from '@sveltejs/kit';
import { listJiraSprints } from '$lib/server/jira-service';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url }) => {
  const projectFile = url.searchParams.get('project');
  if (!projectFile)
    return json(
      { ok: false, error: { code: 'invalid-request', message: 'A project file is required.' } },
      { status: 400 }
    );
  const result = await listJiraSprints(projectFile);
  if (result.ok) return json(result);
  const status =
    result.error.code === 'project-not-found'
      ? 404
      : result.error.code === 'jira-not-configured'
        ? 503
        : result.error.code === 'jira-board-not-found'
          ? 400
          : 502;
  return json(result, { status });
};
