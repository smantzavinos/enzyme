import { expect, test, type Page } from '@playwright/test';

async function showOutlineColumn(page: Page, name: string) {
  const columns = page.locator('details[aria-label="Outline columns"]');
  await columns.locator('summary').click();
  await columns.getByRole('checkbox', { name, exact: true }).check();
  await columns.locator('summary').click();
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an API object response.');
  return value as Record<string, unknown>;
}

test('exposes the command catalog and validates atomic batch HTTP requests', async ({ request }) => {
  const catalogResponse = await request.get('/api/commands');
  expect(catalogResponse.status()).toBe(200);
  const catalog = record(await catalogResponse.json());
  expect(catalog.schemaVersion).toBe(1);
  const commands = catalog.commands;
  if (!Array.isArray(commands)) throw new Error('Expected command catalog entries.');
  const move = commands.map(record).find((entry) => entry.type === 'move-item');
  expect(move).toBeTruthy();
  const fields = move?.fields;
  if (!Array.isArray(fields)) throw new Error('Expected move-item fields.');
  expect(fields.map(record).find((entry) => entry.name === 'parentId')).toMatchObject({ nullable: true });

  const missingProject = await request.post('/api/commands', {
    data: { expectedRevision: 'x', commands: [{ command: { type: 'move-up', targetId: 'id' } }] }
  });
  expect(missingProject.status()).toBe(400);
  expect(record(await missingProject.json())).toMatchObject({
    ok: false,
    error: { code: 'invalid-command' }
  });

  const malformed = await request.post('/api/commands?project=missing.json', {
    data: { expectedRevision: 'x', commands: [{ command: { type: 'move-up', targetId: '' } }] }
  });
  expect(malformed.status()).toBe(400);
  expect(record(await malformed.json())).toMatchObject({
    ok: false,
    error: { code: 'invalid-command', index: 0, field: 'targetId' }
  });

  expect(
    (
      await request.post('/api/commands?project=missing.json', {
        data: { expectedRevision: 'x', commands: [{ command: { type: 'move-up', targetId: 'id' } }] }
      })
    ).status()
  ).toBe(404);

  // Keep this durable API fixture lexically after project.json so the root page's
  // default project remains the UI fixture used by subsequent tests.
  const filename = 'zzz-batch-http.json';
  const created = await request.post('/api/projects', {
    data: { operation: 'create', filename, title: 'Batch HTTP test' }
  });
  expect(created.status()).toBe(201);
  const loaded = record(await (await request.get(`/api/project?project=${filename}`)).json());
  if (typeof loaded.revision !== 'string') throw new Error('Expected a project revision.');
  const succeeded = await request.post(`/api/commands?project=${filename}`, {
    data: {
      expectedRevision: loaded.revision,
      commands: [
        { as: 'first', command: { type: 'create-first', title: 'First' } },
        { command: { type: 'create-child', targetId: '$first', title: 'Child' } }
      ]
    }
  });
  expect(succeeded.status()).toBe(200);
  const success = record(await succeeded.json());
  expect(success).toMatchObject({ ok: true, revision: expect.any(String), project: expect.any(Object) });
  expect(success.results).toEqual([
    { index: 0, affectedItemId: expect.any(String), createdItemId: expect.any(String) },
    { index: 1, affectedItemId: expect.any(String), createdItemId: expect.any(String) }
  ]);

  const conflict = await request.post(`/api/commands?project=${filename}`, {
    data: {
      expectedRevision: loaded.revision,
      commands: [{ command: { type: 'move-up', targetId: 'irrelevant' } }]
    }
  });
  expect(conflict.status()).toBe(409);
  expect(record(await conflict.json())).toMatchObject({
    ok: false,
    error: { code: 'revision-conflict', currentRevision: success.revision }
  });

  const rejected = await request.post(`/api/commands?project=${filename}`, {
    data: {
      expectedRevision: success.revision,
      commands: [{ command: { type: 'create-first', title: 'Second root' } }]
    }
  });
  expect(rejected.status()).toBe(422);
  expect(record(await rejected.json())).toMatchObject({
    ok: false,
    error: { code: 'operation-rejected', index: 0 }
  });
});

test('sets and clears deadlines through HTTP and exposes missed-deadline Gantt diagnostics', async ({ request }) => {
  const filename = 'zzz-deadline-http.json';
  const created = await request.post('/api/projects', {
    data: { operation: 'create', filename, title: 'Deadline HTTP test' }
  });
  expect(created.status()).toBe(201);

  const loaded = record(await (await request.get(`/api/project?project=${filename}`)).json());
  if (typeof loaded.revision !== 'string') throw new Error('Expected a project revision.');
  const itemCreated = await request.post(`/api/project?project=${filename}`, {
    data: { expectedRevision: loaded.revision, command: { type: 'create-first', title: 'Deadline task' } }
  });
  expect(itemCreated.status()).toBe(200);
  const itemCreation = record(await itemCreated.json());
  if (typeof itemCreation.revision !== 'string' || typeof itemCreation.affectedItemId !== 'string')
    throw new Error('Expected an authoritative created item and revision.');

  const invalid = await request.post(`/api/project?project=${filename}`, {
    data: {
      expectedRevision: itemCreation.revision,
      command: { type: 'set-item-deadline', targetId: itemCreation.affectedItemId, date: '2026-02-30' }
    }
  });
  expect(invalid.status()).toBe(400);
  expect(record(await invalid.json())).toMatchObject({ ok: false, error: { code: 'invalid-command' } });

  const deadline = '2000-01-01';
  const set = await request.post(`/api/project?project=${filename}`, {
    data: {
      expectedRevision: itemCreation.revision,
      command: { type: 'set-item-deadline', targetId: itemCreation.affectedItemId, date: deadline }
    }
  });
  expect(set.status()).toBe(200);
  const setResult = record(await set.json());
  if (typeof setResult.revision !== 'string') throw new Error('Expected a revision after setting a deadline.');
  const persisted = record(await (await request.get(`/api/project?project=${filename}`)).json());
  const persistedProject = record(persisted.project);
  const persistedItems = persistedProject.items;
  if (!Array.isArray(persistedItems) || !persistedItems[0]) throw new Error('Expected the persisted deadline task.');
  expect(record(persistedItems[0]).deadline).toBe(deadline);

  const ganttWithDeadline = record(await (await request.get(`/api/gantt?project=${filename}`)).json());
  const gantt = record(ganttWithDeadline.gantt);
  const diagnostics = gantt.diagnostics;
  if (!Array.isArray(diagnostics)) throw new Error('Expected Gantt diagnostics.');
  expect(diagnostics.map(record)).toContainEqual(
    expect.objectContaining({
      severity: 'warning',
      code: 'missed-deadline',
      itemId: itemCreation.affectedItemId,
      deadline
    })
  );

  const cleared = await request.post(`/api/project?project=${filename}`, {
    data: {
      expectedRevision: setResult.revision,
      command: { type: 'clear-item-deadline', targetId: itemCreation.affectedItemId }
    }
  });
  expect(cleared.status()).toBe(200);
  const clearedResult = record(await cleared.json());
  const clearedProject = record(clearedResult.project);
  const clearedItems = clearedProject.items;
  if (!Array.isArray(clearedItems) || !clearedItems[0]) throw new Error('Expected the cleared deadline task.');
  expect(record(clearedItems[0]).deadline).toBeUndefined();

  const ganttWithoutDeadline = record(await (await request.get(`/api/gantt?project=${filename}`)).json());
  const clearedGantt = record(ganttWithoutDeadline.gantt);
  const clearedDiagnostics = clearedGantt.diagnostics;
  if (!Array.isArray(clearedDiagnostics)) throw new Error('Expected cleared Gantt diagnostics.');
  expect(clearedDiagnostics.map(record).some((diagnostic) => diagnostic.code === 'missed-deadline')).toBe(false);
});

test('sets and clears percent complete through HTTP and exposes Gantt progress', async ({ request }) => {
  const filename = 'zzz-progress-http.json';
  const created = await request.post('/api/projects', {
    data: { operation: 'create', filename, title: 'Progress HTTP test' }
  });
  expect(created.status()).toBe(201);

  const loaded = record(await (await request.get(`/api/project?project=${filename}`)).json());
  if (typeof loaded.revision !== 'string') throw new Error('Expected a project revision.');
  const itemCreated = await request.post(`/api/project?project=${filename}`, {
    data: { expectedRevision: loaded.revision, command: { type: 'create-first', title: 'Progress task' } }
  });
  expect(itemCreated.status()).toBe(200);
  const itemCreation = record(await itemCreated.json());
  if (typeof itemCreation.revision !== 'string' || typeof itemCreation.affectedItemId !== 'string')
    throw new Error('Expected an authoritative created item and revision.');

  const invalid = await request.post(`/api/project?project=${filename}`, {
    data: {
      expectedRevision: itemCreation.revision,
      command: { type: 'set-item-percent-complete', targetId: itemCreation.affectedItemId, percentComplete: 101 }
    }
  });
  expect(invalid.status()).toBe(400);
  expect(record(await invalid.json())).toMatchObject({ ok: false, error: { code: 'invalid-command' } });

  const set = await request.post(`/api/project?project=${filename}`, {
    data: {
      expectedRevision: itemCreation.revision,
      command: { type: 'set-item-percent-complete', targetId: itemCreation.affectedItemId, percentComplete: 40 }
    }
  });
  expect(set.status()).toBe(200);
  const setResult = record(await set.json());
  if (typeof setResult.revision !== 'string') throw new Error('Expected a revision after setting progress.');
  const persisted = record(await (await request.get(`/api/project?project=${filename}`)).json());
  const persistedProject = record(persisted.project);
  const persistedItems = persistedProject.items;
  if (!Array.isArray(persistedItems) || !persistedItems[0]) throw new Error('Expected the persisted progress task.');
  expect(record(persistedItems[0]).percentComplete).toBe(40);

  const ganttWithProgress = record(await (await request.get(`/api/gantt?project=${filename}`)).json());
  const gantt = record(ganttWithProgress.gantt);
  const rows = gantt.rows;
  if (!Array.isArray(rows) || !rows[0]) throw new Error('Expected Gantt rows.');
  expect(record(rows[0])).toMatchObject({ percentComplete: 40, status: 'in-progress' });

  const cleared = await request.post(`/api/project?project=${filename}`, {
    data: {
      expectedRevision: setResult.revision,
      command: { type: 'clear-item-percent-complete', targetId: itemCreation.affectedItemId }
    }
  });
  expect(cleared.status()).toBe(200);
  const clearedResult = record(await cleared.json());
  const clearedProject = record(clearedResult.project);
  const clearedItems = clearedProject.items;
  if (!Array.isArray(clearedItems) || !clearedItems[0]) throw new Error('Expected the cleared progress task.');
  expect(record(clearedItems[0]).percentComplete).toBeUndefined();
});

test('creates, persists, and reloads a work item using the keyboard workflow', async ({ page, request }) => {
  const projects = await request.get('/api/projects');
  expect(projects.ok()).toBe(true);
  const projectResponse = record(await projects.json());
  const projectNames = projectResponse.projects;
  if (!Array.isArray(projectNames) || !projectNames.every((name): name is string => typeof name === 'string'))
    throw new Error('Expected project names.');
  expect(projectNames).toContain('project.json');

  const loaded = await request.get('/api/project?project=project.json');
  const snapshot = record(await loaded.json());
  expect(snapshot.ok).toBe(true);
  const project = record(snapshot.project);
  const items = project.items;
  if (!Array.isArray(items) || !items[0]) throw new Error('Expected at least one work item.');
  const firstItem = record(items[0]);
  if (typeof firstItem.id !== 'string') throw new Error('Expected a typed work-item ID.');
  const conflict = await request.post('/api/project?project=project.json', {
    data: { expectedRevision: 'sha256:stale', command: { type: 'move-down', targetId: firstItem.id } }
  });
  expect(conflict.status()).toBe(409);

  await page.goto('/');
  await page.waitForLoadState('networkidle');

  const firstRow = page.getByRole('treeitem').first();
  await expect(firstRow).toBeFocused();
  await expect(firstRow).toHaveAttribute('aria-selected', 'true');
  await firstRow.press('Shift+O');

  const editor = page.getByRole('dialog', { name: 'New work item' });
  const editorBox = await editor.boundingBox();
  expect(editorBox).not.toBeNull();
  if (!editorBox) throw new Error('Expected the work-item editor bounds.');
  expect(editorBox.y).toBeGreaterThanOrEqual(0);
  expect(editorBox.y + editorBox.height).toBeLessThanOrEqual(page.viewportSize()?.height ?? 0);

  const title = page.getByLabel('Title');
  await expect(title).toBeFocused();
  await title.fill('Browser persistence proof');
  await page.keyboard.press('Control+Enter');

  await expect(page.getByRole('treeitem').filter({ hasText: 'Browser persistence proof' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText(/Saved/);
  await expect(page.getByTestId('gantt').getByText('Aug 2026').first()).toBeVisible();

  await page.reload();
  await page.waitForLoadState('networkidle');
  const persistedChild = page.getByRole('treeitem').filter({ hasText: 'Browser persistence proof' });
  await expect(persistedChild).toBeVisible();

  await page.getByRole('treeitem').first().press('h');
  await expect(persistedChild).toBeHidden();
  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(persistedChild).toBeHidden();

  await page.getByRole('treeitem').first().press('l');
  await expect(persistedChild).toBeVisible();
  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(persistedChild).toBeVisible();
});

test('keeps selection stable while adding several work items', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');

  for (const title of ['Selection proof one', 'Selection proof two', 'Selection proof three']) {
    await page.locator('[role="treeitem"][aria-selected="true"]').press('o');
    const editor = page.getByRole('dialog', { name: 'New work item' });
    await editor.getByLabel('Title').fill(title);
    await page.keyboard.press('Control+Enter');
    await expect(page.getByRole('treeitem').filter({ hasText: title })).toHaveAttribute('aria-selected', 'true');
  }

  const last = page.getByRole('treeitem').filter({ hasText: 'Selection proof three' });
  await page.waitForTimeout(300);
  await expect(last).toHaveAttribute('aria-selected', 'true');
  await expect(last).toBeFocused();
  await expect(page.locator('[role="treeitem"][aria-selected="true"]')).toHaveCount(1);
});

test('confirms leaf deletion with Cancel as the safe default', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');

  const selected = page.locator('[role="treeitem"][aria-selected="true"]');
  await selected.press('o');
  const editor = page.getByRole('dialog', { name: 'New work item' });
  await editor.getByLabel('Title').fill('Delete confirmation proof');
  await page.keyboard.press('Control+Enter');

  const row = page.getByRole('treeitem').filter({ hasText: 'Delete confirmation proof' });
  await expect(row).toBeFocused();
  await row.press('x');
  const confirmation = page.getByRole('dialog', { name: 'Delete this subtree?' });
  const cancel = confirmation.getByRole('button', { name: 'Cancel' });
  await expect(cancel).toBeFocused();
  await cancel.press('Enter');
  await expect(confirmation).toBeHidden();
  await expect(row).toBeVisible();

  await row.press('x');
  await page
    .getByRole('dialog', { name: 'Delete this subtree?' })
    .getByRole('button', { name: 'Delete subtree' })
    .click();
  await expect(row).toBeHidden();
});

test('labels work items and filters the shared outline and timeline', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');

  const first = page.getByRole('treeitem').filter({ hasText: 'Define scope' });
  await expect(first).toBeFocused();
  await showOutlineColumn(page, 'Labels');
  await page.getByLabel('New label').fill('release');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(first.getByLabel('Labels: release')).toBeVisible();

  const second = page.getByRole('treeitem').filter({ hasText: 'Deliver first slice' });
  await second.click();
  await page.getByLabel('New label').fill('execution');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(second.getByLabel('Labels: execution')).toBeVisible();

  const themeToggle = page.getByRole('button', { name: /Switch to (?:dark|light) theme/ });
  if ((await themeToggle.getAttribute('aria-label')) === 'Switch to dark theme') await themeToggle.click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  for (const name of ['Project file', 'Filter by label']) {
    const colors = await page.getByRole('combobox', { name }).evaluate((element) => {
      const style = getComputedStyle(element);
      return { background: style.backgroundColor, colorScheme: style.colorScheme };
    });
    expect(colors.background).not.toBe('rgba(0, 0, 0, 0)');
    expect(colors.colorScheme).toBe('dark');
  }

  await page.getByRole('combobox', { name: 'Filter by label' }).selectOption('release');
  await expect(first).toBeVisible();
  await expect(second).toBeHidden();
  await expect(page.getByRole('treeitem')).toHaveCount(1);
  await expect(page.getByTestId('gantt').locator('svg[data-row-count]')).toHaveAttribute('data-row-count', '1');

  await page.getByRole('combobox', { name: 'Filter by label' }).selectOption('');
  await expect(second).toBeVisible();
});

test('searches collapsed rows and applies bulk labels to selected matches', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');

  await page.keyboard.press('/');
  const search = page.getByRole('searchbox', { name: 'Search work items' });
  await expect(search).toBeFocused();
  await search.fill('Gather requirements');
  await expect(page.getByText('No matching work items')).toBeVisible();

  await page.getByRole('checkbox', { name: 'Include collapsed rows' }).check();
  const match = page.getByRole('treeitem').filter({ hasText: 'Gather requirements' });
  await expect(match).toBeVisible();
  await match.getByRole('checkbox', { name: /Select 1\.1 Gather requirements/ }).check();
  await page.getByRole('textbox', { name: 'Label', exact: true }).fill('searched');
  await page.getByRole('button', { name: 'Add for 1' }).click();
  await showOutlineColumn(page, 'Labels');
  await expect(match.getByLabel('Labels: searched')).toBeVisible();

  await page.getByRole('combobox', { name: 'Bulk label action' }).selectOption('remove');
  await page.getByRole('button', { name: 'Remove for 1' }).click();
  await expect(match.getByLabel('Labels: searched')).toBeHidden();

  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(page.getByRole('treeitem', { selected: true })).toBeFocused();
});

test('links Jira and overlays manually refreshed status without delaying project load', async ({ page, request }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');

  const firstRow = page.getByRole('treeitem').first();
  await page.getByLabel('Issue key or browse URL').fill('proj-123');
  await page.getByRole('button', { name: 'Link', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText(/Saved/);
  await expect(page.getByText('PROJ-123', { exact: true })).toBeVisible();

  const loaded = record(await (await request.get('/api/project?project=project.json')).json());
  const project = record(loaded.project);
  const items = project.items;
  if (!Array.isArray(items) || !items[0]) throw new Error('Expected a linked item.');
  const linkedItem = record(items[0]);
  if (typeof project.projectId !== 'string' || typeof linkedItem.id !== 'string')
    throw new Error('Expected project and item identities.');
  const projectId = project.projectId;
  const linkedItemId = linkedItem.id;

  // The real endpoint is independent from project loading and clearly reports missing server configuration.
  const unavailable = await request.post('/api/jira/refresh?project=project.json', {
    data: { itemIds: [linkedItemId] }
  });
  expect(unavailable.status()).toBe(503);

  let refreshCalls = 0;
  await page.route('**/api/jira/refresh?*', async (route) => {
    refreshCalls += 1;
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        projectId,
        revision: loaded.revision,
        results: {
          [linkedItemId]: {
            ok: true,
            issueKey: 'PROJ-123',
            issue: {
              key: 'PROJ-123',
              url: 'https://jira.example.com/browse/PROJ-123',
              summary: 'Jira browser proof',
              issueType: 'Epic',
              status: 'In Progress',
              details: {
                kind: 'epic',
                stories: 2,
                tasks: 1,
                bugs: 1,
                storySubtasks: {
                  total: 1,
                  complete: 1,
                  items: [
                    {
                      key: 'PROJ-124',
                      url: 'https://jira.example.com/browse/PROJ-124',
                      summary: 'Completed browser subtask',
                      status: 'Done',
                      complete: true,
                      parentKey: 'PROJ-120'
                    }
                  ]
                }
              }
            }
          }
        }
      })
    });
  });

  await showOutlineColumn(page, 'Jira');
  await expect(firstRow.getByText('Not refreshed')).toBeVisible();
  await page.getByRole('button', { name: 'Refresh Jira' }).first().click();
  await expect(firstRow.getByText('In Progress')).toBeVisible();
  await expect(page.getByText('Jira browser proof')).toBeVisible();
  await page.getByText('Story subtasks: 1 of 1 complete').click();
  await expect(page.getByText('Completed browser subtask')).toBeVisible();
  expect(refreshCalls).toBe(1);

  // Only column visibility survives reload; external Jira data does not.
  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('treeitem').first().getByText('Not refreshed')).toBeVisible();
  await expect(page.getByText('Jira browser proof')).toHaveCount(0);
  expect(refreshCalls).toBe(1);
});

test('navigates filtered dependency results with Ctrl+n/Ctrl+p before adding from the keyboard', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');

  await page.getByRole('button', { name: 'Calendar' }).click();
  await expect(page.getByLabel('Project start')).toBeFocused();
  await page.keyboard.press('Escape');

  const target = page.getByRole('treeitem').filter({ hasText: 'Deliver first slice' });
  await target.click();
  await target.press('d');
  const dialog = page.getByRole('dialog', { name: 'Add dependency' });
  const search = dialog.getByRole('searchbox', { name: 'Search work items' });
  const listbox = dialog.getByRole('listbox', { name: 'Dependency candidates' });
  const options = listbox.getByRole('option');
  await expect(search).toBeFocused();
  const optionCount = await options.count();
  if (optionCount < 2) throw new Error('Expected at least two dependency candidates.');
  const firstId = await options.first().getAttribute('id');
  const lastId = await options.nth(optionCount - 1).getAttribute('id');
  if (!firstId || !lastId) throw new Error('Expected dependency options to have IDs.');
  await expect(search).toHaveAttribute('aria-activedescendant', firstId);

  for (let index = 1; index < optionCount; index += 1) await search.press('Control+n');
  await expect(search).toHaveAttribute('aria-activedescendant', lastId);
  await search.press('Control+n');
  await expect(search).toHaveAttribute('aria-activedescendant', lastId);
  for (let index = optionCount - 1; index > 0; index -= 1) await search.press('Control+p');
  await expect(search).toHaveAttribute('aria-activedescendant', firstId);
  await search.press('Control+p');
  await expect(search).toHaveAttribute('aria-activedescendant', firstId);
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('list', { name: 'Predecessors' })).not.toContainText('Gather requirements');

  await search.fill('scope approved');
  await expect(options).toHaveCount(1);
  const filteredId = await options.first().getAttribute('id');
  if (!filteredId) throw new Error('Expected the filtered dependency option to have an ID.');
  await expect(search).toHaveAttribute('aria-activedescendant', filteredId);
  await search.press('Control+n');
  await search.press('Control+p');
  await expect(search).toHaveAttribute('aria-activedescendant', filteredId);
  await expect(dialog).toBeVisible();

  await search.fill('gather requirements');
  await search.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('list', { name: 'Predecessors' })).toContainText('Gather requirements');
});

test('reparents a selected item from the searchable move picker', async ({ page, request }) => {
  // Use an isolated, dependency-free project. The shared seed and earlier
  // dependency tests legitimately prohibit moving this task under its predecessor.
  const filename = 'zzz-move-ui.json';
  expect(
    (await request.post('/api/projects', { data: { operation: 'create', filename, title: 'Move UI test' } })).status()
  ).toBe(201);
  const loaded = record(await (await request.get(`/api/project?project=${filename}`)).json());
  if (typeof loaded.revision !== 'string') throw new Error('Expected project revision.');
  const prepared = await request.post(`/api/commands?project=${filename}`, {
    data: {
      expectedRevision: loaded.revision,
      commands: [
        { as: 'group', command: { type: 'create-first', title: 'Define scope' } },
        { command: { type: 'create-sibling', targetId: '$group', title: 'Deliver first slice' } }
      ]
    }
  });
  expect(prepared.status()).toBe(200);
  await page.goto(`/?project=${filename}`);
  await page.waitForLoadState('networkidle');

  const target = page.getByRole('treeitem').filter({ hasText: 'Deliver first slice' });
  await target.click();
  await target.press('m');
  const dialog = page.getByRole('dialog', { name: 'Move subtree' });
  const search = dialog.getByRole('searchbox', { name: 'Search work items' });
  await expect(search).toBeFocused();
  await search.fill('define scope');
  await search.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(target).toHaveAttribute('aria-level', '2');
  await expect(target).toHaveAttribute('aria-selected', 'true');
});

test('selects and focuses a predecessor from the details sidebar with the keyboard', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');

  const root = page.getByRole('treeitem').filter({ hasText: 'Define scope' });
  await root.press('l');
  const target = page.getByRole('treeitem').filter({ hasText: 'Scope approved' });
  await target.click();

  const predecessor = page.getByRole('button', {
    name: 'Select predecessor 1.1 Gather requirements in outline'
  });
  await expect(predecessor).toContainText(/1\.1\s*Gather requirements/);
  await predecessor.press('Enter');

  const selectedPredecessor = page.getByRole('treeitem').filter({ hasText: 'Gather requirements' });
  await expect(selectedPredecessor).toHaveAttribute('aria-selected', 'true');
  await expect(selectedPredecessor).toBeFocused();
});

test('scrolls the outline and the timeline as a single surface', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.setViewportSize({ width: 1280, height: 300 });
  await page.getByRole('treeitem', { selected: true }).press('ArrowRight');

  // Two scroll containers would let the chart drift out of line with the outline.
  const board = page.locator('section').filter({ has: page.getByRole('tree') });
  await expect(board).toHaveCount(1);
  const scrollers = await board.evaluate(
    (element) =>
      [element, ...element.querySelectorAll('*')].filter((node) => {
        const style = getComputedStyle(node);
        return (
          (node.scrollHeight - node.clientHeight > 2 && /auto|scroll/.test(style.overflowY)) ||
          (node.scrollWidth - node.clientWidth > 2 && /auto|scroll/.test(style.overflowX))
        );
      }).length
  );
  expect(scrollers).toBe(1);

  const rowTop = async () => (await page.getByRole('treeitem').first().boundingBox())?.y ?? 0;
  const chartTop = async () => (await page.getByTestId('gantt').boundingBox())?.y ?? 0;
  const offset = (await rowTop()) - (await chartTop());
  await board.evaluate((element) => element.scrollBy(0, 120));
  expect((await rowTop()) - (await chartTop())).toBeCloseTo(offset, 0);

  await board.evaluate((element) => (element.scrollTop = 0));
  const selectedId = await page.getByRole('treeitem', { selected: true }).getAttribute('id');
  await page.keyboard.press('Control+e');
  await expect.poll(() => board.evaluate((element) => element.scrollTop)).toBe(36);
  await page.keyboard.press('Control+y');
  await expect.poll(() => board.evaluate((element) => element.scrollTop)).toBe(0);
  await expect(page.getByRole('treeitem', { selected: true })).toHaveAttribute('id', selectedId ?? '');

  const halfPage = await board.evaluate((element) => ({
    rows: Math.max(1, Math.floor(element.clientHeight / 36 / 2)),
    scroll: Math.floor(Math.min(element.clientHeight * 0.5, element.scrollHeight - element.clientHeight))
  }));
  const rows = page.getByRole('treeitem');
  const targetId = await rows.nth(Math.min(halfPage.rows, (await rows.count()) - 1)).getAttribute('id');
  await page.keyboard.press('Control+d');
  await expect.poll(() => board.evaluate((element) => element.scrollTop)).toBeCloseTo(halfPage.scroll, 0);
  await expect(page.getByRole('treeitem', { selected: true })).toHaveAttribute('id', targetId ?? '');

  await page.keyboard.press('Control+u');
  await expect.poll(() => board.evaluate((element) => element.scrollTop)).toBe(0);
  await expect(page.getByRole('treeitem', { selected: true })).toHaveAttribute('id', selectedId ?? '');
});

test('zooms the timeline through fixed stops without breaking the shared surface', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');

  const zoom = page.getByRole('group', { name: 'Timeline zoom' });
  const level = zoom.locator('span[aria-live]');
  const chart = page.getByTestId('gantt');
  await expect(level).toHaveText('Day');

  const dayWidth = (await chart.boundingBox())?.width ?? 0;
  await zoom.getByRole('button', { name: 'Zoom out timeline' }).click();
  await expect(level).toHaveText('Week');

  // Zooming out compresses the plan until it fits the pane without scrolling.
  const weekWidth = (await chart.boundingBox())?.width ?? 0;
  expect(weekWidth).toBeLessThan(dayWidth);
  const board = page.locator('section').filter({ has: page.getByRole('tree') });
  expect(await board.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  // Week columns replace day columns, so the axis reaches further into the year.
  await expect(page.getByText('Sep 2026', { exact: true })).toBeVisible();

  await page.keyboard.press('-');
  await page.keyboard.press('-');
  await expect(level).toHaveText('Quarter');
  await expect(zoom.getByRole('button', { name: 'Zoom out timeline' })).toBeDisabled();

  await page.keyboard.press('+');
  await expect(level).toHaveText('Month');

  // The level survives a reload, because it is a local view preference.
  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('group', { name: 'Timeline zoom' }).locator('span[aria-live]')).toHaveText('Month');
});

test('collapses the details sidebar to give the board the full width', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');

  const sidebar = page.getByRole('complementary', { name: 'Item details' });
  const board = page.locator('section').filter({ has: page.getByRole('tree') });
  await expect(sidebar).toBeVisible();
  const narrowBoard = (await board.boundingBox())?.width ?? 0;

  await page.keyboard.press('\\');
  await expect(sidebar).toBeHidden();
  expect((await board.boundingBox())?.width ?? 0).toBeGreaterThan(narrowBoard);

  // The choice survives a reload, because it is a local view preference.
  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('complementary', { name: 'Item details' })).toBeHidden();

  await page.getByRole('button', { name: 'Show details sidebar' }).click();
  await expect(page.getByRole('complementary', { name: 'Item details' })).toBeVisible();
});

test('creates an empty project and an independent clone from the project controls', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const projectOptions = page.getByRole('combobox', { name: 'Project file' }).locator('option');
  const initialProjectCount = await projectOptions.count();

  await page.getByRole('button', { name: 'Clone' }).click();
  const cloneDialog = page.getByRole('dialog', { name: 'Clone project' });
  await expect(cloneDialog.getByLabel('Project title')).toBeFocused();
  await cloneDialog.getByLabel('Project title').fill('E2E cloned plan');
  await expect(cloneDialog.getByLabel('Filename')).toHaveValue('e2e-cloned-plan.json');
  await cloneDialog.getByRole('button', { name: 'Clone project' }).click();
  await expect(page).toHaveURL(/project=e2e-cloned-plan\.json/);
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('heading', { name: 'Plan: Define scope' })).toBeVisible();

  await page.getByRole('button', { name: 'New' }).click();
  const createDialog = page.getByRole('dialog', { name: 'New project' });
  await expect(createDialog.getByLabel('Project title')).toBeFocused();
  await createDialog.getByLabel('Project title').fill('E2E empty plan');
  await expect(createDialog.getByLabel('Filename')).toHaveValue('e2e-empty-plan.json');
  await createDialog.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/project=e2e-empty-plan\.json/);
  await expect(page.getByText('Start your work breakdown')).toBeVisible();
  await expect(projectOptions).toHaveCount(initialProjectCount + 2);
});

test('exposes semantic and rendered planned Gantt APIs', async ({ request }) => {
  const plannedResponse = await request.get('/api/gantt?project=project.json');
  expect(plannedResponse.ok()).toBe(true);
  const body = record(await plannedResponse.json());
  expect(body.ok).toBe(true);
  const gantt = record(body.gantt);
  expect(gantt.schemaVersion).toBe(1);
  expect(typeof gantt.revision).toBe('string');
  expect(Array.isArray(gantt.rows)).toBe(true);
  expect(Array.isArray(gantt.diagnostics)).toBe(true);

  const imageResponse = await request.get(
    '/api/gantt/image?project=project.json&format=svg&zoom=week&theme=dark&width=900'
  );
  expect(imageResponse.ok()).toBe(true);
  expect(imageResponse.headers()['content-type']).toContain('image/svg+xml');
  const svg = await imageResponse.text();
  expect(svg).toContain('<svg');
  expect(svg).toContain('Work breakdown structure');

  expect((await request.get('/api/gantt')).status()).toBe(400);
  expect((await request.get('/api/gantt/image?project=project.json&format=png')).status()).toBe(400);
  expect((await request.get('/api/gantt/image?project=project.json&zoom=decade')).status()).toBe(400);
  expect((await request.get('/api/gantt/image?project=project.json&theme=sepia')).status()).toBe(400);
  expect((await request.get('/api/gantt/image?project=project.json&width=639')).status()).toBe(400);
  expect((await request.get('/api/gantt/image?project=missing.json')).status()).toBe(404);
});
