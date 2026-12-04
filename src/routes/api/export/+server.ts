import { exportProjectHtml } from '$lib/server/export-service';
import { isManagedProjectFilename } from '$lib/project-management';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url }) => {
  const projectFile = url.searchParams.get('project');
  const expectedRevision = url.searchParams.get('expectedRevision') ?? undefined;
  if (!projectFile || !isManagedProjectFilename(projectFile) || expectedRevision === '')
    return Response.json(
      {
        ok: false,
        error: {
          code: 'invalid-request',
          message: 'A safe project filename and a non-empty optional expectedRevision are required.'
        }
      },
      { status: 400, headers: { 'cache-control': 'no-store' } }
    );
  const result = await exportProjectHtml(projectFile, expectedRevision);
  if (!result.ok)
    return Response.json(
      { ok: false, error: result.error },
      { status: result.status, headers: { 'cache-control': 'no-store' } }
    );
  return new Response(result.html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-disposition': `attachment; filename="${projectFile.replace(/\.json$/i, '')}-plan.html"`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff'
    }
  });
};
