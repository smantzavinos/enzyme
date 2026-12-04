import { githubResultResponse } from '$lib/server/github-http';
import { getGitHubProjectSchema } from '$lib/server/github-service';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params }) => {
  return githubResultResponse(await getGitHubProjectSchema(params.projectId));
};
