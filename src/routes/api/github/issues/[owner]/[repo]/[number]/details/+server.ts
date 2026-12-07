import { json } from '@sveltejs/kit';
import { githubResultResponse, missingProjectResponse } from '$lib/server/github-http';
import { getGitHubIssueDetails } from '$lib/server/github-service';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, url }) => {
  const projectFile = url.searchParams.get('project');
  if (!projectFile) return missingProjectResponse();
  const issueNumber = Number(params.number);
  if (!Number.isInteger(issueNumber) || issueNumber < 1) {
    return json(
      { ok: false, error: { code: 'invalid-request', message: 'Issue number must be a positive integer.' } },
      { status: 400 }
    );
  }
  const forceRefresh = url.searchParams.get('refresh') === '1' || url.searchParams.get('refresh') === 'true';
  return githubResultResponse(
    await getGitHubIssueDetails(projectFile, params.owner, params.repo, issueNumber, { forceRefresh })
  );
};
