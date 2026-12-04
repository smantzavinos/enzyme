import { json } from '@sveltejs/kit';
import { githubResultResponse, missingProjectResponse, parseJsonBody } from '$lib/server/github-http';
import { createAndLinkGitHubIssue } from '$lib/server/github-service';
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
    typeof obj.expectedRevision !== 'string' ||
    !obj.expectedRevision ||
    typeof obj.itemId !== 'string' ||
    !obj.itemId ||
    typeof obj.title !== 'string' ||
    !obj.title.trim() ||
    (obj.body !== undefined && typeof obj.body !== 'string') ||
    (obj.repo !== undefined && typeof obj.repo !== 'string') ||
    (obj.statusOptionId !== undefined && typeof obj.statusOptionId !== 'string') ||
    (obj.assignees !== undefined &&
      (!Array.isArray(obj.assignees) || !obj.assignees.every((entry) => typeof entry === 'string')))
  ) {
    return json(
      { ok: false, error: { code: 'invalid-request', message: 'Invalid create-and-link GitHub issue payload.' } },
      { status: 400 }
    );
  }
  return githubResultResponse(
    await createAndLinkGitHubIssue(projectFile, {
      expectedRevision: obj.expectedRevision,
      itemId: obj.itemId,
      title: obj.title,
      ...(typeof obj.body === 'string' ? { body: obj.body } : {}),
      ...(typeof obj.repo === 'string' ? { repo: obj.repo } : {}),
      ...(typeof obj.statusOptionId === 'string' ? { statusOptionId: obj.statusOptionId } : {}),
      ...(Array.isArray(obj.assignees) ? { assignees: obj.assignees } : {})
    })
  );
};
