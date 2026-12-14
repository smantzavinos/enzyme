import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PlanView from '../src/lib/components/PlanView.svelte';
import type { WbsProject } from '../src/lib/wbs';

const project: WbsProject = {
  $schema: 'urn:enzyme:schema:wbs:2',
  schemaVersion: 2,
  projectId: '11111111-1111-4111-8111-111111111111',
  title: 'Shared project plan',
  schedule: { startDate: '2026-08-03', workingWeekdays: [2, 4], nonWorkingDates: ['2026-08-06'] },
  people: [{ id: '22222222-2222-4222-8222-222222222222', name: 'Ada' }],
  items: [
    {
      id: '33333333-3333-4333-8333-333333333333',
      title: 'Design',
      durationDays: 99,
      dependencies: [],
      notes: 'Design notes\nSecond line',
      labels: ['planning'],
      children: [
        {
          id: '44444444-4444-4444-8444-444444444444',
          title: 'Research',
          durationDays: 1,
          assigneeIds: ['22222222-2222-4222-8222-222222222222'],
          labels: ['review'],
          dependencies: [],
          children: []
        }
      ]
    },
    {
      id: '55555555-5555-4555-8555-555555555555',
      title: 'Implementation',
      durationDays: 2,
      dependencies: [{ predecessorId: '44444444-4444-4444-8444-444444444444', type: 'finish-to-start', lagDays: 1 }],
      percentComplete: 50,
      deadline: '2026-08-10',
      jira: { issueKey: 'PLAN-123' },
      constraint: { type: 'start-no-earlier-than', date: '2026-08-11' },
      notes: '</script><img src=x onerror="alert(1)">',
      children: []
    }
  ]
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function renderViewer(input = structuredClone(project)) {
  const fetchMock = vi.fn(() => {
    throw new Error('A read-only viewer must not fetch.');
  });
  vi.stubGlobal('fetch', fetchMock);
  render(PlanView, {
    data: { ok: true, project: input, revision: 'snapshot-1', projects: [], selectedProject: 'plan.json' }
  });
  return { input, fetchMock, tree: screen.getByRole('tree') };
}

function row(title: string) {
  const item = screen.getByText(title).closest<HTMLElement>('[role=treeitem]');
  if (!item) throw new Error(`Missing row: ${title}`);
  return item;
}

describe('read-only shared plan viewer', () => {
  it('exposes readable planning fields without mutation controls or network callbacks', async () => {
    const { tree, input, fetchMock } = renderViewer();
    const before = JSON.stringify(input);
    expect(screen.getByRole('heading', { name: 'Shared project plan' })).toBeTruthy();
    expect(screen.getByText(/Read-only plan/)).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: 'Project file' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sibling' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Child' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete selected/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Refresh Jira/ })).toBeNull();
    expect(within(screen.getByLabelText('Item details')).queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /Save / })).toBeNull();

    for (const key of ['e', 'Enter', 'o', 'O', 'x', 'd', 'm', 'n', 'a']) {
      await fireEvent.keyDown(tree, { key, shiftKey: key === 'O' });
      expect(screen.queryByRole('dialog')).toBeNull();
    }
    for (const code of ['KeyJ', 'KeyK', 'KeyL', 'KeyH']) {
      await fireEvent.keyDown(tree, { key: code.slice(-1).toLowerCase(), code, altKey: true });
    }
    await fireEvent.keyDown(tree, { key: 'p' });
    await fireEvent.keyDown(tree, { key: 'n' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(JSON.stringify(input)).toBe(before);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('preserves hierarchy navigation, search, filters, and zoom without changing the snapshot', async () => {
    const { tree, input, fetchMock } = renderViewer();
    const before = JSON.stringify(input);
    await fireEvent.keyDown(row('Design'), { key: 'l' });
    await screen.findByText('Research');
    await fireEvent.keyDown(tree, { key: '/' });
    const search = screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search work items' });
    expect(document.activeElement).toBe(search);
    await fireEvent.input(search, { target: { value: 'Research' } });
    await waitFor(() => expect(screen.getAllByRole('treeitem')).toHaveLength(2));
    expect(screen.queryByRole('checkbox', { name: /Select 1\.1/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Add for/ })).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    await fireEvent.change(screen.getByRole('combobox', { name: 'Filter by label' }), { target: { value: 'review' } });
    await waitFor(() => expect(screen.getAllByRole('treeitem')).toHaveLength(2));
    expect(screen.queryByText('Implementation')).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Zoom out timeline' }));
    expect(localStorage.getItem('enzyme-gantt-zoom')).toBe('week');
    await fireEvent.click(screen.getByRole('button', { name: 'Hide details sidebar' }));
    expect(screen.getByLabelText('Item details').hidden).toBe(true);
    await fireEvent.click(screen.getByRole('button', { name: 'Show details sidebar' }));
    expect(screen.getByLabelText('Item details').hidden).toBe(false);
    expect(JSON.stringify(input)).toBe(before);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('navigates to collapsed predecessors after clearing filters and treats notes as text', async () => {
    const { input, fetchMock } = renderViewer();
    const before = JSON.stringify(input);
    await fireEvent.input(screen.getByRole('searchbox'), { target: { value: 'Implementation' } });
    await screen.findByRole('heading', { name: 'Plan: Implementation' });
    const details = screen.getByLabelText('Item details');
    expect(within(details).getByText('PLAN-123')).toBeTruthy();
    expect(within(details).getByText('Start no earlier than 2026-08-11')).toBeTruthy();
    expect(within(details).getByText(input.items[1].notes ?? '')).toBeTruthy();
    expect(details.querySelector('img')).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Select predecessor 1.1 Research in outline' }));
    await waitFor(() => expect(row('Research').getAttribute('aria-selected')).toBe('true'));
    expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('');
    expect(within(details).getByText('Ada')).toBeTruthy();
    expect(JSON.stringify(input)).toBe(before);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the actual calendar and viewer-only keyboard help', async () => {
    const { fetchMock } = renderViewer();
    await fireEvent.click(screen.getByRole('button', { name: 'Calendar' }));
    const calendar = await screen.findByRole('dialog', { name: 'Project calendar' });
    expect(within(calendar).getByText('Tuesday, Thursday')).toBeTruthy();
    expect(within(calendar).getByText('2026-08-06')).toBeTruthy();
    expect(within(calendar).queryByRole('textbox')).toBeNull();
    expect(within(calendar).queryByRole('button', { name: 'Save calendar' })).toBeNull();
    await fireEvent.click(within(calendar).getByRole('button', { name: /^Close$/ }));
    await fireEvent.click(screen.getByRole('button', { name: 'Keyboard commands' }));
    const help = await screen.findByRole('dialog', { name: 'Keyboard commands' });
    expect(within(help).queryByText('Edit')).toBeNull();
    expect(within(help).queryByText('Restructure')).toBeNull();
    expect(within(help).queryByText('Create a new project')).toBeNull();
    expect(within(help).getByText('Expand or go to first child')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('remains usable when browser storage access throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Storage denied');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Storage denied');
    });
    const { fetchMock } = renderViewer();
    await fireEvent.keyDown(row('Design'), { key: 'l' });
    await screen.findByText('Research');
    await fireEvent.click(screen.getByRole('button', { name: 'Zoom out timeline' }));
    expect(screen.getByText('Week')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Hide details sidebar' }));
    expect(screen.getByLabelText('Item details').hidden).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('toggles hiding completed items in the outline and Gantt timeline, persists preference, and reveals completed predecessors', async () => {
    const input = structuredClone(project);
    // Mark 1.1 Research as 100% done so group 1 (Design) is fully completed while 2 (Implementation) is 50%.
    input.items[0].children[0].percentComplete = 100;
    const { fetchMock } = renderViewer(input);

    const ganttSvg = () => screen.getByTestId('gantt').querySelector('svg');
    expect(ganttSvg()?.getAttribute('data-row-count')).toBe('2');
    expect(screen.getByText('Design')).toBeTruthy();
    expect(screen.getByText('Implementation')).toBeTruthy();

    const toggle = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Hide completed' });
    expect(toggle.checked).toBe(false);

    await fireEvent.click(toggle);
    await waitFor(() => expect(screen.queryByText('Design')).toBeNull());
    expect(screen.getByText('Implementation')).toBeTruthy();
    expect(screen.getByText('1 visible')).toBeTruthy();
    expect(screen.getByText('1 completed hidden')).toBeTruthy();
    expect(ganttSvg()?.getAttribute('data-row-count')).toBe('1');
    expect(localStorage.getItem('enzyme-hide-completed')).toBe('true');

    // Clicking a completed predecessor automatically unhides completed items so navigation succeeds.
    await screen.findByRole('heading', { name: 'Plan: Implementation' });
    await fireEvent.click(screen.getByRole('button', { name: 'Select predecessor 1.1 Research in outline' }));
    await waitFor(() => expect(row('Research').getAttribute('aria-selected')).toBe('true'));
    expect(toggle.checked).toBe(false);
    expect(localStorage.getItem('enzyme-hide-completed')).toBe('false');

    // Shows a dedicated empty state with a recovery action when every item is completed and hidden.
    cleanup();
    const allDone = structuredClone(input);
    allDone.items[1].percentComplete = 100;
    localStorage.setItem('enzyme-hide-completed', 'true');
    render(PlanView, {
      data: { ok: true, project: allDone, revision: 'snapshot-1', projects: [], selectedProject: 'plan.json' }
    });
    await screen.findByText('All work items are completed');
    await fireEvent.click(screen.getByRole('button', { name: 'Show completed items' }));
    await screen.findByText('Design');
    expect(screen.getByText('Implementation')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('renders an empty snapshot without a create action', () => {
    const empty = structuredClone(project);
    empty.items = [];
    vi.stubGlobal('fetch', vi.fn());
    render(PlanView, {
      data: { ok: true, project: empty, revision: 'snapshot-1', projects: [], selectedProject: 'plan.json' }
    });
    expect(screen.getByText('This plan has no work items')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create first item' })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});
