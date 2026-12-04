import { json } from '@sveltejs/kit';
import { parseCommandRequest } from '$lib/commands';
import { executeCommand, loadProject } from '$lib/server/project-service';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url }) => {
  const projectFile = url.searchParams.get('project');
  if (!projectFile)
    return json(
      { ok: false, error: { code: 'invalid-command', message: 'A project file is required.' } },
      { status: 400 }
    );
  const loaded = await loadProject(projectFile);
  return loaded.ok
    ? json({ ok: true, ...loaded.snapshot })
    : json(
        {
          ok: false,
          error: { code: 'project-not-found', message: loaded.error.message, details: loaded.error.details }
        },
        { status: 404 }
      );
};

export const POST: RequestHandler = async ({ request, url }) => {
  const projectFile = url.searchParams.get('project');
  if (!projectFile)
    return json(
      { ok: false, error: { code: 'invalid-command', message: 'A project file is required.' } },
      { status: 400 }
    );
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return json(
      { ok: false, error: { code: 'invalid-command', message: 'Request body must be valid JSON.' } },
      { status: 400 }
    );
  }
  const parsed = parseCommandRequest(input);
  if (!parsed.ok)
    return json({ ok: false, error: { code: 'invalid-command', message: parsed.error } }, { status: 400 });
  const result = await executeCommand(projectFile, parsed.value.expectedRevision, parsed.value.command);
  const status = result.ok
    ? 200
    : result.error.code === 'revision-conflict'
      ? 409
      : result.error.code === 'project-not-found'
        ? 404
        : result.error.code === 'operation-rejected'
          ? 422
          : 500;
  return json(result, { status });
};
