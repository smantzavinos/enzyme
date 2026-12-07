import { githubResultResponse, missingProjectResponse } from '$lib/server/github-http';
import { getExecutionSnapshot } from '$lib/server/github-service';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url }) => {
  const projectFile = url.searchParams.get('project');
  if (!projectFile) return missingProjectResponse();
  const forceRefresh = url.searchParams.get('refresh') === '1' || url.searchParams.get('refresh') === 'true';
  const fixVersions = url.searchParams
    .getAll('fixVersion')
    .map((value) => value.trim())
    .filter(Boolean);
  return githubResultResponse(
    await getExecutionSnapshot(projectFile, {
      forceRefresh,
      ...(fixVersions.length > 0 ? { fixVersions } : {})
    })
  );
};
