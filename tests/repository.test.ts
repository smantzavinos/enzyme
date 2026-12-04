import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRepository, isProjectFileName, type RepositoryDependencies } from '../src/lib/server/repository';
import { validateProject } from '../src/lib/validation';
import type { WbsProject } from '../src/lib/wbs';
import seed from '../data/example-project.json';

const paths: string[] = [];
const dependencies: RepositoryDependencies = {
  mkdir: fs.mkdir,
  readFile: fs.readFile,
  rename: fs.rename,
  rm: fs.rm,
  writeFile: fs.writeFile,
  randomUUID
};

afterEach(async () => {
  await Promise.all(paths.splice(0).map((path) => fs.rm(path, { recursive: true, force: true })));
});

async function readProject(path: string): Promise<WbsProject> {
  const input: unknown = JSON.parse(await fs.readFile(path, 'utf8'));
  const validated = validateProject(input);
  if (!validated.ok) throw new Error(validated.errors.join(', '));
  return validated.value;
}

async function fixture() {
  const dir = await fs.mkdtemp(join(tmpdir(), 'enzyme-'));
  paths.push(dir);
  const runtime = join(dir, 'project.json');
  const example = join(dir, 'example.json');
  await fs.writeFile(example, JSON.stringify(seed));
  return { dir, runtime, example };
}

describe('project repository', () => {
  it('accepts safe JSON project names and rejects traversal and the seed', () => {
    expect(isProjectFileName('roadmap-2026.json')).toBe(true);
    expect(isProjectFileName('../roadmap.json')).toBe(false);
    expect(isProjectFileName('example-project.json')).toBe(false);
    expect(isProjectFileName('notes.txt')).toBe(false);
  });

  it('initializes only a missing runtime file with the valid seed', async () => {
    const { runtime, example } = await fixture();
    const loaded = await createRepository(runtime, example).load();
    expect(loaded.ok).toBe(true);
    expect((await readProject(runtime)).title).toBe('Example project');
  });

  it('preserves malformed existing data rather than resetting it', async () => {
    const { runtime, example } = await fixture();
    await fs.writeFile(runtime, '{ bad');
    const loaded = await createRepository(runtime, example).load();
    expect(loaded.ok).toBe(false);
    expect(await fs.readFile(runtime, 'utf8')).toBe('{ bad');
  });

  it('creates a new document without overwriting an existing project', async () => {
    const { runtime, example } = await fixture();
    const repository = createRepository(runtime, example);
    expect(await repository.create(seed)).toEqual({ ok: true });
    expect((await readProject(runtime)).title).toBe('Example project');

    const duplicate = await repository.create({ ...seed, title: 'Replacement' });
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.error.message).toContain('already exists');
    expect((await readProject(runtime)).title).toBe('Example project');
  });

  it('rejects invalid saves without replacing the last valid document', async () => {
    const { runtime, example } = await fixture();
    await fs.writeFile(runtime, JSON.stringify(seed));
    const repository = createRepository(runtime, example);
    const result = await repository.save({ ...seed, title: '' });
    expect(result.ok).toBe(false);
    expect((await readProject(runtime)).title).toBe('Example project');
  });

  it('preserves the last valid file when replacement fails and cleans the candidate', async () => {
    const { dir, runtime, example } = await fixture();
    await fs.writeFile(runtime, JSON.stringify(seed));
    const rename = vi.fn(async () => {
      throw new Error('replacement denied');
    }) as RepositoryDependencies['rename'];
    const repository = createRepository(runtime, example, { ...dependencies, rename });

    const result = await repository.save({ ...seed, title: 'Changed' });

    expect(result.ok).toBe(false);
    expect((await readProject(runtime)).title).toBe('Example project');
    expect((await fs.readdir(dir)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('reports cleanup failure without hiding the replacement failure', async () => {
    const { runtime, example } = await fixture();
    await fs.writeFile(runtime, JSON.stringify(seed));
    const rename = vi.fn(async () => {
      throw new Error('replacement denied');
    }) as RepositoryDependencies['rename'];
    const rm = vi.fn(async () => {
      throw new Error('cleanup denied');
    }) as RepositoryDependencies['rm'];
    const result = await createRepository(runtime, example, { ...dependencies, rename, rm }).save(seed);

    expect(result).toMatchObject({ ok: false });
    if (!result.ok) {
      expect(result.error.details?.[0]).toContain('replacement denied');
      expect(result.error.details?.[0]).toContain('cleanup denied');
    }
  });
});
