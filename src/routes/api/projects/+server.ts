import { json } from '@sveltejs/kit';
import { parseCreateProjectRequest } from '$lib/project-management';
import { createProject, listProjects } from '$lib/server/project-service';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
  return json({ ok: true, projects: await listProjects() });
};

export const POST: RequestHandler = async ({ request }) => {
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return json({ ok: false, error: { message: 'Request body must be valid JSON.' } }, { status: 400 });
  }
  const parsed = parseCreateProjectRequest(input);
  if (!parsed.ok) return json({ ok: false, error: { message: parsed.error } }, { status: 400 });
  const result = await createProject(parsed.value);
  return json(result, { status: result.ok ? 201 : 409 });
};
