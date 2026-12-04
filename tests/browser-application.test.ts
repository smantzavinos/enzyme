import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPlanApplication } from '../src/lib/browser-application';
import { validateProject } from '../src/lib/validation';
import seed from '../data/example-project.json';

const validated = validateProject(seed);
if (!validated.ok) throw new Error('Invalid test seed.');
const project = validated.value;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function respond(input: unknown, status = 200) {
  const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
    void url;
    void options;
    return new Response(JSON.stringify(input), { status, headers: { 'content-type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('live plan transport', () => {
  it('downloads HTML with the visible revision and releases the temporary object URL', async () => {
    const createObjectURL = vi.fn(() => 'blob:export-plan');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = createObjectURL;
        static revokeObjectURL = revokeObjectURL;
      }
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.href).toBe('blob:export-plan');
      expect(this.download).toBe('release-plan.html');
    });
    const fetchMock = vi.fn(
      async () =>
        new Response('<!doctype html><title>Plan</title>', { headers: { 'content-type': 'text/html; charset=utf-8' } })
    );
    vi.stubGlobal('fetch', fetchMock);
    await createPlanApplication(() => 'release.json').exportHtml('sha256:visible');
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      '/api/export?project=release.json&expectedRevision=sha256%3Avisible'
    );
    expect(click).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:export-plan');
    expect(document.querySelector('a[download]')).toBeNull();
  });

  it('reports export revision conflicts instead of downloading an error document', async () => {
    respond({ ok: false, error: { code: 'revision-conflict', message: 'Reload it before exporting.' } }, 409);
    await expect(createPlanApplication(() => 'plan.json').exportHtml('old')).rejects.toThrow(
      'Reload it before exporting.'
    );
    expect(document.querySelector('a[download]')).toBeNull();
  });

  it('sends revision-checked commands to the currently selected file and validates the authoritative result', async () => {
    let selected = 'first.json';
    const application = createPlanApplication(() => selected);
    selected = 'release&plan.json';
    const fetchMock = respond({ ok: true, project, revision: 'revision-2', affectedItemId: project.items[0].id });
    const command = { type: 'move-down' as const, targetId: project.items[0].id };
    expect(await application.execute(command, 'revision-1')).toEqual({
      ok: true,
      project,
      revision: 'revision-2',
      affectedItemId: project.items[0].id
    });
    const call = fetchMock.mock.calls[0];
    expect(call?.[0]).toBe('/api/project?project=release%26plan.json');
    expect(call?.[1]?.method).toBe('POST');
    expect(call?.[1]?.body).toBe(JSON.stringify({ expectedRevision: 'revision-1', command }));
  });

  it.each([
    { ok: true, project: {}, revision: 'revision-2' },
    { ok: true, project, revision: 2 },
    { ok: true, project, revision: 'revision-2', affectedItemId: 42 }
  ])('rejects malformed authoritative snapshots: %j', async (response) => {
    respond(response);
    await expect(
      createPlanApplication(() => 'plan.json').execute(
        { type: 'move-down', targetId: project.items[0].id },
        'revision-1'
      )
    ).rejects.toThrow('Invalid command response.');
  });

  it('preserves the server rejection message rather than accepting a failed response', async () => {
    respond({ ok: false, error: { code: 'revision-conflict', message: 'Reload the current revision.' } }, 409);
    await expect(
      createPlanApplication(() => 'plan.json').execute(
        { type: 'move-down', targetId: project.items[0].id },
        'old-revision'
      )
    ).rejects.toThrow('Reload the current revision.');
  });
});
