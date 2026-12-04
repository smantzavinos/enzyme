import { githubResultResponse, missingProjectResponse } from '$lib/server/github-http';
import { getExecutionSnapshot } from '$lib/server/github-service';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url }) => {
  const projectFile = url.searchParams.get('project');
  if (!projectFile) return missingProjectResponse();
  const forceRefresh = url.searchParams.get('refresh') === '1' || url.searchParams.get('refresh') === 'true';
  return githubResultResponse(await getExecutionSnapshot(projectFile, { forceRefresh }));
};
