import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an API object.');
  return value as Record<string, unknown>;
}

test('validates export queries and never initializes a missing project', async ({ request }) => {
  expect((await request.get('/api/export')).status()).toBe(400);
  expect((await request.get('/api/export?project=../secret.json')).status()).toBe(400);
  expect((await request.get('/api/export?project=example-project.json')).status()).toBe(400);
  expect((await request.get('/api/export?project=project.json&expectedRevision=')).status()).toBe(400);
  // The webServer readiness probe loads / and initializes the default project.
  // Export must still leave an unknown project absent and the catalog unchanged.
  const before = record(await (await request.get('/api/projects')).json()).projects;
  expect((await request.get('/api/export?project=unknown.json')).status()).toBe(404);
  expect(record(await (await request.get('/api/projects')).json()).projects).toEqual(before);
  expect((await request.post('/api/export?project=project.json')).status()).toBe(405);
  // Initialize through the normal app read, not through export.
  const loaded = await request.get('/api/project?project=project.json');
  expect(loaded.status()).toBe(200);
  const body = record(await loaded.json());
  if (typeof body.revision !== 'string') throw new Error('Missing project revision.');
  const stale = await request.get('/api/export?project=project.json&expectedRevision=old-revision');
  expect(stale.status()).toBe(409);
  expect(record(await stale.json())).toMatchObject({ ok: false, error: { code: 'revision-conflict' } });
  const exported = await request.get(
    `/api/export?project=project.json&expectedRevision=${encodeURIComponent(body.revision)}`
  );
  expect(exported.status()).toBe(200);
  expect(exported.headers()['content-type']).toContain('text/html');
  expect(exported.headers()['content-disposition']).toBe('attachment; filename="project-plan.html"');
  expect(exported.headers()['cache-control']).toBe('no-store');
  expect((await exported.text()).startsWith('<!doctype html>')).toBe(true);
  expect(record(await (await request.get('/api/project?project=project.json')).json()).revision).toBe(body.revision);
});

test('downloads from the UI and opens the actual downloaded file with all networking disabled', async ({
  page,
  request,
  browser
}, testInfo) => {
  const filename = 'zzz-export-ui.json';
  const notes = '</script><img src="https://example.invalid/leak" onerror="alert(1)">\nShared notes';
  expect(
    (await request.post('/api/projects', { data: { operation: 'create', filename, title: 'Shared plan' } })).status()
  ).toBe(201);
  const loaded = record(await (await request.get(`/api/project?project=${filename}`)).json());
  if (typeof loaded.revision !== 'string') throw new Error('Missing project revision.');
  const updated = await request.post(`/api/commands?project=${filename}`, {
    data: {
      expectedRevision: loaded.revision,
      commands: [
        { as: 'task', command: { type: 'create-first', title: 'Shared task' } },
        { command: { type: 'set-item-notes', targetId: '$task', notes } }
      ]
    }
  });
  expect(updated.status()).toBe(200);
  const current = record(await updated.json());
  await page.goto(`/?project=${filename}`);
  await expect(page.getByRole('treeitem')).toBeFocused();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export HTML', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('zzz-export-ui-plan.html');
  const output = testInfo.outputPath('shared-plan.html');
  await download.saveAs(output);
  await expect(page.getByRole('button', { name: 'Export HTML', exact: true })).toBeEnabled();
  expect(record(await (await request.get(`/api/project?project=${filename}`)).json()).revision).toBe(current.revision);

  const offline = await browser.newContext({ offline: true, viewport: { width: 1440, height: 1000 } });
  try {
    const viewer = await offline.newPage();
    const requests: string[] = [];
    const errors: string[] = [];
    viewer.on('request', (event) => {
      if (/^https?:/.test(event.url())) requests.push(event.url());
    });
    viewer.on('pageerror', (error) => errors.push(error.message));
    await offline.route('**/*', (route) => (/^https?:/.test(route.request().url()) ? route.abort() : route.continue()));
    await viewer.goto(pathToFileURL(output).href);
    await expect(viewer.getByRole('heading', { name: 'Shared plan', exact: true })).toBeVisible();
    await expect(viewer.getByRole('treeitem')).toContainText('Shared task');
    await expect(viewer.getByLabel('Item details').getByText(notes, { exact: true })).toBeVisible();
    await expect(viewer.getByRole('button', { name: 'Export HTML' })).toHaveCount(0);
    await expect(viewer.getByRole('button', { name: 'Save notes' })).toHaveCount(0);
    await expect(viewer.locator('img[src]')).toHaveCount(0);
    const text = await viewer.locator('#enzyme-plan-snapshot').textContent();
    if (!text) throw new Error('Missing exported snapshot.');
    const snapshot = record(JSON.parse(text));
    expect(snapshot.revision).toBe(current.revision);
    expect(Object.keys(snapshot).sort()).toEqual([
      'exportedAt',
      'formatVersion',
      'project',
      'revision',
      'viewerVersion'
    ]);
    expect(snapshot.project).toEqual(current.project);
    expect(
      await viewer.evaluate(async () => {
        await document.fonts.ready;
        return [...document.fonts].some((font) => font.family.includes('Inter') && font.status === 'loaded');
      })
    ).toBe(true);
    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await offline.close();
  }
});

test('reports export failures in place without replacing the live project or downloading JSON', async ({ page }) => {
  await page.goto('/?project=project.json');
  await expect(page.getByRole('treeitem').first()).toBeFocused();
  await page.route('**/api/export?*', (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: false,
        error: { code: 'revision-conflict', message: 'The project has changed. Reload it before exporting.' }
      })
    })
  );
  await page.getByRole('button', { name: 'Export HTML', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Reload it before exporting.');
  await expect(page.getByRole('tree')).toBeVisible();
  await expect(page.getByRole('status')).toContainText('Saved');
  await expect(page.getByRole('button', { name: 'Export HTML', exact: true })).toBeEnabled();
});
