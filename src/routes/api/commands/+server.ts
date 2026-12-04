import { json } from '@sveltejs/kit';
import { parseBatchCommandRequest, WBS_COMMAND_CATALOG } from '$lib/commands';
import { adaptBatchCommandResponse } from '$lib/server/command-http';
import { executeBatchCommand } from '$lib/server/project-service';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => json(WBS_COMMAND_CATALOG);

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
  const parsed = parseBatchCommandRequest(input);
  if (!parsed.ok)
    return json(
      {
        ok: false,
        error: {
          code: 'invalid-command',
          message: parsed.error,
          ...(parsed.index === undefined ? {} : { index: parsed.index }),
          ...(parsed.field === undefined ? {} : { field: parsed.field })
        }
      },
      { status: 400 }
    );
  const result = await executeBatchCommand(projectFile, parsed.value.expectedRevision, parsed.value.commands);
  const response = adaptBatchCommandResponse(result);
  return json(response.body, { status: response.status });
};
