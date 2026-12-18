import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  createDefaultMockGitHubState,
  startMockGitHubHttpServer,
  type MockGitHubState
} from '../fixtures/mock-github-server';

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an API object.');
  return value as Record<string, unknown>;
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolveReady, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolveReady());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not acquire free port.');
  await new Promise<void>((resolveClosed) => server.close(() => resolveClosed()));
  return address.port;
}

async function waitForHttp(url: string, child: ChildProcess, logs: { text: string }): Promise<void> {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`Enzyme test server exited prematurely (${child.exitCode}).\n${logs.text}`);
    }
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // keep polling until server listens
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${url}.\n${logs.text}`);
}

async function stopChild(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null || child.pid === undefined) return;
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill('SIGTERM');
  }
  await Promise.race([new Promise((r) => child.once('exit', r)), new Promise((r) => setTimeout(r, 3_000))]);
}

let tempDir: string;
let mockState: MockGitHubState;
let mockServer: { url: string; close: () => Promise<void> };
let appChild: ChildProcess | undefined;
let appBaseUrl: string;

test.beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'enzyme-gh-e2e-'));
  mockState = createDefaultMockGitHubState(new Date().toISOString());
  mockServer = await startMockGitHubHttpServer(mockState);

  const port = await freePort();
  appBaseUrl = `http://127.0.0.1:${port}`;
  const builtEntry = resolve(process.cwd(), 'build/index.js');
  const useBuilt = existsSync(builtEntry);
  const cmd = useBuilt ? process.execPath : 'pnpm';
  const args = useBuilt
    ? [resolve(process.cwd(), 'scripts/start.js')]
    : ['exec', 'vite', 'dev', '--host', '127.0.0.1', '--port', String(port)];

  const logs = { text: '' };
  appChild = spawn(cmd, args, {
    cwd: process.cwd(),
    detached: true,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      ENZYME_DATA_FILE: join(tempDir, 'project.json'),
      ENZYME_GITHUB_TOKEN: mockState.token,
      ENZYME_GITHUB_API_URL: mockServer.url,
      ENZYME_JIRA_BASE_URL: '',
      ENZYME_JIRA_PAT: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  appChild.stdout?.on('data', (chunk: Buffer) => (logs.text += chunk.toString()));
  appChild.stderr?.on('data', (chunk: Buffer) => (logs.text += chunk.toString()));

  await waitForHttp(`${appBaseUrl}/api/github/status`, appChild, logs);
});

test.afterAll(async () => {
  await stopChild(appChild);
  await mockServer?.close();
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

test('GitHub Planning & Execution end-to-end across UC-1 through UC-6', async ({ page }) => {
  // Seed a clean project with two people and three WBS items via the authoritative REST API
  const filename = 'gh-e2e.json';
  const createRes = await page.request.post(`${appBaseUrl}/api/projects`, {
    data: { operation: 'create', filename, title: 'Q3 Platform Execution' }
  });
  expect(createRes.status()).toBe(201);

  const loaded = record(await (await page.request.get(`${appBaseUrl}/api/project?project=${filename}`)).json());
  if (typeof loaded.revision !== 'string') throw new Error('Missing revision');

  const createAdaRes = await page.request.post(`${appBaseUrl}/api/project?project=${filename}`, {
    data: { expectedRevision: loaded.revision, command: { type: 'create-person', name: 'Ada Lovelace' } }
  });
  expect(createAdaRes.status()).toBe(200);
  const afterAda = record(await createAdaRes.json());

  const createGraceRes = await page.request.post(`${appBaseUrl}/api/project?project=${filename}`, {
    data: { expectedRevision: afterAda.revision, command: { type: 'create-person', name: 'Grace Hopper' } }
  });
  expect(createGraceRes.status()).toBe(200);
  const afterGrace = record(await createGraceRes.json());
  const graceId = typeof afterGrace.affectedItemId === 'string' ? afterGrace.affectedItemId : '';
  expect(graceId).toBeTruthy();

  const batchRes = await page.request.post(`${appBaseUrl}/api/commands?project=${filename}`, {
    data: {
      expectedRevision: afterGrace.revision,
      commands: [
        { as: 'sso', command: { type: 'create-first', title: 'Unified SSO Auth', durationDays: 5 } },
        {
          as: 'drift',
          command: { type: 'create-sibling', targetId: '$sso', title: 'Legacy Audit Cleanup', durationDays: 2 }
        },
        {
          as: 'native',
          command: { type: 'create-sibling', targetId: '$drift', title: 'Datacenter Rack Setup', durationDays: 3 }
        },
        { command: { type: 'set-item-assignees', targetId: '$native', assigneeIds: [graceId] } },
        { command: { type: 'set-item-percent-complete', targetId: '$native', percentComplete: 35 } }
      ]
    }
  });
  expect(batchRes.status()).toBe(200);

  // Navigate to the seeded project
  await page.goto(`${appBaseUrl}/?project=${filename}`);
  await expect(page.getByText('Unified SSO Auth').first()).toBeVisible();

  // --- UC-1: Configure GitHub Project Scope & Roster Handles ---
  await page.getByRole('button', { name: 'GitHub', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'GitHub integration' })).toBeVisible();
  await page.getByLabel('GitHub organization').fill('acme');
  await page.getByRole('button', { name: 'Discover projects' }).click();
  const fixVersionSelect = page.getByRole('combobox', { name: 'Active release Fix Version' });
  await expect(fixVersionSelect).toBeVisible();
  await page.getByRole('combobox', { name: 'Default tracking repository' }).selectOption('acme/platform');
  await fixVersionSelect.selectOption('v2.4');
  await page.getByRole('button', { name: 'Save GitHub settings' }).click();
  await expect(page.getByText('GitHub integration settings saved.')).toBeVisible();

  await page.getByLabel('GitHub handle for Ada Lovelace').fill('@ada');
  await page.getByRole('button', { name: 'Save', exact: true }).first().click();
  await expect(page.getByText('@ada', { exact: true })).toBeVisible();

  await page.getByLabel('GitHub handle for Grace Hopper').fill('grace');
  await page.getByRole('button', { name: 'Save', exact: true }).nth(1).click();
  await expect(page.getByText('@grace', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog' }).click();

  // --- UC-2: Link existing issues (#10 to SSO, #12 to Drift) & Create-and-Link a new issue ---
  const ghInput = page.getByLabel('Link GitHub issue');
  await ghInput.fill('#10');
  await page.getByRole('button', { name: 'Link issue', exact: true }).click();
  await expect(page.getByText('acme/platform#10')).toBeVisible();

  // Refresh live overlay & verify cross-repo PR summary
  await page
    .getByRole('button', { name: /Refresh GitHub/i })
    .first()
    .click();
  await expect(page.getByText('Unified SSO authentication')).toBeVisible();
  await expect(page.getByText(/1\/2 PRs merged/)).toBeVisible();

  // Create-and-link a new tracking issue from Enzyme
  await page.getByRole('button', { name: 'Create issue', exact: true }).click();
  await page.getByLabel('Title', { exact: true }).fill('SSO token rotation audit');
  await page.getByRole('button', { name: 'Create & link', exact: true }).click();
  await expect(page.getByText('acme/platform#15')).toBeVisible();

  // Link #12 (v2.5 drift) to Legacy Audit Cleanup
  await page.getByRole('treeitem', { name: /Legacy Audit Cleanup/ }).click();
  await page.getByLabel('Link GitHub issue').fill('#12');
  await page.getByRole('button', { name: 'Link issue', exact: true }).click();
  await expect(page.getByText('acme/platform#12')).toBeVisible();

  // --- UC-3: Reconcile Plan Scope vs. GitHub Project ---
  await page.getByRole('button', { name: 'Reconcile', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'GitHub scope reconciliation' })).toBeVisible();
  await expect(page.getByRole('tab', { name: /Tracked & In-Scope/i })).toBeVisible();
  await expect(page.getByText('Billing webhook retry queue')).toBeVisible();

  // Switch to Unclassified Queue tab and classify #14 (not yet in Project v2) to v2.4
  await page.getByRole('tab', { name: /Unclassified/i }).click();
  await expect(page.getByText('Untriaged tracking repo issue')).toBeVisible();
  await page.getByRole('button', { name: 'Add to Project & classify' }).click();
  await expect(page.getByText('Untriaged tracking repo issue')).toHaveCount(0);
  await page.getByRole('button', { name: 'Close dialog' }).click();

  // --- UC-4 & UC-5: Switch to Execution Workspace, mutate stages, inspect history, toggle native tasks ---
  await page.getByRole('button', { name: 'Execution', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Queue and delivery Kanban board' })).toBeVisible();
  await expect(page.getByText('Unified SSO authentication')).toBeVisible();
  await expect(page.getByText('Billing webhook retry queue')).toBeVisible();

  // Multi-Fix-Version & No Fix Version filtering right in Queue & Delivery
  await expect(page.getByText('Rate limiter container contract')).toHaveCount(0);
  await page.getByText('Fix Version: v2.4').click();
  await page.getByLabel('No Fix Version').check();
  await expect(page.getByText('Rate limiter container contract')).toBeVisible();
  await expect(page.locator('li[data-issue-key="acme/platform#13"]').getByText('No Fix Version')).toBeVisible();

  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect(page.getByText('Legacy audit export cleanup')).toBeVisible();
  await expect(page.locator('li[data-issue-key="acme/platform#12"]').getByText('v2.5')).toBeVisible();

  // Verify the page itself never grows ghost outer scrollbars (only the board & columns scroll)
  const pageOverflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    scrollHeight: document.documentElement.scrollHeight,
    clientHeight: document.documentElement.clientHeight
  }));
  expect(pageOverflow.scrollWidth).toBe(pageOverflow.clientWidth);
  expect(pageOverflow.scrollHeight).toBe(pageOverflow.clientHeight);

  await page.getByText('Fix Version: All').click();
  await page.getByRole('button', { name: 'Default (v2.4)' }).click();
  await expect(page.getByText('Legacy audit export cleanup')).toHaveCount(0);
  await expect(page.getByText('Rate limiter container contract')).toHaveCount(0);

  // Verify columns are laid out side-by-side on desktop (Kanban board)
  const readyBox = await page.getByRole('region', { name: 'Stage Ready' }).boundingBox();
  const inProgressBox = await page.getByRole('region', { name: 'Stage In Progress' }).boundingBox();
  expect(readyBox).toBeTruthy();
  expect(inProgressBox).toBeTruthy();
  expect(inProgressBox!.x).toBeGreaterThan(readyBox!.x);

  // Move #11 from Ready -> In Progress via select
  const select11 = page.getByLabel('Stage for acme/platform#11');
  await expect(select11).toHaveValue('opt_ready');
  await select11.selectOption('opt_in_progress');
  await expect(page.getByLabel('Stage for acme/platform#11')).toHaveValue('opt_in_progress');

  // Verify non-optimistic error handling when GitHub rejects a stage change
  mockState.failNextMutation = 'Simulated permission error';
  await page.getByLabel('Stage for acme/platform#11').selectOption('opt_done');
  await expect(page.getByText(/Simulated permission error/)).toBeVisible();
  await expect(page.getByLabel('Stage for acme/platform#11')).toHaveValue('opt_in_progress');

  // Drag #11 from In Progress column -> In Review column (scroll target into view so both adjacent columns are visible)
  const card11 = page.locator('li[data-issue-key="acme/platform#11"]');
  const inReviewColumn = page.getByRole('region', { name: 'Stage In Review' });
  await inReviewColumn.scrollIntoViewIfNeeded();
  await card11.dragTo(inReviewColumn);
  await expect(inReviewColumn.locator('li[data-issue-key="acme/platform#11"]')).toBeVisible();
  await expect(page.getByLabel('Stage for acme/platform#11')).toHaveValue('opt_in_review');

  // Hover PR chip for quick merge-readiness popover preview, then click to open PR sidebar (UC-5)
  const prChip10 = page.getByRole('button', { name: /Pull requests for acme\/platform#10/i });
  await prChip10.hover();
  const prPopover = page.getByRole('dialog', { name: 'Pull request readiness preview for acme/platform#10' });
  await expect(prPopover).toBeVisible();
  await expect(prPopover.getByText('ui-web#88')).toBeVisible();
  await expect(prPopover.getByText('Failing: unit-tests')).toBeVisible();
  await expect(prPopover.getByText('GH')).toBeVisible();
  await expect(prPopover.getByText('auth-svc#41')).toBeVisible();

  // Verify opening the PR hover popover never introduces ghost outer scrollbars
  const popoverOverflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    scrollHeight: document.documentElement.scrollHeight,
    clientHeight: document.documentElement.clientHeight
  }));
  expect(popoverOverflow.scrollWidth).toBe(popoverOverflow.clientWidth);
  expect(popoverOverflow.scrollHeight).toBe(popoverOverflow.clientHeight);

  // Clicking the PR chip dismisses the popover and opens the right sidebar directly on Pull Requests
  await prChip10.click();
  await expect(prPopover).toHaveCount(0);
  const issueSidebar = page.getByRole('dialog', { name: 'Issue sidebar for acme/platform#10' });
  await expect(issueSidebar).toBeVisible();
  await expect(issueSidebar.getByRole('tab', { name: /Pull Requests/i })).toHaveAttribute('aria-selected', 'true');
  await expect(issueSidebar.getByText('acme/ui-web#88')).toBeVisible();
  await expect(issueSidebar.getByText('Grace Hopper')).toBeVisible();
  await expect(issueSidebar.getByText('2 unresolved threads')).toBeVisible();
  await expect(issueSidebar.getByText('auth-svc#41')).toBeVisible();
  await issueSidebar.getByRole('button', { name: 'Close issue sidebar' }).click();
  await expect(issueSidebar).toHaveCount(0);

  // Inspect Stage Transition History on #10 (opens sidebar directly on Stage History tab)
  await page.getByRole('button', { name: 'Inspect stage history for acme/platform#10' }).click();
  await expect(issueSidebar).toBeVisible();
  await expect(issueSidebar.getByRole('tab', { name: /Stage History/i })).toHaveAttribute('aria-selected', 'true');
  await expect(issueSidebar.getByText(/Stage Transition History/i)).toBeVisible();
  await expect(issueSidebar.getByText(/Ready → In Progress/)).toBeVisible();
  await issueSidebar.getByRole('button', { name: 'Close issue sidebar' }).click();

  // Toggle Active Native Tasks (FR-4.5) and verify Jump to Plan
  await page.getByLabel('Include active native tasks').check();
  await expect(page.getByText(/Datacenter Rack Setup/)).toBeVisible();

  // --- UC-6: People & Activity ---
  await page.getByRole('tab', { name: /People & Activity/i }).click();
  await expect(page.getByText('Ada Lovelace')).toBeVisible();
  await expect(page.getByText('Grace Hopper')).toBeVisible();
  await expect(page.getByText(/Fix token refresh test/)).toBeVisible();
  await page
    .getByRole('button', { name: /Show 1 PR awaiting review/i })
    .nth(1)
    .click();
  await expect(page.getByRole('link', { name: /acme\/ui-web#88 Wire SSO sign-/ })).toBeVisible();

  // Switch back to Queue and jump to Plan from a native task
  await page.getByRole('tab', { name: /Queue & Delivery/i }).click();
  await page.getByRole('button', { name: 'Open in Plan' }).first().click();
  await expect(page.getByRole('treeitem', { name: /Datacenter Rack Setup/ })).toBeVisible();
});

test('Spine commit survives reload, appears on the owner desk and can be inspected in the release tree', async ({
  page
}) => {
  const state = createDefaultMockGitHubState();
  Object.assign(mockState, state);
  const [epic, child] = mockState.issues;
  epic.labels = ['epic'];
  child.parentId = epic.nodeId;
  child.assignees = ['ada'];
  child.pullRequests[0].referenceOnly = true;
  epic.pullRequests
    .find((pr) => pr.number === 88)
    ?.checkContexts?.push(
      { name: 'typecheck', status: 'COMPLETED', conclusion: 'SUCCESS' },
      { name: 'deploy', status: 'COMPLETED', conclusion: 'SKIPPED' }
    );
  child.pullRequests.push(...epic.pullRequests, {
    ...child.pullRequests[0],
    nodeId: 'PR_billing_20',
    state: 'CLOSED',
    number: 20,
    url: 'https://github.com/acme/billing-svc/pull/20',
    title: 'Previous invoice design'
  });
  await openSpine(page, 'spine.json');
  await checkSpineCommit(page, child.title, epic.title);
});

async function openSpine(page: Page, filename: string) {
  const state = mockState;
  state.statusOptions = state.statusOptions.map((o) => ({
    ...o,
    name: o.name.replace('Up Next', 'Up next').replace('In Progress', 'In progress')
  }));
  const url = `${appBaseUrl}/api/project?project=${filename}`;
  await page.request.post(`${appBaseUrl}/api/projects`, { data: { operation: 'create', filename, title: 'Spine' } });
  const loaded = record(await (await page.request.get(url)).json());
  const saved = await page.request.post(url, {
    data: {
      expectedRevision: loaded.revision,
      command: {
        type: 'set-github-config',
        org: state.org,
        projectId: state.projectId,
        projectNumber: 15,
        projectTitle: 'Spine Backlog',
        trackingRepo: 'acme/platform',
        activeRepos: ['acme/billing-svc'],
        fixVersionFieldId: state.fixVersionFieldId,
        fixVersionFieldType: 'single-select',
        activeFixVersion: 'v2.4'
      }
    }
  });
  expect(saved.ok()).toBeTruthy();
  await page.goto(`${appBaseUrl}/?project=${filename}`);
}

async function checkSpineCommit(page: Page, childTitle: string, epicTitle: string) {
  const click = async (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('Plan');
  mockState.failNextMutation = 'Project is read-only';
  await click('Commit →');
  await expect(page.getByRole('alert')).toContainText('Project is read-only');
  await click('Commit →');
  await expect(page.getByRole('button', { name: 'Return acme/platform#11 to Ready' })).toBeVisible();
  await page.reload();
  await click('My Desk');
  await click('Start →');
  await expect(page.getByRole('button', { name: 'Blocked', exact: true })).toBeVisible();
  await click('Execution');
  await click('Bots');
  await expect(page.getByText('0/2')).toBeVisible();
  await click('By Epic');
  await expect(page.getByText(childTitle, { exact: false })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Draft billing-svc #19' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Merged auth-svc #41' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Closed billing-svc #20' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ready ui-web #88' })).toHaveAttribute(
    'href',
    'https://github.com/acme/ui-web/pull/88'
  );
  const viewport = page.viewportSize();
  const rows = page.getByRole('list', { name: 'Pull requests' }).getByRole('listitem');
  await expect(rows).toHaveCount(4);
  for (const width of [1440, 700]) {
    await page.setViewportSize({ width, height: 900 });
    const metadata = await page.getByText(/Epic #10 · v2.4/).boundingBox();
    const layout = await rows.evaluateAll((items) =>
      items.map((item) => {
        const { left, top, right } = item.getBoundingClientRect();
        return { left, top, right, fits: item.scrollWidth <= item.clientWidth };
      })
    );
    if (!metadata) throw new Error('Missing execution card details');
    expect(layout[0].top).toBeGreaterThanOrEqual(metadata.y + metadata.height);
    for (const row of layout) {
      expect(row.left).toEqual(metadata.x);
      expect(row.right).toEqual(layout[0].right);
      expect(row.fits).toBe(true);
    }
  }
  if (viewport) await page.setViewportSize(viewport);
  const failingCI = page.getByRole('button', { name: /CI failing.*ui-web#88/ });
  await expect(failingCI).toHaveText('CI 3/5');
  await failingCI.hover();
  const checks = page.getByRole('dialog', { name: 'Checks for acme/ui-web#88' });
  await expect(checks.getByRole('listitem')).toHaveCount(5);
  await expect(checks.getByRole('listitem').first()).toContainText(/unit-tests\s*Failed/);
  await page.keyboard.press('Escape');
  await expect(checks).toHaveCount(0);
  const pendingCI = page.getByRole('button', { name: /CI pending.*billing-svc#19/ });
  await expect(pendingCI).toHaveText('CI 0/1');
  await pendingCI.press('Enter');
  const pending = page.getByRole('dialog', { name: 'Checks for acme/billing-svc#19' });
  await expect(pending.getByRole('listitem')).toContainText('In progress');
  await page.keyboard.press('Escape');
  await expect(pending).toHaveCount(0);
  await click('Roadmap');
  await click('Expand all');
  await page.getByRole('button', { name: /Billing webhook retry queue/ }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toContainText('In progress');
  await expect(drawer).toContainText(epicTitle);
  const pr = (name: string) => drawer.getByRole('article', { name });
  await expect(pr('acme/auth-svc#41').getByText('Merged', { exact: true })).toBeVisible();
  await expect(pr('acme/billing-svc#20').getByText('Closed', { exact: true })).toBeVisible();
  const draft = pr('acme/billing-svc#19');
  await expect(draft.getByText('Draft', { exact: true })).toBeVisible();
  await expect(draft.getByText('References issue')).toBeVisible();
  await expect(draft.getByRole('button', { name: '/devbot review' })).toBeEnabled();
  const ready = pr('acme/ui-web#88');
  await expect(ready.getByText('Ready', { exact: true })).toBeVisible();
  await expect(ready.getByText('Closes issue')).toBeVisible();
  await expect(ready).toContainText('outside the configured team repositories');
  await expect(drawer.getByRole('button', { name: '/devbot review' })).toHaveCount(1);
  await ready.getByRole('button', { name: /CI failing/ }).hover();
  await expect(checks).toBeVisible();
  await expect(checks.getByRole('listitem').first()).toContainText(/unit-tests\s*Failed/);
  await expect(checks.getByRole('listitem').filter({ hasText: 'build' })).toContainText('Passed');
  await page.keyboard.press('Escape');
  await expect(checks).toHaveCount(0);
  await draft.getByRole('button', { name: /CI pending/ }).press('Enter');
  await expect(pending.getByRole('listitem')).toContainText('In progress');
  await page.keyboard.press('Escape');
  await expect(pending).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
}

test('Spine filters across views, moves an active issue and lists recent merges once even after issue closure', async ({
  page
}) => {
  Object.assign(mockState, createDefaultMockGitHubState(new Date().toISOString()));
  const [active, related, closed] = mockState.issues;
  active.statusOptionId = 'opt_in_progress';
  mockState.fixVersionFieldName = 'Target release';
  const recent = active.pullRequests[0];
  related.pullRequests.push({ ...recent, referenceOnly: true });
  closed.state = 'CLOSED';
  closed.statusOptionId = 'opt_done';
  closed.pullRequests.push({
    ...recent,
    referenceOnly: true,
    number: 42,
    nodeId: 'PR_auth_42',
    title: 'Previous merge',
    url: 'https://github.com/acme/auth-svc/pull/42',
    mergedAt: new Date(Date.now() - 36 * 3600000).toISOString()
  });
  await openSpine(page, 'spine-versions.json');
  const click = async (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('Execution');
  await page.getByText('Fix Version: All').click();
  await click('Default (v2.4)');
  const card = page.getByRole('button', { name: /#10 Unified SSO authentication/ });
  await card.click();
  await page.getByRole('combobox', { name: 'Fix version for acme/platform#10' }).selectOption('v2.5');
  await expect(card).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await click('My Desk');
  await expect(page.getByText('Fix Version: v2.4')).toBeVisible();
  await expect(card).toHaveCount(0);
  await click('Execution');
  await click('Recently merged');
  const merges = page.getByRole('region', { name: 'Recently merged' });
  await expect(merges.getByRole('article')).toHaveCount(1);
  await expect(merges).toContainText(related.title);
  await expect(merges).not.toContainText(active.title);
  await page.getByText('Fix Version: v2.4').click();
  await page.getByRole('checkbox', { name: 'v2.5' }).check();
  await page.keyboard.press('Escape');
  await expect(merges).toContainText(active.title);
  await expect(merges.getByRole('article')).toHaveCount(1);
  const window = merges.getByRole('combobox', { name: 'Merge window' });
  await expect(window).toHaveValue('24');
  await window.selectOption('72');
  await expect(merges.getByRole('article')).toHaveCount(2);
  await expect(merges.getByRole('article').last()).toContainText('Previous merge');
  await merges.getByRole('button', { name: /Legacy audit export cleanup/ }).click();
  await expect(page.getByRole('dialog')).toContainText('Done');
  await expect(page.getByRole('dialog').getByRole('combobox')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.reload();
  await click('Execution');
  await card.click();
  await expect(page.getByRole('combobox', { name: 'Fix version for acme/platform#10' })).toHaveValue('v2.5');
});

test('Spine reuses pending and fresh reads across WBS, refreshes on demand, expiry and queue edits', async ({
  page
}) => {
  const now = Date.now();
  await page.clock.setFixedTime(now);
  Object.assign(mockState, createDefaultMockGitHubState(new Date(now).toISOString()));
  const click = async (name: string) => page.getByRole('button', { name, exact: true }).click();
  const ready = page.getByRole('button', { name: 'Refresh', exact: true });
  const reads: string[] = [];
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/github/backlog?*', async (route) => {
    reads.push(route.request().url());
    await pending;
    await route.continue();
  });
  await openSpine(page, 'spine-cache.json');
  await expect.poll(() => reads.length).toBe(1);
  await click('WBS');
  await click('My Desk');
  release();
  await expect(ready).toBeEnabled();
  const desk = page.getByRole('combobox', { name: 'View desk for' });
  await desk.selectOption('grace');
  await page.getByText('Fix Version: All').click();
  await click('Default (v2.4)');
  await click('Execution');
  await click('Recently merged');
  const window = page.getByRole('combobox', { name: 'Merge window' });
  await window.selectOption('72');
  await click('WBS');
  await click('Execution');
  await expect(window).toHaveValue('72');
  await expect(page.getByText('Fix Version: v2.4')).toBeVisible();
  await click('My Desk');
  await expect(desk).toHaveValue('grace');
  await expect(ready).toBeEnabled();
  expect(reads).toHaveLength(1);

  await ready.click();
  await expect(ready).toBeEnabled();
  expect(reads).toHaveLength(2);
  await click('WBS');
  await page.clock.setFixedTime(now + 125000);
  await click('Plan');
  await expect(ready).toBeEnabled();
  expect(reads).toHaveLength(3);

  await click('Queue & People');
  const stage = page.getByLabel('Stage for acme/platform#11');
  await expect(stage).toHaveValue('opt_ready');
  await click('My Desk');
  await expect(ready).toBeEnabled();
  expect(reads).toHaveLength(3);
  await click('Queue & People');
  await stage.selectOption('opt_in_progress');
  await expect(stage).toHaveValue('opt_in_progress');
  await click('My Desk');
  await expect(page.getByRole('button', { name: /#11 Billing webhook retry queue/ })).toBeVisible();
  expect(reads).toHaveLength(4);
});
