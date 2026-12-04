import { githubResultResponse } from '$lib/server/github-http';
import { listOrgGitHubProjects } from '$lib/server/github-service';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url }) => {
  const org = url.searchParams.get('org') ?? '';
  return githubResultResponse(await listOrgGitHubProjects(org));
};
