import * as fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import bundledExampleProject from '../../../data/example-project.json';
import { isManagedProjectFilename } from '$lib/project-management';
import { validateProject, type ProjectValidationLimits } from '$lib/validation';
import type { WbsProject } from '$lib/wbs';
import { DEFAULT_PROJECT_FILENAME, discoverWorkspace } from './workspace-config';

export type RepositoryError = { message: string; details?: string[]; path: string; limitExceeded?: true };
export type LoadResult = { ok: true; project: WbsProject; path: string } | { ok: false; error: RepositoryError };
export interface RepositoryLoadOptions {
  initialize?: boolean;
  validationLimits?: ProjectValidationLimits;
}

export interface ProjectRepository {
  load(options?: RepositoryLoadOptions): Promise<LoadResult>;
  create(input: unknown): Promise<{ ok: true } | { ok: false; error: RepositoryError }>;
  save(input: unknown): Promise<{ ok: true } | { ok: false; error: RepositoryError }>;
  path: string;
}

export interface RepositoryDependencies {
  mkdir: typeof fs.mkdir;
  readFile: typeof fs.readFile;
  rename: typeof fs.rename;
  rm: typeof fs.rm;
  writeFile: typeof fs.writeFile;
  randomUUID: typeof randomUUID;
}

const defaultDependencies: RepositoryDependencies = {
  mkdir: fs.mkdir,
  readFile: fs.readFile,
  rename: fs.rename,
  rm: fs.rm,
  writeFile: fs.writeFile,
  randomUUID
};

export function createRepository(
  runtimePath = resolve(process.cwd(), 'data/project.json'),
  examplePath?: string,
  dependencies: RepositoryDependencies = defaultDependencies
): ProjectRepository {
  let saving = Promise.resolve();
  const fail = (message: string, details?: string[], limitExceeded?: true): { ok: false; error: RepositoryError } => ({
    ok: false,
    error: { message, details, path: runtimePath, ...(limitExceeded ? { limitExceeded } : {}) }
  });

  async function write(project: WbsProject) {
    const temporary = `${runtimePath}.${dependencies.randomUUID()}.tmp`;
    await dependencies.mkdir(dirname(runtimePath), { recursive: true });

    try {
      await dependencies.writeFile(temporary, `${JSON.stringify(project, null, 2)}\n`, {
        encoding: 'utf8',
        flush: true
      });
      await dependencies.rename(temporary, runtimePath);
    } catch (writeError) {
      try {
        await dependencies.rm(temporary, { force: true });
      } catch (cleanupError) {
        throw new Error(
          `Save failed: ${String(writeError)}; temporary-file cleanup also failed: ${String(cleanupError)}`,
          { cause: cleanupError }
        );
      }
      throw writeError;
    }
  }

  async function save(input: unknown) {
    const valid = validateProject(input);
    if (!valid.ok) {
      return fail('Document validation failed; no data was written.', valid.errors);
    }

    const task = saving.then(() => write(valid.value));
    saving = task.catch(() => undefined);

    try {
      await task;
      return { ok: true } as const;
    } catch (error) {
      return fail('Could not save the document. The last valid file was retained.', [String(error)]);
    }
  }

  return {
    path: runtimePath,
    save,
    async create(input: unknown) {
      const valid = validateProject(input);
      if (!valid.ok) return fail('Document validation failed; no data was written.', valid.errors);
      await dependencies.mkdir(dirname(runtimePath), { recursive: true });
      try {
        await dependencies.writeFile(runtimePath, `${JSON.stringify(valid.value, null, 2)}\n`, {
          encoding: 'utf8',
          flag: 'wx',
          flush: true
        });
        return { ok: true };
      } catch (error) {
        const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
        return fail(
          code === 'EEXIST' ? 'A project with this filename already exists.' : 'Could not create the project.',
          code === 'EEXIST' ? undefined : [String(error)]
        );
      }
    },
    async load(options: RepositoryLoadOptions = {}) {
      let raw: string;
      try {
        raw = await dependencies.readFile(runtimePath, 'utf8');
      } catch (error: unknown) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          return fail('Could not read the runtime document.', [String(error)]);
        }

        if (options.initialize === false) return fail('Project file does not exist.');
        try {
          const seed: unknown = examplePath
            ? JSON.parse(await dependencies.readFile(examplePath, 'utf8'))
            : structuredClone(bundledExampleProject);
          const valid = validateProject(seed);
          if (!valid.ok) return fail('Bundled example is invalid.', valid.errors);
          const saved = await save(valid.value);
          return saved.ok ? { ok: true, project: valid.value, path: runtimePath } : saved;
        } catch (seedError) {
          return fail('Could not initialize the runtime document.', [String(seedError)]);
        }
      }

      try {
        const parsed: unknown = JSON.parse(raw);
        const valid = validateProject(parsed, options.validationLimits);
        return valid.ok
          ? { ok: true, project: valid.value, path: runtimePath }
          : fail('Runtime document is invalid and was preserved.', valid.errors, valid.limitExceeded);
      } catch (error) {
        return fail('Runtime document is not valid JSON and was preserved.', [String(error)]);
      }
    }
  };
}

function resolveRuntimeStorage(): { dataDirectory: string; defaultProjectFile: string } {
  const configuredRuntimePath = process.env.ENZYME_DATA_FILE?.trim();
  if (configuredRuntimePath) {
    const resolved = resolve(configuredRuntimePath);
    return { dataDirectory: dirname(resolved), defaultProjectFile: basename(resolved) };
  }

  const configuredDataDir = process.env.ENZYME_DATA_DIR?.trim();
  const configuredDefaultProject = process.env.ENZYME_DEFAULT_PROJECT?.trim();
  if (configuredDataDir) {
    const defaultProject =
      configuredDefaultProject && isManagedProjectFilename(configuredDefaultProject)
        ? configuredDefaultProject
        : DEFAULT_PROJECT_FILENAME;
    return { dataDirectory: resolve(configuredDataDir), defaultProjectFile: defaultProject };
  }

  const workspace = discoverWorkspace(process.cwd(), { allowRepoDataFallback: true });
  return {
    dataDirectory: workspace.dataDir,
    defaultProjectFile:
      configuredDefaultProject && isManagedProjectFilename(configuredDefaultProject)
        ? configuredDefaultProject
        : workspace.defaultProject
  };
}

const { dataDirectory, defaultProjectFile } = resolveRuntimeStorage();

export const isProjectFileName = isManagedProjectFilename;

export async function listProjectFiles(): Promise<string[]> {
  await fs.mkdir(dataDirectory, { recursive: true });
  const names = (await fs.readdir(dataDirectory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && isProjectFileName(entry.name))
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right));
  return names.length ? names : [defaultProjectFile];
}

const repositories = new Map<string, ProjectRepository>();
export function repositoryForProject(name: string): ProjectRepository | undefined {
  if (!isProjectFileName(name)) return undefined;
  let repository = repositories.get(name);
  if (!repository) {
    repository = createRepository(join(dataDirectory, name));
    repositories.set(name, repository);
  }
  return repository;
}

export const projectRepository = repositoryForProject(defaultProjectFile)!;
export { dataDirectory, defaultProjectFile };
