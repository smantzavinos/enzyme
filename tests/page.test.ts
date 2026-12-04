import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Page from '../src/routes/+page.svelte';
import { applyCommand } from '../src/lib/server/project-service';
import { parseCommandRequest, type WbsCommand } from '../src/lib/commands';
import type { WbsItem, WbsProject } from '../src/lib/wbs';
import { parseOutlineLayout } from '../src/lib/outline-columns';
import { validateProject } from '../src/lib/validation';
import rawSeed from '../data/example-project.json';

const seedValidation = validateProject(rawSeed);
if (!seedValidation.ok) throw new Error(`Invalid test project: ${seedValidation.errors.join('; ')}`);
const seed = seedValidation.value;
const plainSeed = structuredClone(seed);
const clearDependencies = (items: WbsItem[]) =>
  items.forEach((item) => {
    item.dependencies = [];
    clearDependencies(item.children);
  });
clearDependencies(plainSeed.items);

afterEach(() => {
  cleanup();
  localStorage.removeItem(`enzyme-expanded-v1:${plainSeed.projectId}`);
  localStorage.removeItem('enzyme-outline-columns');
  localStorage.removeItem('enzyme-show-jira-status');
  vi.unstubAllGlobals();
});

function commandServer(initial: WbsProject = structuredClone(plainSeed)) {
  let project = initial;
  let revision = 'revision-1';
  return vi.fn(async (_url: string, options: RequestInit) => {
    const request = JSON.parse(options.body as string) as { expectedRevision: string; command: WbsCommand };
    if (request.expectedRevision !== revision)
      return { ok: false, json: async () => ({ ok: false, error: { message: 'Revision conflict.' } }) };
    const oldIds = new Set<string>();
    const collect = (items: WbsItem[]) =>
      items.forEach((item) => {
        oldIds.add(item.id);
        collect(item.children);
      });
    collect(project.items);
    const result = applyCommand(project, request.command);
    if (!result.ok) return { ok: false, json: async () => ({ ok: false, error: { message: result.error } }) };
    project = result.value;
    revision = `${revision}-next`;
    let affectedItemId = 'targetId' in request.command ? request.command.targetId : undefined;
    const findNew = (items: WbsItem[]): string | undefined => {
      for (const item of items) {
        if (!oldIds.has(item.id)) return item.id;
        const nested = findNew(item.children);
        if (nested) return nested;
      }
    };
    if (request.command.type.startsWith('create-')) affectedItemId = findNew(project.items);
    return { ok: true, json: async () => ({ ok: true, project, revision, affectedItemId }) };
  });
}

function renderPage(initial: WbsProject = structuredClone(plainSeed)) {
  vi.stubGlobal('fetch', commandServer(initial));
  render(Page, {
    params: {},
    form: null,
    data: {
      ok: true,
      project: structuredClone(initial),
      revision: 'revision-1',
      path: '/tmp/project.json',
      projects: ['project.json', 'roadmap.json'],
      selectedProject: 'project.json'
    }
  });
  return screen.getByRole('tree');
}

describe('keyboard-first tree', () => {
  it('selects and focuses the first work item on initial load', async () => {
    renderPage();
    const first = screen.getByText('Define scope').closest<HTMLElement>('[role=treeitem]')!;
    await waitFor(() => expect(document.activeElement).toBe(first));
    expect(first.getAttribute('aria-selected')).toBe('true');
  });

  it('shows rolled-up leaf effort for nested group rows without displaying dormant group durations', async () => {
    const nested = structuredClone(plainSeed);
    const group = nested.items[0];
    const nestedGroup = group.children[0];
    group.durationDays = 99;
    nestedGroup.durationDays = 88;
    nestedGroup.children = [
      {
        id: '11111111-1111-4111-8111-111111111112',
        title: 'Fractional task',
        durationDays: 0.1,
        dependencies: [],
        children: []
      },
      {
        id: '11111111-1111-4111-8111-111111111113',
        title: 'Another fractional task',
        durationDays: 0.2,
        dependencies: [],
        children: []
      },
      {
        id: '11111111-1111-4111-8111-111111111114',
        title: 'Milestone',
        durationDays: 0,
        dependencies: [],
        children: []
      }
    ];

    localStorage.setItem(`enzyme-expanded-v1:${nested.projectId}`, JSON.stringify([group.id, nestedGroup.id]));
    renderPage(nested);

    await waitFor(() => expect(screen.getAllByText('0.3d')).toHaveLength(2));
    expect(screen.queryByText('0.30000000000000004d')).toBeNull();
    expect(screen.queryByText('99d')).toBeNull();
    expect(screen.queryByText('88d')).toBeNull();
  });

  it('renders a tiny derived group effort without rounding it to zero', () => {
    const project = structuredClone(plainSeed);
    const group = project.items[0];
    group.durationDays = 99;
    group.children = [
      {
        id: '11111111-1111-4111-8111-111111111115',
        title: 'Tiny task',
        durationDays: 1e-13,
        dependencies: [],
        children: []
      }
    ];

    renderPage(project);

    expect(screen.getByText('1e-13d')).toBeTruthy();
    expect(screen.queryByText('0d')).toBeNull();
    expect(screen.queryByText('-0d')).toBeNull();
  });

  it('preserves a high-precision nonzero leaf duration instead of treating it as a milestone', async () => {
    const project = structuredClone(plainSeed);
    const group = project.items[0];
    const leaf = group.children[0];
    leaf.durationDays = 1e-13;
    localStorage.setItem(`enzyme-expanded-v1:${project.projectId}`, JSON.stringify([group.id]));
    renderPage(project);

    const leafRow = (await screen.findByText(leaf.title)).closest<HTMLElement>('[role=treeitem]');
    if (!leafRow) throw new Error('Expected high-precision leaf row.');
    expect(within(leafRow).getByText('1e-13d')).toBeTruthy();
    expect(leafRow.textContent).not.toContain('milestone');
  });

  it('uses bold type only for hierarchy groups, including filtered group rows', async () => {
    renderPage();
    const groupRow = screen.getByText('Define scope').closest<HTMLElement>('[role=treeitem]');
    if (!groupRow) throw new Error('Expected group tree row.');
    await fireEvent.keyDown(groupRow, { key: 'l' });

    expect(screen.getByText('Define scope').classList.contains('font-semibold')).toBe(true);
    expect(screen.getByText('Gather requirements').classList.contains('font-normal')).toBe(true);
    expect(screen.getByText('Scope approved').classList.contains('font-normal')).toBe(true);

    const tree = screen.getByRole('tree');
    await fireEvent.keyDown(tree, { key: '/' });
    await fireEvent.input(screen.getByRole('searchbox', { name: 'Search work items' }), {
      target: { value: 'define scope' }
    });

    expect(screen.getByText('Define scope').classList.contains('font-semibold')).toBe(true);
  });

  it('restores and persists project-scoped tree expansion', async () => {
    const group = plainSeed.items.find((item) => item.children.length > 0);
    if (!group) throw new Error('Expected a group in the seed.');
    const child = group.children[0];
    if (!child) throw new Error('Expected the group to have a child.');
    const storageKey = `enzyme-expanded-v1:${plainSeed.projectId}`;
    localStorage.setItem(storageKey, JSON.stringify([group.id, 'stale-id']));

    renderPage();
    const groupRow = screen.getByText(group.title).closest<HTMLElement>('[role=treeitem]');
    if (!groupRow) throw new Error('Expected a group tree row.');
    await screen.findByText(child.title);
    expect(groupRow.getAttribute('aria-expanded')).toBe('true');

    await fireEvent.keyDown(groupRow, { key: 'h' });
    expect(localStorage.getItem(storageKey)).toBe('[]');
    await fireEvent.keyDown(groupRow, { key: 'l' });
    expect(localStorage.getItem(storageKey)).toBe(JSON.stringify([group.id]));
  });

  it('shows available project files and saves to the selected file', async () => {
    renderPage();
    const picker: HTMLSelectElement = screen.getByRole('combobox', { name: 'Project file' });
    expect(picker.classList.contains('bg-surface')).toBe(true);
    expect(Array.from(picker.options).map((option) => option.value)).toEqual(['project.json', 'roadmap.json']);

    const first = screen.getByText('Define scope').closest('[role=treeitem]')!;
    await fireEvent.keyDown(first, { key: 'e' });
    const title = screen.getByLabelText('Title');
    await fireEvent.input(title, { target: { value: 'Changed' } });
    await fireEvent.keyDown(title, { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/project?project=project.json', expect.anything()));
  });

  it('updates the project calendar through an authoritative command', async () => {
    renderPage();
    await fireEvent.click(screen.getByRole('button', { name: 'Calendar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Project calendar' });
    const projectStart = screen.getByLabelText('Project start');
    await fireEvent.input(projectStart, { target: { value: '2026-08-10' } });
    await fireEvent.input(screen.getByLabelText('Non-working dates'), { target: { value: '2026-08-12' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Save calendar' }));
    await waitFor(() => expect(dialog.textContent).toContain('2026-08-13'));
  });

  it('adds and removes labels authoritatively and filters labeled branches', async () => {
    renderPage();
    await fireEvent.click(screen.getByRole('checkbox', { name: 'Labels' }));
    const first = screen.getByText('Define scope').closest<HTMLElement>('[role=treeitem]')!;
    await fireEvent.input(screen.getByLabelText('New label'), { target: { value: 'release' } });
    await fireEvent.click(screen.getByRole('button', { name: /^Add$/ }));
    await waitFor(() => expect(within(first).getByLabelText('Labels: release')).toBeTruthy());

    const second = screen.getByText('Deliver first slice').closest<HTMLElement>('[role=treeitem]')!;
    second.focus();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Plan: Deliver first slice' })).toBeTruthy());
    await fireEvent.input(screen.getByLabelText('New label'), { target: { value: 'backend' } });
    await fireEvent.click(screen.getByRole('button', { name: /^Add$/ }));
    await waitFor(() => expect(within(second).getByLabelText('Labels: backend')).toBeTruthy());

    const filter = screen.getByRole('combobox', { name: 'Filter by label' });
    expect(filter.classList.contains('bg-surface')).toBe(true);
    await fireEvent.change(filter, { target: { value: 'release' } });
    await waitFor(() => expect(screen.getAllByRole('treeitem')).toHaveLength(1));
    expect(screen.getByText('Define scope')).toBeTruthy();
    expect(screen.queryByText('Deliver first slice')).toBeNull();
    const filteredRow = screen.getByText('Define scope').closest<HTMLElement>('[role=treeitem]')!;
    expect(filteredRow.getAttribute('aria-selected')).toBe('true');
    await fireEvent.keyDown(filteredRow, { key: 'ArrowRight' });
    expect(screen.getAllByRole('treeitem')).toHaveLength(1);
    expect(screen.getAllByRole('treeitem', { selected: true })).toHaveLength(1);

    await fireEvent.keyDown(filteredRow, { key: 'o' });
    const title = screen.getByLabelText('Title');
    await fireEvent.input(title, { target: { value: 'Hidden by active filter' } });
    await fireEvent.keyDown(title, { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New work item' })).toBeNull());
    expect(screen.queryByText('Hidden by active filter')).toBeNull();
    expect(filteredRow.getAttribute('aria-selected')).toBe('true');

    await fireEvent.click(screen.getByRole('button', { name: 'Remove label release' }));
    await waitFor(() => expect(screen.getAllByRole('treeitem')).toHaveLength(3));
    expect(screen.queryByLabelText('Labels: release')).toBeNull();
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Filter by label' }).value).toBe('');
  });

  it('live-searches titles, reveals collapsed matches, and applies labels to selected matches atomically', async () => {
    const fetchMock = commandServer();
    vi.stubGlobal('fetch', fetchMock);
    render(Page, {
      params: {},
      form: null,
      data: {
        ok: true,
        project: structuredClone(plainSeed),
        revision: 'revision-1',
        path: '/tmp/project.json',
        projects: ['project.json'],
        selectedProject: 'project.json'
      }
    });

    const tree = screen.getByRole('tree');
    await fireEvent.keyDown(tree, { key: '/' });
    const search = screen.getByRole('searchbox', { name: 'Search work items' });
    expect(document.activeElement).toBe(search);
    await fireEvent.input(search, { target: { value: 'requirements' } });
    expect(screen.getByText('No matching work items')).toBeTruthy();

    const includeCollapsed = screen.getByRole('checkbox', { name: 'Include collapsed rows' });
    expect((includeCollapsed as HTMLInputElement).checked).toBe(false);
    await fireEvent.click(includeCollapsed);
    await screen.findByText('Gather requirements');
    expect(screen.getAllByRole('treeitem')).toHaveLength(2);
    const matchingCheckbox = screen.getByRole<HTMLInputElement>('checkbox', {
      name: /Select 1\.1 Gather requirements/
    });
    const contextRow = screen.getByText('Define scope').closest<HTMLElement>('[role=treeitem]');
    if (!contextRow) throw new Error('Expected search context row.');
    await fireEvent.keyDown(contextRow, { key: 'ArrowDown' });
    const matchingRow = screen.getByText('Gather requirements').closest<HTMLElement>('[role=treeitem]');
    if (!matchingRow) throw new Error('Expected matching row.');
    await fireEvent.keyDown(matchingRow, { key: ' ' });
    expect(matchingCheckbox.checked).toBe(true);
    await fireEvent.keyDown(matchingRow, { key: ' ' });
    expect(matchingCheckbox.checked).toBe(false);

    await fireEvent.input(search, { target: { value: 'i' } });
    const selectAll = screen.getByRole('checkbox', { name: /Select all \d+ matches/ });
    await fireEvent.click(selectAll);
    expect(screen.getByText(/selected/).textContent).toMatch(/\d+ selected/);
    await fireEvent.input(screen.getByLabelText('Label'), { target: { value: 'bulk' } });
    await fireEvent.click(screen.getByRole('button', { name: /Add for \d+/ }));

    await waitFor(() => {
      const requestOptions = fetchMock.mock.calls.at(-1)?.[1];
      if (!requestOptions || typeof requestOptions.body !== 'string') throw new Error('Expected command request.');
      const request = JSON.parse(requestOptions.body) as { command: WbsCommand };
      expect(request.command).toMatchObject({ type: 'bulk-update-labels', action: 'add', label: 'bulk' });
      if (request.command.type !== 'bulk-update-labels') throw new Error('Expected bulk label command.');
      expect(request.command.targetIds.length).toBeGreaterThan(1);
    });

    await fireEvent.change(screen.getByRole('combobox', { name: 'Bulk label action' }), {
      target: { value: 'clear' }
    });
    await fireEvent.click(screen.getByRole('button', { name: /Clear for \d+/ }));
    await waitFor(() => {
      const requestOptions = fetchMock.mock.calls.at(-1)?.[1];
      if (!requestOptions || typeof requestOptions.body !== 'string') throw new Error('Expected command request.');
      const request = JSON.parse(requestOptions.body) as { command: WbsCommand };
      expect(request.command).toMatchObject({ type: 'bulk-update-labels', action: 'clear' });
    });

    const bulkAction = screen.getByRole('combobox', { name: 'Bulk label action' });
    bulkAction.focus();
    await fireEvent.keyDown(bulkAction, { key: 'Escape' });
    expect(screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search work items' }).value).toBe('');
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('treeitem'));
  });

  it('shows stable predecessor WBS numbers and selects a nested collapsed predecessor after clearing filters', async () => {
    const project = structuredClone(plainSeed);
    const sourceGroup = project.items[0];
    const source = sourceGroup.children[1];
    const predecessorGroup = project.items[1];
    const predecessor = {
      id: '11111111-1111-4111-8111-111111111116',
      title: 'Nested predecessor',
      durationDays: 1,
      labels: ['predecessor'],
      dependencies: [],
      children: []
    };
    predecessorGroup.children = [predecessor];
    source.labels = ['target'];
    source.dependencies = [{ predecessorId: predecessor.id, type: 'finish-to-start', lagDays: 0 }];
    localStorage.setItem(`enzyme-expanded-v1:${project.projectId}`, JSON.stringify([sourceGroup.id]));

    renderPage(project);
    const sourceRow = await screen.findByText(source.title);
    sourceRow.closest<HTMLElement>('[role=treeitem]')?.focus();
    await screen.findByRole('heading', { name: `Plan: ${source.title}` });

    await fireEvent.change(screen.getByRole('combobox', { name: 'Filter by label' }), {
      target: { value: 'target' }
    });
    const predecessorLink = screen.getByRole('button', {
      name: 'Select predecessor 2.1 Nested predecessor in outline'
    });
    expect(predecessorLink.textContent).toContain('2.1');
    expect(within(screen.getByRole('tree')).queryByText(predecessor.title)).toBeNull();

    await fireEvent.click(predecessorLink);

    await waitFor(() => expect(screen.getByText(predecessor.title)).toBeTruthy());
    const predecessorRow = screen.getByText(predecessor.title).closest<HTMLElement>('[role=treeitem]');
    if (!predecessorRow) throw new Error('Expected nested predecessor tree row.');
    await waitFor(() => expect(document.activeElement).toBe(predecessorRow));
    expect(predecessorRow.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Filter by label' }).value).toBe('');
    expect(localStorage.getItem(`enzyme-expanded-v1:${project.projectId}`)).toBe(
      JSON.stringify([sourceGroup.id, predecessorGroup.id].sort())
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('adds group-level dependencies and start constraints', async () => {
    const tree = renderPage();
    await fireEvent.keyDown(tree, { key: 'j' });
    await fireEvent.change(screen.getByLabelText('Predecessor'), { target: { value: plainSeed.items[0].id } });
    await fireEvent.input(screen.getByLabelText('Lag days'), { target: { value: '1' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Add dependency' }));
    const predecessors = await screen.findByRole('list', { name: 'Predecessors' });
    await waitFor(() => expect(predecessors.textContent).toMatch(/Define scope\s*FS \+1d/));

    await fireEvent.input(screen.getByLabelText('Start no earlier than'), { target: { value: '2026-08-12' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Save constraint' }));
    await waitFor(() => expect(screen.getByText('Controlled by').parentElement?.textContent).toContain('2026-08-12'));
  });

  it('creates a person and assigns them to a group or leaf through the planning controls', async () => {
    renderPage();
    const name = screen.getByLabelText('New person');
    await fireEvent.input(name, { target: { value: 'Ada Lovelace' } });
    const form = name.closest('form');
    if (!form) throw new Error('Expected the new-person form.');
    await fireEvent.submit(form);
    await screen.findByRole('list', { name: 'Item assignees' });
    expect(screen.getByRole('button', { name: 'Unassign Ada Lovelace' })).toBeTruthy();

    const leaf = screen.getByText('Deliver first slice').closest<HTMLElement>('[role=treeitem]');
    if (!leaf) throw new Error('Expected the leaf tree row.');
    leaf.focus();
    await fireEvent.click(leaf);
    await fireEvent.change(screen.getByLabelText('Existing person'), {
      target: { value: (await screen.findByRole<HTMLOptionElement>('option', { name: 'Ada Lovelace' })).value }
    });
    const assignForm = screen.getByLabelText('Existing person').closest('form');
    if (!assignForm) throw new Error('Expected the existing-person form.');
    await fireEvent.submit(assignForm);
    await fireEvent.click(screen.getByRole('checkbox', { name: 'People' }));
    await waitFor(() => expect(within(leaf).getByText('Ada Lovelace')).toBeTruthy());
  });

  it('filters the outline to items assigned to checked people', async () => {
    renderPage();
    const leaf = screen.getByText('Deliver first slice').closest<HTMLElement>('[role=treeitem]');
    if (!leaf) throw new Error('Expected the leaf tree row.');
    leaf.focus();
    await fireEvent.click(leaf);
    const name = screen.getByLabelText('New person');
    await fireEvent.input(name, { target: { value: 'Ada Lovelace' } });
    const form = name.closest('form');
    if (!form) throw new Error('Expected the new-person form.');
    await fireEvent.submit(form);
    await fireEvent.click(screen.getByRole('checkbox', { name: 'People' }));
    await waitFor(() => expect(within(leaf).getByText('Ada Lovelace')).toBeTruthy());

    await fireEvent.click(screen.getByRole('checkbox', { name: 'Ada Lovelace' }));
    await waitFor(() => expect(screen.getByText('Deliver first slice')).toBeTruthy());
    expect(screen.queryByText('Define scope')).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Clear people filter' }));
    await waitFor(() => expect(screen.getByText('Define scope')).toBeTruthy());
  });

  it('shows optional outline columns in the chosen order', async () => {
    renderPage();
    expect(screen.queryByLabelText(/Assignees:/)).toBeNull();
    await fireEvent.click(screen.getByRole('checkbox', { name: 'Dates' }));
    expect(screen.getByRole('button', { name: 'Move Dates later' })).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Move Dates earlier' }));
    expect(JSON.parse(localStorage.getItem('enzyme-outline-columns') ?? '{}')).toMatchObject({
      columns: ['percent', 'dates', 'duration']
    });
  });

  it('resizes an outline column from the header separator', async () => {
    renderPage();
    const handle = screen.getByRole('separator', { name: 'Resize Progress column' });
    await fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(JSON.parse(localStorage.getItem('enzyme-outline-columns') ?? '{}')).toMatchObject({
      widths: { percent: 80 }
    });
    await fireEvent.dblClick(handle);
    expect(parseOutlineLayout(localStorage.getItem('enzyme-outline-columns')).widths).toEqual({});
  });

  it('sets and clears a planning deadline through the accessible planning controls', async () => {
    renderPage();
    await fireEvent.input(screen.getByLabelText('Deadline'), { target: { value: '2026-08-03' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Save deadline' }));
    await screen.findByRole('button', { name: 'Clear deadline' });
    expect(screen.getByText('Deadline missed')).toBeTruthy();
    expect(screen.getByText('Missed')).toBeTruthy();

    await fireEvent.click(screen.getByRole('button', { name: 'Clear deadline' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Clear deadline' })).toBeNull());
    expect(screen.getByText('Not set')).toBeTruthy();
  });

  it('keeps the authoritative deadline draft when clearing is rejected', async () => {
    const project = structuredClone(plainSeed);
    project.items[0].deadline = '2026-08-03';
    const failedFetch = vi.fn(async () => ({
      ok: false,
      json: async () => ({ ok: false, error: { code: 'persistence-failed', message: 'Could not save.' } })
    }));
    vi.stubGlobal('fetch', failedFetch);
    render(Page, {
      params: {},
      form: null,
      data: {
        ok: true,
        project,
        revision: 'revision-1',
        path: '/tmp/project.json',
        projects: ['project.json'],
        selectedProject: 'project.json'
      }
    });

    const deadline = screen.getByLabelText<HTMLInputElement>('Deadline');
    expect(deadline.value).toBe('2026-08-03');
    await fireEvent.click(screen.getByRole('button', { name: 'Clear deadline' }));

    await waitFor(() => expect(failedFetch).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Could not save.'));
    expect(deadline.value).toBe('2026-08-03');
    expect(screen.getByRole('button', { name: 'Clear deadline' })).toBeTruthy();
  });

  it('sets and clears percent complete through the accessible planning controls', async () => {
    renderPage();
    const leaf = screen.getByText('Deliver first slice').closest<HTMLElement>('[role=treeitem]');
    if (!leaf) throw new Error('Expected the leaf tree row.');
    leaf.focus();
    await fireEvent.click(leaf);
    await fireEvent.input(screen.getByLabelText('Percent complete'), { target: { value: '40' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Save progress' }));
    await screen.findByRole('button', { name: 'Clear progress' });
    expect(screen.getByText('In progress (40%)')).toBeTruthy();

    await fireEvent.click(screen.getByRole('button', { name: 'Clear progress' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Clear progress' })).toBeNull());
    expect(screen.getByText('Not started (0%)')).toBeTruthy();
  });

  it('keeps the authoritative percent-complete draft when clearing is rejected', async () => {
    const project = structuredClone(plainSeed);
    project.items[1].percentComplete = 40;
    const failedFetch = vi.fn(async () => ({
      ok: false,
      json: async () => ({ ok: false, error: { code: 'persistence-failed', message: 'Could not save.' } })
    }));
    vi.stubGlobal('fetch', failedFetch);
    render(Page, {
      params: {},
      form: null,
      data: {
        ok: true,
        project,
        revision: 'revision-1',
        path: '/tmp/project.json',
        projects: ['project.json'],
        selectedProject: 'project.json'
      }
    });

    const leaf = screen.getByText('Deliver first slice').closest<HTMLElement>('[role=treeitem]');
    if (!leaf) throw new Error('Expected the leaf tree row.');
    leaf.focus();
    await fireEvent.click(leaf);
    const percent = screen.getByLabelText<HTMLInputElement>('Percent complete');
    expect(percent.value).toBe('40');
    await fireEvent.click(screen.getByRole('button', { name: 'Clear progress' }));

    await waitFor(() => expect(failedFetch).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Could not save.'));
    expect(percent.value).toBe('40');
    expect(screen.getByRole('button', { name: 'Clear progress' })).toBeTruthy();
  });

  it('sets and clears notes through the accessible planning controls', async () => {
    renderPage();
    expect(screen.getByRole('button', { name: 'Save notes' }).hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
    await fireEvent.input(screen.getByLabelText('Description'), { target: { value: '  Clarify acceptance.  ' } });
    expect(screen.getByRole('button', { name: 'Save notes' }).hasAttribute('disabled')).toBe(false);
    await fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.getByLabelText<HTMLTextAreaElement>('Description').value).toBe('');
    expect(screen.getByRole('button', { name: 'Save notes' }).hasAttribute('disabled')).toBe(true);

    await fireEvent.input(screen.getByLabelText('Description'), { target: { value: '  Clarify acceptance.  ' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Save notes' }));
    await screen.findByRole('button', { name: 'Clear notes' });
    expect(screen.getByText('Has notes')).toBeTruthy();
    expect(screen.getByLabelText<HTMLTextAreaElement>('Description').value).toBe('Clarify acceptance.');
    expect(screen.getByRole('button', { name: 'Save notes' }).hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();

    await fireEvent.click(screen.getByRole('button', { name: 'Clear notes' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Clear notes' })).toBeNull());
    expect(screen.queryByText('Has notes')).toBeNull();
    expect(screen.getByLabelText<HTMLTextAreaElement>('Description').value).toBe('');
  });

  it('keeps the authoritative notes draft when clearing is rejected', async () => {
    const project = structuredClone(plainSeed);
    project.items[0].notes = 'Keep this.';
    const failedFetch = vi.fn(async () => ({
      ok: false,
      json: async () => ({ ok: false, error: { code: 'persistence-failed', message: 'Could not save.' } })
    }));
    vi.stubGlobal('fetch', failedFetch);
    render(Page, {
      params: {},
      form: null,
      data: {
        ok: true,
        project,
        revision: 'revision-1',
        path: '/tmp/project.json',
        projects: ['project.json'],
        selectedProject: 'project.json'
      }
    });

    const notes = screen.getByLabelText<HTMLTextAreaElement>('Description');
    expect(notes.value).toBe('Keep this.');
    await fireEvent.click(screen.getByRole('button', { name: 'Clear notes' }));

    await waitFor(() => expect(failedFetch).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Could not save.'));
    expect(notes.value).toBe('Keep this.');
    expect(screen.getByRole('button', { name: 'Clear notes' })).toBeTruthy();
  });

  it('edits constraints and predecessors without leaving the item editor', async () => {
    renderPage();
    const first = screen.getByText('Define scope').closest('[role=treeitem]')!;
    await fireEvent.keyDown(first, { key: 'e' });
    const dialog = screen.getByRole('dialog', { name: 'Edit work item' });
    expect(within(dialog).getByLabelText('Title')).toBeTruthy();

    await fireEvent.input(within(dialog).getByLabelText('Start no earlier than'), {
      target: { value: '2026-08-12' }
    });
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Save constraint' }));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Edit work item' })).toBeTruthy());

    await fireEvent.change(within(dialog).getByLabelText('Predecessor'), {
      target: { value: plainSeed.items[1].id }
    });
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Add dependency' }));
    await waitFor(() =>
      expect(within(dialog).getByRole('list', { name: 'Predecessors' }).textContent).toMatch(/Deliver first slice\s*FS/)
    );
  });

  it('searches and adds a default dependency with d', async () => {
    const tree = renderPage();
    await fireEvent.keyDown(tree, { key: 'j' });
    await fireEvent.keyDown(tree, { key: 'd' });

    const dialog = screen.getByRole('dialog', { name: 'Add dependency' });
    const search = within(dialog).getByRole('searchbox', { name: 'Search work items' });
    await fireEvent.input(search, { target: { value: 'define scope' } });
    await fireEvent.keyDown(search, { key: 'Enter' });

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add dependency' })).toBeNull());
    const predecessors = screen.getByRole('list', { name: 'Predecessors' });
    expect(predecessors.textContent).toMatch(/Define scope\s*FS/);

    await fireEvent.keyDown(screen.getByRole('tree'), { key: 'd' });
    const reopened = screen.getByRole('dialog', { name: 'Add dependency' });
    await fireEvent.input(within(reopened).getByRole('searchbox', { name: 'Search work items' }), {
      target: { value: 'define scope' }
    });
    expect(within(reopened).getByText('No matching work items.')).toBeTruthy();
  });

  it('moves selection with Vim aliases and closes discoverable help with Escape', async () => {
    const tree = renderPage();
    await fireEvent.keyDown(tree, { key: 'j' });
    expect(screen.getByText('Deliver first slice').closest('[role=treeitem]')?.getAttribute('aria-selected')).toBe(
      'true'
    );

    await fireEvent.keyDown(screen.getByText('Deliver first slice').closest('[role=treeitem]')!, { key: '?' });
    const help = screen.getByRole('dialog', { name: 'Keyboard commands' });
    expect(help.textContent).toContain('Alt+j');
    expect(help.textContent).toContain('Collapse the selected subtree');
    expect(help.textContent).toContain('Ctrl+e');
    expect(help.textContent).toContain('Ctrl+y');
    expect(help.textContent).toContain('Ctrl+d');
    expect(help.textContent).toContain('Ctrl+u');
    expect(help.textContent).toContain('Zoom in (quarter → month → week → day)');
    await fireEvent.keyDown(within(help).getByRole('button', { name: 'Close' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Keyboard commands' })).toBeNull();
  });

  it('zooms the timeline through fixed stops and remembers the level', async () => {
    const tree = renderPage();
    const zoomControl = screen.getByRole('group', { name: 'Timeline zoom' });
    const zoomIn = within(zoomControl).getByRole('button', { name: 'Zoom in timeline' });
    const zoomOut = within(zoomControl).getByRole('button', { name: 'Zoom out timeline' });

    // Day is the finest stop, so zooming in is already exhausted.
    expect(zoomControl.textContent).toContain('Day');
    expect(zoomIn.hasAttribute('disabled')).toBe(true);

    await fireEvent.click(zoomOut);
    expect(zoomControl.textContent).toContain('Week');
    // Zoom keys are handled at the window, so they work with the button focused.
    await fireEvent.keyDown(zoomOut, { key: '-' });
    await fireEvent.keyDown(tree, { key: '-' });
    expect(zoomControl.textContent).toContain('Quarter');
    // Quarter is the coarsest stop: zooming further out is clamped.
    expect(zoomOut.hasAttribute('disabled')).toBe(true);
    expect(localStorage.getItem('enzyme-gantt-zoom')).toBe('quarter');

    await fireEvent.keyDown(tree, { key: '+' });
    expect(zoomControl.textContent).toContain('Month');
    expect(localStorage.getItem('enzyme-gantt-zoom')).toBe('month');
  });

  it('collapses and restores the details sidebar', async () => {
    localStorage.removeItem('enzyme-details-collapsed');
    const tree = renderPage();
    const sidebar = screen.getByRole('complementary', { name: 'Item details' });
    const toggle = screen.getByRole('button', { name: 'Hide details sidebar' });
    expect(sidebar.hasAttribute('hidden')).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.getAttribute('aria-controls')).toBe(sidebar.id);

    await fireEvent.click(toggle);
    expect(sidebar.hasAttribute('hidden')).toBe(true);
    expect(screen.getByRole('button', { name: 'Show details sidebar' }).getAttribute('aria-expanded')).toBe('false');
    expect(localStorage.getItem('enzyme-details-collapsed')).toBe('true');

    // Handled at the window, so the shortcut works with the tree focused.
    await fireEvent.keyDown(tree, { key: '\\' });
    expect(sidebar.hasAttribute('hidden')).toBe(false);
    expect(localStorage.getItem('enzyme-details-collapsed')).toBe('false');
  });

  it('overlays manually refreshed Jira status in the optional outline column', async () => {
    const linkedProject = structuredClone(plainSeed);
    const linkedItem = linkedProject.items[0];
    linkedItem.jira = { issueKey: 'PROJ-123' };
    vi.stubGlobal('fetch', commandServer(linkedProject));
    render(Page, {
      params: {},
      form: null,
      data: {
        ok: true,
        project: linkedProject,
        revision: 'revision-1',
        path: '/tmp/project.json',
        projects: ['project.json'],
        selectedProject: 'project.json'
      }
    });

    const row = screen.getByText('Define scope').closest<HTMLElement>('[role=treeitem]');
    expect(row).toBeTruthy();
    if (!row) return;
    expect(within(row).queryByText('Not refreshed')).toBeNull();
    await fireEvent.click(screen.getByRole('checkbox', { name: 'Jira' }));
    expect(within(row).getByText('Not refreshed')).toBeTruthy();
    expect(localStorage.getItem('enzyme-outline-columns')).toContain('jira');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          ok: true,
          projectId: linkedProject.projectId,
          revision: 'revision-1',
          results: {
            [linkedItem.id]: {
              ok: true,
              issueKey: 'PROJ-123',
              issue: {
                key: 'PROJ-123',
                url: 'https://jira.example.com/browse/PROJ-123',
                summary: 'Jira summary',
                issueType: 'Story',
                status: 'In Progress',
                details: {
                  kind: 'story',
                  subtasks: {
                    total: 2,
                    complete: 1,
                    items: [
                      {
                        key: 'PROJ-124',
                        url: 'https://jira.example.com/browse/PROJ-124',
                        summary: 'Complete subtask',
                        status: 'Done',
                        complete: true
                      },
                      {
                        key: 'PROJ-125',
                        url: 'https://jira.example.com/browse/PROJ-125',
                        summary: 'Open subtask',
                        status: 'Open',
                        complete: false
                      }
                    ]
                  }
                }
              }
            }
          }
        })
      }))
    );
    const jiraPanel = screen.getByRole('region', { name: 'Jira' });
    await fireEvent.click(within(jiraPanel).getByRole('button', { name: 'Refresh Jira' }));
    await waitFor(() => expect(within(row).getByText('In Progress')).toBeTruthy());
    expect(jiraPanel.textContent).toContain('Jira summary');
    expect(jiraPanel.textContent).toContain('1 / 2 complete');
    const subtasks = within(jiraPanel).getByText('Subtasks: 1 of 2 complete');
    await fireEvent.click(subtasks);
    expect(jiraPanel.textContent).toContain('Complete subtask');
    expect(jiraPanel.textContent).toContain('Open subtask');
  });

  it('does not leave Jira refresh disabled when a loading linked item is deleted', async () => {
    localStorage.setItem('enzyme-show-jira-status', 'true');
    const linkedProject = structuredClone(plainSeed);
    linkedProject.items[0].jira = { issueKey: 'PROJ-1' };
    linkedProject.items[1].jira = { issueKey: 'PROJ-2' };
    const commands = commandServer(linkedProject);
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, options: RequestInit) => {
        if (url.startsWith('/api/jira/refresh')) return new Promise(() => undefined);
        return commands(url, options);
      })
    );
    render(Page, {
      params: {},
      form: null,
      data: {
        ok: true,
        project: linkedProject,
        revision: 'revision-1',
        path: '/tmp/project.json',
        projects: ['project.json'],
        selectedProject: 'project.json'
      }
    });

    const jiraPanel = screen.getByRole('region', { name: 'Jira' });
    await fireEvent.click(within(jiraPanel).getByRole('button', { name: 'Refresh Jira' }));
    await waitFor(() => expect(jiraPanel.textContent).toContain('Loading Jira'));
    await fireEvent.click(screen.getByRole('button', { name: 'Delete selected subtree' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Delete subtree' }));
    await waitFor(() => expect(screen.queryByText('Define scope')).toBeNull());
    const refreshButtons = screen.getAllByRole('button', { name: 'Refresh Jira' });
    expect(refreshButtons[0]?.hasAttribute('disabled')).toBe(false);
    localStorage.removeItem('enzyme-show-jira-status');
  });

  it('opens validated new and clone project workflows', async () => {
    const tree = renderPage();
    const projectFetch = vi.fn(async () => ({
      ok: false,
      json: async () => ({ ok: false, error: { message: 'A project with this filename already exists.' } })
    }));
    vi.stubGlobal('fetch', projectFetch);

    await fireEvent.click(screen.getByRole('button', { name: 'New' }));
    const createDialog = screen.getByRole('dialog', { name: 'New project' });
    await fireEvent.input(within(createDialog).getByLabelText('Project title'), { target: { value: 'Release Plan' } });
    expect(within(createDialog).getByLabelText<HTMLInputElement>('Filename').value).toBe('release-plan.json');
    await fireEvent.click(within(createDialog).getByRole('button', { name: 'Create project' }));
    await waitFor(() =>
      expect(projectFetch).toHaveBeenCalledWith(
        '/api/projects',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ operation: 'create', filename: 'release-plan.json', title: 'Release Plan' })
        })
      )
    );
    expect((await within(createDialog).findByRole('alert')).textContent).toContain('already exists');
    await fireEvent.click(within(createDialog).getByRole('button', { name: 'Cancel' }));

    await fireEvent.keyDown(tree, { key: 'p' });
    await fireEvent.keyDown(tree, { key: 'd' });
    const cloneDialog = screen.getByRole('dialog', { name: 'Clone project' });
    expect(within(cloneDialog).getByLabelText<HTMLInputElement>('Project title').value).toBe('Example project copy');
    await fireEvent.click(within(cloneDialog).getByRole('button', { name: 'Clone project' }));
    await waitFor(() =>
      expect(projectFetch).toHaveBeenLastCalledWith(
        '/api/projects',
        expect.objectContaining({
          body: JSON.stringify({
            operation: 'clone',
            filename: 'example-project-copy.json',
            title: 'Example project copy',
            sourceProject: 'project.json'
          })
        })
      )
    );
  });

  it('shows project key continuations and runs a selected command', async () => {
    const tree = renderPage();
    await fireEvent.keyDown(tree, { key: 'p' });
    const menu = screen.getByRole('region', { name: 'Project keyboard commands' });
    expect(menu.textContent).toContain('New project');
    expect(menu.textContent).toContain('Duplicate current project');
    expect(menu.textContent).toContain('Calendar');
    expect(menu.textContent).toContain('Select project');

    await fireEvent.keyDown(tree, { key: 'c' });
    expect(screen.queryByRole('region', { name: 'Project keyboard commands' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Project calendar' })).toBeTruthy();
  });

  it('cancels a key sequence with Escape and can focus the project selector', async () => {
    const tree = renderPage();
    await fireEvent.keyDown(tree, { key: 'p' });
    await fireEvent.keyDown(tree, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Project keyboard commands' })).toBeNull();

    await fireEvent.keyDown(tree, { key: 'p' });
    await fireEvent.keyDown(tree, { key: 's' });
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Project file' }));
  });

  it('keeps the most recently focused row selected after rapid focus changes', async () => {
    renderPage();
    const first = screen.getByText('Define scope').closest<HTMLElement>('[role=treeitem]')!;
    const second = screen.getByText('Deliver first slice').closest<HTMLElement>('[role=treeitem]')!;

    first.focus();
    second.focus();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(second.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(second);
  });

  it('supports Arrow and h/l hierarchy traversal', async () => {
    renderPage();
    const parent = screen.getByText('Define scope').closest('[role=treeitem]')!;
    await fireEvent.keyDown(parent, { key: 'l' });
    await fireEvent.keyDown(parent, { key: 'ArrowDown' });
    const child = screen.getByText('Gather requirements').closest('[role=treeitem]')!;
    expect(child.getAttribute('aria-selected')).toBe('true');
    await fireEvent.keyDown(child, { key: 'h' });
    expect(parent.getAttribute('aria-selected')).toBe('true');
  });

  it('expands and collapses the selected subtree with Shift+l and Shift+h', async () => {
    renderPage();
    const parent = screen.getByText('Define scope').closest('[role=treeitem]')!;
    await fireEvent.keyDown(parent, { key: 'L', shiftKey: true, code: 'KeyL' });
    expect(screen.getByText('Gather requirements')).toBeTruthy();
    await fireEvent.keyDown(parent, { key: 'H', shiftKey: true, code: 'KeyH' });
    expect(screen.queryByText('Gather requirements')).toBeNull();
  });

  it('supports Vim-style row and half-page viewport scrolling', async () => {
    const tree = renderPage();
    const board = tree.closest<HTMLElement>('section');
    if (!board) throw new Error('Expected the shared board.');
    const scrollBy = vi.fn();
    Object.defineProperties(board, {
      clientHeight: { value: 72 },
      scrollBy: { value: scrollBy }
    });
    const initial = screen.getByRole('treeitem', { selected: true });
    const halfPageTarget = screen.getAllByRole('treeitem')[1];
    if (!halfPageTarget) throw new Error('Expected a half-page target row.');

    await fireEvent.keyDown(initial, { key: 'e', ctrlKey: true });
    await fireEvent.keyDown(initial, { key: 'y', ctrlKey: true });

    expect(scrollBy).toHaveBeenNthCalledWith(1, { top: 36 });
    expect(scrollBy).toHaveBeenNthCalledWith(2, { top: -36 });
    expect(screen.getByRole('treeitem', { selected: true })).toBe(initial);

    await fireEvent.keyDown(initial, { key: 'd', ctrlKey: true });
    expect(scrollBy).toHaveBeenNthCalledWith(3, { top: 36 });
    expect(halfPageTarget.getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByRole('dialog', { name: 'Add dependency' })).toBeNull();

    await fireEvent.keyDown(screen.getByRole('treeitem', { selected: true }), { key: 'u', ctrlKey: true });
    expect(scrollBy).toHaveBeenNthCalledWith(4, { top: -36 });
    expect(screen.getByRole('treeitem', { selected: true })).toBe(initial);
    expect(screen.queryByRole('dialog', { name: 'Edit work item' })).toBeNull();
  });

  it('cancels edits with Escape and does not run tree shortcuts inside inputs', async () => {
    renderPage();
    const first = screen.getByText('Define scope').closest('[role=treeitem]')!;
    await fireEvent.keyDown(first, { key: 'e' });
    const title = screen.getByLabelText('Title');
    await fireEvent.input(title, { target: { value: 'Should be canceled' } });
    await fireEvent.keyDown(title, { key: 'o' });
    expect(screen.getAllByRole('dialog', { name: 'Edit work item' })).toHaveLength(1);
    await fireEvent.keyDown(title, { key: 'Escape' });
    expect(screen.queryByText('Should be canceled')).toBeNull();
    expect(screen.getByText('Define scope')).toBeTruthy();
  });

  it('opens notes and assignee dialogs from n and a', async () => {
    renderPage();
    const first = screen.getByText('Define scope').closest('[role=treeitem]')!;
    await fireEvent.keyDown(first, { key: 'n' });
    expect(screen.getByRole('dialog', { name: 'Edit notes' })).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    await fireEvent.keyDown(screen.getByText('Define scope').closest('[role=treeitem]')!, { key: 'a' });
    expect(screen.getByRole('dialog', { name: 'Assign people' })).toBeTruthy();
  });

  it('ignores repeated create shortcuts', async () => {
    renderPage();
    const first = screen.getByText('Define scope').closest('[role=treeitem]')!;
    await fireEvent.keyDown(first, { key: 'o', repeat: true });
    expect(screen.queryByRole('dialog', { name: 'Edit work item' })).toBeNull();
  });

  it('uses Alt+j for sibling reordering rather than navigation', async () => {
    renderPage();
    const first = screen.getByText('Define scope').closest('[role=treeitem]')!;
    await fireEvent.keyDown(first, { key: 'j', altKey: true, code: 'KeyJ' });
    await waitFor(() => {
      const rows = screen.getAllByRole('treeitem');
      expect(rows[0].textContent).toContain('Deliver first slice');
      expect(rows[1].textContent).toContain('Define scope');
    });
  });

  it('indents under the previous sibling with Alt+l and outdents with Alt+h', async () => {
    renderPage();
    const second = screen.getByText('Deliver first slice').closest('[role=treeitem]')!;
    await fireEvent.focus(second);
    await fireEvent.keyDown(second, { key: 'l', altKey: true, code: 'KeyL' });
    const indented = screen.getByText('Deliver first slice').closest('[role=treeitem]')!;
    await waitFor(() => {
      expect(indented.getAttribute('aria-level')).toBe('2');
      expect(indented.getAttribute('aria-selected')).toBe('true');
    });

    await fireEvent.keyDown(indented, { key: 'h', altKey: true, code: 'KeyH' });
    const outdented = screen.getByText('Deliver first slice').closest('[role=treeitem]')!;
    await waitFor(() => {
      expect(outdented.getAttribute('aria-level')).toBe('1');
      expect(outdented.getAttribute('aria-selected')).toBe('true');
    });
  });

  it('reparents the selected subtree through the searchable move picker', async () => {
    renderPage();
    const leaf = screen.getByText('Deliver first slice').closest<HTMLElement>('[role=treeitem]');
    if (!leaf) throw new Error('Expected the leaf tree row.');
    leaf.focus();
    await fireEvent.click(leaf);
    await fireEvent.keyDown(leaf, { key: 'm' });
    const dialog = screen.getByRole('dialog', { name: 'Move subtree' });
    const search = within(dialog).getByRole<HTMLInputElement>('searchbox', { name: 'Search work items' });
    await fireEvent.input(search, { target: { value: 'Define scope' } });
    await fireEvent.keyDown(search, { key: 'Enter' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Move subtree' })).toBeNull());
    const moved = screen.getByText('Deliver first slice').closest('[role=treeitem]')!;
    expect(moved.getAttribute('aria-level')).toBe('2');
    expect(moved.getAttribute('aria-selected')).toBe('true');
  });

  it('keeps the subtree in place when a move command is rejected', async () => {
    const failedFetch = vi.fn(async () => ({
      ok: false,
      json: async () => ({ ok: false, error: { code: 'persistence-failed', message: 'Could not save.' } })
    }));
    vi.stubGlobal('fetch', failedFetch);
    render(Page, {
      params: {},
      form: null,
      data: {
        ok: true,
        project: structuredClone(plainSeed),
        revision: 'revision-1',
        path: '/tmp/project.json',
        projects: ['project.json'],
        selectedProject: 'project.json'
      }
    });
    const leaf = screen.getByText('Deliver first slice').closest<HTMLElement>('[role=treeitem]');
    if (!leaf) throw new Error('Expected the leaf tree row.');
    leaf.focus();
    await fireEvent.click(leaf);
    await fireEvent.keyDown(leaf, { key: 'm' });
    const dialog = screen.getByRole('dialog', { name: 'Move subtree' });
    const search = within(dialog).getByRole<HTMLInputElement>('searchbox', { name: 'Search work items' });
    await fireEvent.input(search, { target: { value: 'Define scope' } });
    await fireEvent.keyDown(search, { key: 'Enter' });
    await waitFor(() => expect(failedFetch).toHaveBeenCalledOnce());
    expect(screen.getByRole('dialog', { name: 'Move subtree' })).toBeTruthy();
    expect(leaf.getAttribute('aria-level')).toBe('1');
  });

  it('adds a sibling with o', async () => {
    renderPage();
    const first = screen.getByText('Define scope').closest('[role=treeitem]')!;
    await fireEvent.keyDown(first, { key: 'o' });
    const title = screen.getByLabelText('Title');
    await fireEvent.input(title, { target: { value: 'New sibling' } });
    await fireEvent.keyDown(title, { key: 'Enter', ctrlKey: true });
    const sibling = await screen.findByText('New sibling');
    await waitFor(() => expect(sibling.closest('[role=treeitem]')?.getAttribute('aria-selected')).toBe('true'));
    expect(sibling.closest('[role=treeitem]')?.getAttribute('aria-level')).toBe('1');
  });

  it('adds a child with Shift+o and expands its parent', async () => {
    renderPage();
    const first = screen.getByText('Define scope').closest('[role=treeitem]')!;
    await fireEvent.keyDown(first, { key: 'O', shiftKey: true });
    const title = screen.getByLabelText('Title');
    await fireEvent.input(title, { target: { value: 'New child' } });
    await fireEvent.keyDown(title, { key: 'Enter', ctrlKey: true });
    const child = await screen.findByText('New child');
    await waitFor(() => expect(child.closest('[role=treeitem]')?.getAttribute('aria-selected')).toBe('true'));
    expect(child.closest('[role=treeitem]')?.getAttribute('aria-level')).toBe('2');
  });

  it('requires confirmation before deleting a leaf and defaults to preserving it', async () => {
    renderPage();
    const leaf = screen.getByText('Deliver first slice').closest<HTMLElement>('[role=treeitem]')!;
    leaf.focus();
    await fireEvent.keyDown(leaf, { key: 'x' });

    const dialog = screen.getByRole('dialog', { name: 'Delete this subtree?' });
    expect(dialog.textContent).toContain('“Deliver first slice” will be removed');
    expect(screen.getByText('Deliver first slice')).toBeTruthy();
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Delete this subtree?' })).toBeNull();
    expect(screen.getByText('Deliver first slice')).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();

    await fireEvent.keyDown(leaf, { key: 'x' });
    await fireEvent.click(screen.getByRole('button', { name: 'Delete subtree' }));
    await waitFor(() => expect(screen.queryByText('Deliver first slice')).toBeNull());
  });

  it('selects a surviving sibling after deleting an expanded subtree', async () => {
    renderPage();
    const first = screen.getByText('Define scope').closest('[role=treeitem]')!;
    await fireEvent.keyDown(first, { key: 'l' });
    await fireEvent.keyDown(first, { key: 'x' });
    await fireEvent.click(screen.getByRole('button', { name: 'Delete subtree' }));
    await waitFor(() =>
      expect(screen.getByText('Deliver first slice').closest('[role=treeitem]')?.getAttribute('aria-selected')).toBe(
        'true'
      )
    );
  });

  it('sends typed commands and waits for the authoritative response before updating', async () => {
    let resolveResponse!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      resolveResponse = resolve;
    });
    const fetchMock = vi.fn((url: string, options: RequestInit) => {
      void url;
      void options;
      return pending;
    });
    vi.stubGlobal('fetch', fetchMock);
    render(Page, {
      params: {},
      form: null,
      data: {
        ok: true,
        project: structuredClone(seed),
        revision: 'revision-1',
        path: '/tmp/project.json',
        projects: ['project.json'],
        selectedProject: 'project.json'
      }
    });

    await fireEvent.keyDown(screen.getByText('Define scope').closest('[role=treeitem]')!, {
      key: 'j',
      altKey: true,
      code: 'KeyJ'
    });
    expect(screen.getAllByRole('treeitem')[0].textContent).toContain('Define scope');
    const requestOptions = fetchMock.mock.calls[0]?.[1];
    if (!requestOptions || typeof requestOptions.body !== 'string') throw new Error('Expected a command request body.');
    const request: unknown = JSON.parse(requestOptions.body);
    expect(request).toEqual({
      expectedRevision: 'revision-1',
      command: { type: 'move-down', targetId: seed.items[0].id }
    });
    const parsed = parseCommandRequest(request);
    if (!parsed.ok) throw new Error(parsed.error);

    const changed = applyCommand(structuredClone(seed), parsed.value.command);
    if (!changed.ok) throw new Error(changed.error);
    resolveResponse({
      ok: true,
      json: async () => ({ ok: true, project: changed.value, revision: 'revision-2', affectedItemId: seed.items[0].id })
    });
    await waitFor(() => expect(screen.getAllByRole('treeitem')[0].textContent).toContain('Deliver first slice'));
  });

  it('retains the last server snapshot when a command fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('disk unavailable')));
    render(Page, {
      params: {},
      form: null,
      data: {
        ok: true,
        project: structuredClone(seed),
        revision: 'revision-1',
        path: '/tmp/project.json',
        projects: ['project.json'],
        selectedProject: 'project.json'
      }
    });

    await fireEvent.keyDown(screen.getByText('Define scope').closest('[role=treeitem]')!, {
      key: 'j',
      altKey: true,
      code: 'KeyJ'
    });
    await screen.findByText(/Command failed: disk unavailable/);
    expect(screen.getAllByRole('treeitem')[0].textContent).toContain('Define scope');
  });
});
