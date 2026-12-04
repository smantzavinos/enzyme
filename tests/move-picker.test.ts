import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import MovePicker, { type MoveParentCandidate } from '../src/lib/components/MovePicker.svelte';

const candidates: MoveParentCandidate[] = [
  { parentId: null, number: '', title: 'Project root' },
  { parentId: 'first', number: '1', title: 'First matching parent' },
  { parentId: 'second', number: '2', title: 'Second matching parent' }
];

afterEach(() => cleanup());

describe('MovePicker searchable destinations', () => {
  it('uses Ctrl+n/Ctrl+p to clamp the active filtered result without moving', async () => {
    const onMove = vi.fn(async () => false);
    render(MovePicker, {
      targetTitle: 'Moving item',
      candidates,
      disabled: false,
      onMove,
      onClose: vi.fn()
    });

    const search = screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search work items' });
    expect(search.autocomplete).toBe('off');
    search.focus();
    const listbox = screen.getByRole('listbox', { name: 'Move destinations' });
    const options = within(listbox).getAllByRole('option');
    expect(search.getAttribute('aria-activedescendant')).toBe(options[0]?.id);
    expect(options[0]?.getAttribute('aria-selected')).toBe('true');

    await fireEvent.input(search, { target: { value: 'matching' } });
    await fireEvent.keyDown(search, { key: 'n', ctrlKey: true });
    const filtered = within(listbox).getAllByRole('option');
    expect(search.getAttribute('aria-activedescendant')).toBe(filtered[1]?.id);
    expect(onMove).not.toHaveBeenCalled();

    await fireEvent.input(search, { target: { value: 'second' } });
    const second = within(listbox).getByRole('option', { name: /Second matching parent/ });
    expect(search.getAttribute('aria-activedescendant')).toBe(second.id);
    await fireEvent.keyDown(search, { key: 'n', ctrlKey: true });
    await fireEvent.keyDown(search, { key: 'p', ctrlKey: true });
    expect(search.getAttribute('aria-activedescendant')).toBe(second.id);
    expect(onMove).not.toHaveBeenCalled();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });

  it('moves on Enter and closes only after a successful command', async () => {
    const onMove = vi.fn(async () => true);
    const onClose = vi.fn();
    render(MovePicker, { targetTitle: 'Moving item', candidates, disabled: false, onMove, onClose });

    const search = screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search work items' });
    await fireEvent.input(search, { target: { value: 'first' } });
    await fireEvent.keyDown(search, { key: 'Enter' });
    await waitFor(() => expect(onMove).toHaveBeenCalledWith('first'));
    expect(onClose).toHaveBeenCalled();
  });
});
