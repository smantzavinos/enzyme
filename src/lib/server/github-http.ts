import { json } from '@sveltejs/kit';
import type { GitHubErrorBody } from '$lib/github';

export function githubErrorStatus(code: string): number {
  switch (code) {
    case 'invalid-request':
    case 'invalid-command':
      return 400;
    case 'github-auth-failed':
      return 502;
    case 'project-not-found':
    case 'item-not-found':
    case 'github-not-found':
      return 404;
    case 'revision-conflict':
      return 409;
    case 'operation-rejected':
      return 422;
    case 'github-rate-limited':
      return 429;
    case 'github-not-configured':
    case 'github-project-not-configured':
      return 503;
    default:
      return 502;
  }
}

export function githubResultResponse<T extends { ok: true } | { ok: false; error: GitHubErrorBody }>(
  result: T
): Response {
  return result.ok ? json(result) : json(result, { status: githubErrorStatus(result.error.code) });
}

export function missingProjectResponse(): Response {
  return json(
    { ok: false, error: { code: 'invalid-request', message: 'A project file is required.' } },
    { status: 400 }
  );
}

export async function parseJsonBody(
  request: Request
): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  try {
    return { ok: true, value: await request.json() };
  } catch {
    return {
      ok: false,
      response: json(
        { ok: false, error: { code: 'invalid-request', message: 'Request body must be valid JSON.' } },
        { status: 400 }
      )
    };
  }
}
