import { json } from '@sveltejs/kit';
import { parseJiraRefreshRequest } from '$lib/jira';
import { refreshJira } from '$lib/server/jira-service';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, url }) => {
  const projectFile = url.searchParams.get('project');
  if (!projectFile)
    return json(
      { ok: false, error: { code: 'invalid-request', message: 'A project file is required.' } },
      { status: 400 }
    );
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return json(
      { ok: false, error: { code: 'invalid-request', message: 'Request body must be valid JSON.' } },
      { status: 400 }
    );
  }
  const parsed = parseJiraRefreshRequest(input);
  if (!parsed.ok)
    return json({ ok: false, error: { code: 'invalid-request', message: parsed.error } }, { status: 400 });
  const result = await refreshJira(projectFile, parsed.value.itemIds);
  if (result.ok) return json(result);
  const status =
    result.error.code === 'project-not-found' ? 404 : result.error.code === 'jira-not-configured' ? 503 : 502;
  return json(result, { status });
};
