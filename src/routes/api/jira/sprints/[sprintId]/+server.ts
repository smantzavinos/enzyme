import { json } from '@sveltejs/kit';
import { listJiraSprintIssues } from '$lib/server/jira-service';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, url }) => {
  const projectFile = url.searchParams.get('project');
  if (!projectFile)
    return json(
      { ok: false, error: { code: 'invalid-request', message: 'A project file is required.' } },
      { status: 400 }
    );
  if (!/^\d+$/.test(params.sprintId))
    return json(
      { ok: false, error: { code: 'invalid-request', message: 'Sprint id must be a positive integer.' } },
      { status: 400 }
    );
  const sprintId = Number(params.sprintId);
  if (!Number.isInteger(sprintId) || sprintId <= 0)
    return json(
      { ok: false, error: { code: 'invalid-request', message: 'Sprint id must be a positive integer.' } },
      { status: 400 }
    );
  const result = await listJiraSprintIssues(projectFile, sprintId);
  if (result.ok) return json(result);
  const status =
    result.error.code === 'project-not-found' ? 404 : result.error.code === 'jira-not-configured' ? 503 : 502;
  return json(result, { status });
};
