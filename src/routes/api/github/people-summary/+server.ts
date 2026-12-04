import { githubResultResponse, missingProjectResponse } from '$lib/server/github-http';
import { getPeopleSummary } from '$lib/server/github-service';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url }) => {
  const projectFile = url.searchParams.get('project');
  if (!projectFile) return missingProjectResponse();
  const since = url.searchParams.get('since') ?? undefined;
  const until = url.searchParams.get('until') ?? undefined;
  const forceRefresh = url.searchParams.get('refresh') === '1' || url.searchParams.get('refresh') === 'true';
  return githubResultResponse(await getPeopleSummary(projectFile, since, until, { forceRefresh }));
};
