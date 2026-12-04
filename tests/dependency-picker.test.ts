import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DependencyPicker from '../src/lib/components/DependencyPicker.svelte';
import type { VisibleItem } from '../src/lib/wbs';

const candidates: VisibleItem[] = [
  {
    number: '1.1',
    depth: 1,
    parentId: 'parent',
    item: { id: 'first', title: 'First matching predecessor', durationDays: 1, dependencies: [], children: [] }
  },
  {
    number: '1.2',
    depth: 1,
    parentId: 'parent',
    item: { id: 'second', title: 'Second matching predecessor', durationDays: 1, dependencies: [], children: [] }
  }
];

afterEach(() => cleanup());

describe('DependencyPicker searchable candidates', () => {
  it('uses Ctrl+n/Ctrl+p to clamp the active filtered result without adding a dependency', async () => {
    const onAdd = vi.fn(async () => false);
    render(DependencyPicker, {
      targetTitle: 'Successor',
      candidates,
      disabled: false,
      onAdd,
      onClose: vi.fn()
    });

    const search = screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search work items' });
    expect(search.autocomplete).toBe('off');
    expect(search.getAttribute('spellcheck')).toBe('false');
    search.focus();
    const listbox = screen.getByRole('listbox', { name: 'Dependency candidates' });
    const options = within(listbox).getAllByRole('option');
    expect(search.getAttribute('aria-activedescendant')).toBe(options[0]?.id);
    expect(options[0]?.getAttribute('aria-selected')).toBe('true');

    await fireEvent.input(search, { target: { value: 'matching' } });
    await fireEvent.keyDown(search, { key: 'n', ctrlKey: true });
    expect(search.getAttribute('aria-activedescendant')).toBe(options[1]?.id);
    expect(options[1]?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(search);

    await fireEvent.keyDown(search, { key: 'n', ctrlKey: true });
    expect(search.getAttribute('aria-activedescendant')).toBe(options[1]?.id);
    await fireEvent.keyDown(search, { key: 'p', ctrlKey: true });
    expect(search.getAttribute('aria-activedescendant')).toBe(options[0]?.id);
    await fireEvent.keyDown(search, { key: 'p', ctrlKey: true });
    expect(search.getAttribute('aria-activedescendant')).toBe(options[0]?.id);
    expect(onAdd).not.toHaveBeenCalled();

    await fireEvent.input(search, { target: { value: 'second' } });
    const filteredOption = within(listbox).getByRole('option', { name: /Second matching predecessor/ });
    expect(search.getAttribute('aria-activedescendant')).toBe(filteredOption.id);
    await fireEvent.keyDown(search, { key: 'n', ctrlKey: true });
    await fireEvent.keyDown(search, { key: 'p', ctrlKey: true });
    expect(search.getAttribute('aria-activedescendant')).toBe(filteredOption.id);
    expect(onAdd).not.toHaveBeenCalled();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });

  it('scrolls the active option into view while preserving Enter and Escape behavior', async () => {
    const onAdd = vi.fn(async () => false);
    const onClose = vi.fn();
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
    render(DependencyPicker, { targetTitle: 'Successor', candidates, disabled: false, onAdd, onClose });

    const search = screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search work items' });
    await fireEvent.keyDown(search, { key: 'ArrowDown' });
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    await fireEvent.keyDown(search, { key: 'Enter' });
    expect(onAdd).toHaveBeenCalledWith('second', 'finish-to-start', 0);
    await fireEvent.keyDown(search, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
});
