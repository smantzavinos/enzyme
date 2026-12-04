import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import NotesEditor from '../src/lib/components/NotesEditor.svelte';

afterEach(() => cleanup());

describe('NotesEditor', () => {
  it('saves only when the draft differs and discards locally', async () => {
    const onSave = vi.fn(async () => true);
    const onClose = vi.fn();
    render(NotesEditor, {
      targetTitle: 'Define scope',
      initialNotes: 'Keep this.',
      disabled: false,
      onSave,
      onClose
    });

    expect(screen.getByRole('button', { name: 'Save notes' }).hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
    const field = screen.getByLabelText<HTMLTextAreaElement>('Description');
    await fireEvent.input(field, { target: { value: 'Changed.' } });
    expect(screen.getByRole('button', { name: 'Save notes' }).hasAttribute('disabled')).toBe(false);
    await fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(field.value).toBe('Keep this.');
    expect(onSave).not.toHaveBeenCalled();

    await fireEvent.input(field, { target: { value: 'Changed.' } });
    await fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    expect(onSave).toHaveBeenCalledWith('Changed.');
  });
});
