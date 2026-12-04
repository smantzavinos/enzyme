import { defaultProjectFile } from '$lib/server/repository';
import { listProjects, loadProject } from '$lib/server/project-service';
import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url }) => {
  const projects = await listProjects();
  const requested =
    url.searchParams.get('project') ?? (projects.includes(defaultProjectFile) ? defaultProjectFile : projects[0]);
  if (!projects.includes(requested)) error(400, 'Unknown project file.');
  const loaded = await loadProject(requested);
  return loaded.ok
    ? { ok: true as const, ...loaded.snapshot, projects, selectedProject: requested }
    : { ok: false as const, error: loaded.error, projects, selectedProject: requested };
};
