import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRepository } from '../src/lib/server/repository';
import { EXPORT_VALIDATION_LIMITS } from '../src/lib/export-snapshot';
import { exportProject } from './fixtures/export-project';

let directory = '';
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'enzyme-export-read-'));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe('non-initializing export reads', () => {
  it('does not create a missing project or read the example seed', async () => {
    const repository = createRepository(join(directory, 'plan.json'), join(directory, 'no-seed.json'));
    expect(await repository.load({ initialize: false })).toMatchObject({
      ok: false,
      error: { message: 'Project file does not exist.' }
    });
    expect(await readdir(directory)).toEqual([]);
  });

  it('preserves malformed source bytes', async () => {
    const path = join(directory, 'plan.json');
    const raw = '{invalid JSON';
    await writeFile(path, raw);
    expect(await createRepository(path).load({ initialize: false })).toMatchObject({ ok: false });
    expect(await readFile(path, 'utf8')).toBe(raw);
  });

  it('rejects pathological schedules before scheduling, without touching the source file', async () => {
    const project = structuredClone(exportProject);
    project.items[1].durationDays = 1e15;
    const raw = JSON.stringify(project);
    const path = join(directory, 'plan.json');
    await writeFile(path, raw);
    const result = await createRepository(path).load({ initialize: false, validationLimits: EXPORT_VALIDATION_LIMITS });
    expect(result).toMatchObject({ ok: false, error: { limitExceeded: true } });
    expect(await readFile(path, 'utf8')).toBe(raw);
  });
});
