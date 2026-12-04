import { githubResultResponse } from '$lib/server/github-http';
import { githubStatus } from '$lib/server/github-service';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => {
  return githubResultResponse(githubStatus());
};
