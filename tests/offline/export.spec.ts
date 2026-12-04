import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { renderExportHtml, type ViewerAssets } from '../../src/lib/export-html';
import { EXPORT_FORMAT_VERSION, EXPORT_VIEWER_VERSION } from '../../src/lib/export-contract';
import type { WbsProject } from '../../src/lib/wbs';
import { exportProject } from '../fixtures/export-project';

let assets: ViewerAssets;
let directory = '';
test.beforeAll(async () => {
  assets = {
    javascript: await readFile(resolve('.export-viewer/viewer.js'), 'utf8'),
    css: await readFile(resolve('.export-viewer/viewer.css'), 'utf8')
  };
});
test.beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'enzyme-offline-'));
});
test.afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

function html(project = structuredClone(exportProject)) {
  return renderExportHtml(
    {
      formatVersion: EXPORT_FORMAT_VERSION,
      viewerVersion: EXPORT_VIEWER_VERSION,
      exportedAt: '2026-08-04T12:00:00.000Z',
      revision: 'sha256:offline-test',
      project
    },
    assets
  );
}

async function openFile(page: Page, context: BrowserContext, content: string, denyStorage = false) {
  const errors: string[] = [];
  const requests: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (/^https?:/.test(request.url())) requests.push(request.url());
  });
  await context.setOffline(true);
  await context.route('**/*', (route) => (/^https?:/.test(route.request().url()) ? route.abort() : route.continue()));
  await page.addInitScript((storageDenied) => {
    const attemptedNetwork = () => {
      document.documentElement.dataset.networkAttempts = String(
        Number(document.documentElement.dataset.networkAttempts ?? '0') + 1
      );
      throw new Error('Offline viewer attempted a network operation.');
    };
    window.fetch = async () => attemptedNetwork();
    XMLHttpRequest.prototype.open = attemptedNetwork;
    if (storageDenied)
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new Error('Storage denied');
        }
      });
  }, denyStorage);
  const filename = join(directory, 'shared-plan.html');
  await writeFile(filename, content);
  await page.goto(pathToFileURL(filename).href);
  return { filename, errors, requests };
}

async function expectOffline(page: Page, evidence: { errors: string[]; requests: string[] }) {
  expect(evidence.errors).toEqual([]);
  expect(evidence.requests).toEqual([]);
  expect(await page.locator('html').getAttribute('data-network-attempts')).toBeNull();
}

const row = (page: Page, title: string) => page.getByRole('treeitem').filter({ hasText: title });

test('opens the real file without a server and preserves search, people/label filters, and dependency navigation', async ({
  page,
  context
}) => {
  const evidence = await openFile(page, context, html());
  await expect(page.getByRole('heading', { name: exportProject.title, exact: true })).toBeVisible();
  await expect(page.getByText('Snapshot exported')).toContainText('2026-08-04T12:00:00.000Z');
  await expect(row(page, 'Preparation')).toBeFocused();
  await page.getByText('Snapshot information', { exact: true }).click();
  await expect(page.getByText('Revision: sha256:offline-test')).toBeVisible();
  await row(page, 'Preparation').press('l');
  await expect(row(page, 'Research')).toBeVisible();
  await page.keyboard.press('/');
  const search = page.getByRole('searchbox', { name: 'Search work items' });
  await expect(search).toBeFocused();
  await search.fill('Research');
  await expect(page.getByRole('treeitem')).toHaveCount(2);
  await expect(page.getByTestId('gantt').locator('svg[data-row-count]')).toHaveAttribute('data-row-count', '2');
  await page.getByRole('button', { name: 'Clear search' }).click();
  await page.getByRole('combobox', { name: 'Filter by label' }).selectOption('review');
  await expect(row(page, 'Implementation')).toBeHidden();
  await page.getByRole('combobox', { name: 'Filter by label' }).selectOption('');
  const people = page.locator('details[aria-label="Filter by people"]');
  await people.locator('summary').click();
  await people.getByRole('checkbox', { name: 'Ada', exact: true }).check();
  await people.locator('summary').click();
  await expect(page.getByRole('treeitem')).toHaveCount(2);
  // Predecessor navigation clears all filters and reveals the collapsed target.
  await people.locator('summary').click();
  await people.getByRole('checkbox', { name: 'Ada', exact: true }).uncheck();
  await people.locator('summary').click();
  await search.fill('Implementation');
  await expect(page.getByRole('heading', { name: 'Plan: Implementation' })).toBeVisible();
  await page.getByRole('button', { name: 'Select predecessor 1.1 Research in outline' }).click();
  await expect(row(page, 'Research')).toHaveAttribute('aria-selected', 'true');
  await expect(row(page, 'Research')).toBeFocused();
  await expect(search).toHaveValue('');
  await expectOffline(page, evidence);
});

test('keeps layout, zoom, themes, fonts, notes, calendar and viewer-only help interactive', async ({
  page,
  context
}) => {
  const evidence = await openFile(page, context, html());
  await expect(page.getByRole('tree')).toBeVisible();
  await page.getByRole('button', { name: 'Zoom out timeline' }).click();
  await expect(page.getByRole('group', { name: 'Timeline zoom' })).toContainText('Week');
  const divider = page.getByRole('separator', { name: 'Resize the outline pane' });
  const before = Number(await divider.getAttribute('aria-valuenow'));
  await divider.press('ArrowRight');
  expect(Number(await divider.getAttribute('aria-valuenow'))).toBeGreaterThan(before);
  const columns = page.locator('details[aria-label="Outline columns"]');
  await columns.locator('summary').click();
  await columns.getByRole('checkbox', { name: 'Dates', exact: true }).check();
  await columns.locator('summary').click();
  await expect(page.getByRole('separator', { name: 'Resize Dates column' })).toBeVisible();
  await page.getByRole('button', { name: 'Hide details sidebar' }).click();
  await expect(page.getByLabel('Item details')).toBeHidden();
  await page.getByRole('button', { name: 'Show details sidebar' }).click();
  await expect(page.getByLabel('Item details')).toBeVisible();
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.getByRole('button', { name: 'Switch to light theme' }).click();
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  expect(
    await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].some((font) => font.family.includes('Inter') && font.status === 'loaded');
    })
  ).toBe(true);
  await row(page, 'Implementation').click();
  await expect(
    page.getByLabel('Item details').getByText(exportProject.items[1].notes ?? '', { exact: true })
  ).toBeVisible();
  await expect(page.getByText('PLAN-123', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Calendar', exact: true }).click();
  const calendar = page.getByRole('dialog', { name: 'Project calendar' });
  await expect(calendar.getByText('Tuesday, Thursday')).toBeVisible();
  await expect(calendar.getByText('2026-08-06', { exact: true })).toBeVisible();
  await expect(calendar.getByRole('button', { name: 'Save calendar' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Keyboard commands' }).click();
  const help = page.getByRole('dialog', { name: 'Keyboard commands' });
  await expect(help.getByText('Edit', { exact: true })).toHaveCount(0);
  await expect(help.getByText('Restructure', { exact: true })).toHaveCount(0);
  await expectOffline(page, evidence);
});

test('contains hostile titles/notes as text and never exposes mutation actions or changes its snapshot', async ({
  page,
  context
}) => {
  const project = structuredClone(exportProject);
  project.title = '</title><script>window.pwned=true</script> & Review';
  const evidence = await openFile(page, context, html(project));
  await expect(page.getByRole('heading', { name: project.title, exact: true })).toBeVisible();
  const snapshot = await page.locator('#enzyme-plan-snapshot').textContent();
  await expect(page.locator('script')).toHaveCount(3);
  await expect(page.locator('img[src]')).toHaveCount(0);
  expect(await page.evaluate(() => Object.hasOwn(window, 'pwned'))).toBe(false);
  for (const name of ['Sibling', 'Child', 'Delete selected subtree', 'Export HTML', 'New', 'Clone', 'Refresh Jira'])
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  const initialRows = await page.getByRole('treeitem').allTextContents();
  for (const key of ['e', 'Enter', 'o', 'Shift+o', 'x', 'd', 'm', 'n', 'a', 'Alt+ArrowDown', 'Alt+ArrowRight'])
    await row(page, 'Preparation').press(key);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.getByRole('treeitem').allTextContents()).toEqual(initialRows);
  expect(await page.locator('#enzyme-plan-snapshot').textContent()).toBe(snapshot);
  await expectOffline(page, evidence);
});

test('works when file-origin storage is denied', async ({ page, context }) => {
  const evidence = await openFile(page, context, html(), true);
  await expect(page.getByRole('tree')).toBeVisible();
  await row(page, 'Preparation').press('l');
  await expect(row(page, 'Research')).toBeVisible();
  await page.getByRole('button', { name: 'Zoom out timeline' }).click();
  await expect(page.getByRole('group', { name: 'Timeline zoom' })).toContainText('Week');
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expectOffline(page, evidence);
});

test('opens an empty project without offering creation', async ({ page, context }) => {
  const empty = structuredClone(exportProject);
  empty.items = [];
  const evidence = await openFile(page, context, html(empty));
  await expect(page.getByText('This plan has no work items')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create first item' })).toHaveCount(0);
  await expectOffline(page, evidence);
});

test('opens a larger 500-item plan and filters the synchronized chart', async ({ page, context }) => {
  const large: WbsProject = structuredClone(exportProject);
  large.items = Array.from({ length: 500 }, (_, index) => ({
    id: randomUUID(),
    title: `Task ${index}`,
    durationDays: 0.25,
    dependencies: [],
    children: []
  }));
  const evidence = await openFile(page, context, html(large));
  await expect(page.getByRole('treeitem')).toHaveCount(500);
  await page.getByRole('searchbox').fill('Task 499');
  await expect(page.getByRole('treeitem')).toHaveCount(1);
  await expect(page.getByTestId('gantt').locator('svg[data-row-count]')).toHaveAttribute('data-row-count', '1');
  await expectOffline(page, evidence);
});

test('reports an unsupported snapshot rather than mounting an editor', async ({ page, context }) => {
  const evidence = await openFile(page, context, html().replace('"formatVersion":1', '"formatVersion":99'));
  await expect(page.getByRole('alert')).toContainText('Unsupported plan snapshot format');
  await expect(page.getByRole('tree')).toHaveCount(0);
  await expectOffline(page, evidence);
});
