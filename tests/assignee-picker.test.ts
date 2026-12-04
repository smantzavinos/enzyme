import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AssigneePicker from '../src/lib/components/AssigneePicker.svelte';

const ada = { id: '11111111-1111-4111-8111-111111111111', name: 'Ada' };
const grace = { id: '22222222-2222-4222-8222-222222222222', name: 'Grace' };
const linus = { id: '33333333-3333-4333-8333-333333333333', name: 'Linus' };
const people = [ada, grace, linus];

afterEach(() => cleanup());

describe('AssigneePicker searchable roster', () => {
  it('filters people, Space-toggles the active row, and saves on Enter', async () => {
    const onSave = vi.fn(async () => true);
    render(AssigneePicker, {
      targetTitle: 'Define scope',
      people,
      initialAssigneeIds: [ada.id],
      disabled: false,
      onSave,
      onCreate: vi.fn(async () => undefined),
      onClose: vi.fn()
    });

    const search = screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search people' });
    expect(search.autocomplete).toBe('off');
    const listbox = screen.getByRole('listbox', { name: 'People' });
    expect(within(listbox).getByRole('option', { name: 'Ada' }).getAttribute('aria-checked')).toBe('true');

    await fireEvent.input(search, { target: { value: 'g' } });
    const graceOption = within(listbox).getByRole('option', { name: 'Grace' });
    expect(search.getAttribute('aria-activedescendant')).toBe(graceOption.id);
    await fireEvent.keyDown(search, { key: ' ' });
    expect(graceOption.getAttribute('aria-checked')).toBe('true');
    expect(onSave).not.toHaveBeenCalled();

    await fireEvent.keyDown(search, { key: 'Enter' });
    expect(onSave).toHaveBeenCalledWith([ada.id, grace.id]);
  });

  it('creates a person and checks them in the draft without saving assignees yet', async () => {
    const onSave = vi.fn(async () => true);
    const onCreate = vi.fn(async () => '44444444-4444-4444-8444-444444444444');
    render(AssigneePicker, {
      targetTitle: 'Define scope',
      people,
      initialAssigneeIds: [ada.id],
      disabled: false,
      onSave,
      onCreate,
      onClose: vi.fn()
    });

    await fireEvent.input(screen.getByLabelText('New person'), { target: { value: '  Margaret  ' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Add person' }));
    expect(onCreate).toHaveBeenCalledWith('Margaret');
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText('Assigned: Ada, Margaret')).toBeTruthy();
  });
});
