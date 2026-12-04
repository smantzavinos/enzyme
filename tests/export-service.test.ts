import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectLoadResult } from '../src/lib/server/project-service';
import type { RepositoryLoadOptions } from '../src/lib/server/repository';
import { exportProjectHtml } from '../src/lib/server/export-service';
import { EXPORT_VALIDATION_LIMITS, parseExportSnapshot } from '../src/lib/export-snapshot';
import { exportProject } from './fixtures/export-project';

const load = vi.hoisted(() => vi.fn<(name: string, options?: RepositoryLoadOptions) => Promise<ProjectLoadResult>>());
vi.mock('../src/lib/server/project-service', () => ({ loadProject: load }));

beforeEach(() => {
  load.mockReset();
  load.mockResolvedValue({
    ok: true,
    snapshot: { project: structuredClone(exportProject), revision: 'sha256:test', path: '/private/plans/project.json' }
  });
});

describe('authoritative HTML export service', () => {
  it('uses a single non-initializing validated read and packages only the project and public snapshot metadata', async () => {
    const result = await exportProjectHtml('project.json', 'sha256:test');
    expect(load).toHaveBeenCalledExactlyOnceWith('project.json', {
      initialize: false,
      validationLimits: EXPORT_VALIDATION_LIMITS
    });
    if (!result.ok) throw new Error(result.error.message);
    expect(result.html).not.toContain('/private/plans');
    expect(result.html).not.toContain('ENZYME_JIRA_PAT');
    const parsed = new DOMParser().parseFromString(result.html, 'text/html');
    const text = parsed.getElementById('enzyme-plan-snapshot')?.textContent;
    if (!text) throw new Error('Missing embedded snapshot.');
    const input: unknown = JSON.parse(text);
    const snapshot = parseExportSnapshot(input);
    expect(snapshot.project).toEqual(exportProject);
    expect(snapshot.revision).toBe('sha256:test');
    expect(new Date(snapshot.exportedAt).toISOString()).toBe(snapshot.exportedAt);
    expect(parsed.querySelector('script[src]')).toBeNull();
    expect(parsed.querySelector('link[href]')).toBeNull();
    expect(result.html).toContain('data:font/woff2;base64,');
  });

  it('rejects a stale visible revision instead of silently exporting a different plan', async () => {
    expect(await exportProjectHtml('project.json', 'old-revision')).toMatchObject({
      ok: false,
      status: 409,
      error: { code: 'revision-conflict' }
    });
  });

  it('does not package an unavailable or invalid project', async () => {
    load.mockResolvedValue({
      ok: false,
      error: { message: 'Project file does not exist.', path: '/private/missing.json' }
    });
    expect(await exportProjectHtml('missing.json')).toMatchObject({
      ok: false,
      status: 404,
      error: { code: 'project-not-found' }
    });
  });

  it('reports bounded validation failures as 422', async () => {
    load.mockResolvedValue({
      ok: false,
      error: { message: 'Too many work items.', path: 'project.json', limitExceeded: true }
    });
    expect(await exportProjectHtml('project.json')).toMatchObject({
      ok: false,
      status: 422,
      error: { code: 'export-too-large' }
    });
  });

  it('enforces the serialized size limit after HTML-safe escaping expands the data', async () => {
    const large = structuredClone(exportProject);
    large.items = Array.from({ length: 255 }, () => ({
      ...structuredClone(exportProject.items[0].children[0]),
      id: randomUUID(),
      notes: '<'.repeat(4000)
    }));
    load.mockResolvedValue({ ok: true, snapshot: { project: large, revision: 'sha256:large', path: 'project.json' } });
    expect(await exportProjectHtml('project.json')).toMatchObject({
      ok: false,
      status: 422,
      error: { code: 'export-too-large' }
    });
  });
});
