import { json } from '@sveltejs/kit';
import { githubResultResponse, missingProjectResponse, parseJsonBody } from '$lib/server/github-http';
import { updateGitHubItemStatus } from '$lib/server/github-service';
import type { RequestHandler } from './$types';

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

export const POST: RequestHandler = async ({ request, url }) => {
  const projectFile = url.searchParams.get('project');
  if (!projectFile) return missingProjectResponse();
  const parsedBody = await parseJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;
  const obj = record(parsedBody.value);
  if (
    !obj ||
    typeof obj.repo !== 'string' ||
    typeof obj.number !== 'number' ||
    !Number.isInteger(obj.number) ||
    obj.number < 1 ||
    typeof obj.statusOptionId !== 'string' ||
    !obj.statusOptionId.trim() ||
    (obj.projectItemId !== undefined && typeof obj.projectItemId !== 'string')
  ) {
    return json(
      {
        ok: false,
        error: { code: 'invalid-request', message: 'repo, number, and statusOptionId are required.' }
      },
      { status: 400 }
    );
  }
  return githubResultResponse(
    await updateGitHubItemStatus(projectFile, {
      repo: obj.repo,
      number: obj.number,
      ...(typeof obj.projectItemId === 'string' ? { projectItemId: obj.projectItemId } : {}),
      statusOptionId: obj.statusOptionId
    })
  );
};
