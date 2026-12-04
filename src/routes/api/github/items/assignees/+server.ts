import { json } from '@sveltejs/kit';
import { githubResultResponse, missingProjectResponse, parseJsonBody } from '$lib/server/github-http';
import { updateGitHubItemAssignees } from '$lib/server/github-service';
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
    !Array.isArray(obj.assignees) ||
    !obj.assignees.every((entry): entry is string => typeof entry === 'string')
  ) {
    return json(
      {
        ok: false,
        error: { code: 'invalid-request', message: 'repo, number, and assignees (string[]) are required.' }
      },
      { status: 400 }
    );
  }
  return githubResultResponse(
    await updateGitHubItemAssignees(projectFile, {
      repo: obj.repo,
      number: obj.number,
      assignees: obj.assignees
    })
  );
};
