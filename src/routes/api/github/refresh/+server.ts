import { json } from '@sveltejs/kit';
import { parseGitHubRefreshRequest } from '$lib/github';
import { githubResultResponse, missingProjectResponse, parseJsonBody } from '$lib/server/github-http';
import { refreshGitHub } from '$lib/server/github-service';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, url }) => {
  const projectFile = url.searchParams.get('project');
  if (!projectFile) return missingProjectResponse();
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = parseGitHubRefreshRequest(body.value);
  if (!parsed.ok) {
    return json({ ok: false, error: { code: 'invalid-request', message: parsed.error } }, { status: 400 });
  }
  return githubResultResponse(await refreshGitHub(projectFile, parsed.value.itemIds));
};
