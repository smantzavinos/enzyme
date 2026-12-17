import { changeBacklog, loadBacklog } from '$lib/server/backlog-service';
import { githubResultResponse, missingProjectResponse, parseJsonBody } from '$lib/server/github-http';
import type { RequestHandler } from './$types';
export const GET: RequestHandler = async ({ url }) => {
  const file = url.searchParams.get('project');
  return file ? githubResultResponse(await loadBacklog(file)) : missingProjectResponse();
};
export const POST: RequestHandler = async ({ url, request }) => {
  const file = url.searchParams.get('project');
  if (!file) return missingProjectResponse();
  const parsed = await parseJsonBody(request);
  if (!parsed.ok) return parsed.response;
  return githubResultResponse(await changeBacklog(file, parsed.value));
};
