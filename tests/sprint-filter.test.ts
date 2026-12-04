import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SprintFilter from '../src/lib/components/SprintFilter.svelte';

afterEach(() => cleanup());

describe('SprintFilter', () => {
  it('loads sprints when opened and emits the selected sprint', async () => {
    const onOpen = vi.fn();
    const onChange = vi.fn();
    render(SprintFilter, {
      sprints: [{ id: 42, name: 'Sprint 42', state: 'active' as const }],
      selectedId: undefined,
      status: 'ready',
      error: '',
      onOpen,
      onChange
    });

    const details = screen.getByLabelText<HTMLDetailsElement>('Filter by Jira sprint');
    details.open = true;
    await fireEvent(details, new Event('toggle'));
    expect(onOpen).toHaveBeenCalled();
    await fireEvent.click(screen.getByRole('radio', { name: /Sprint 42/ }));
    expect(onChange).toHaveBeenCalledWith(42);
  });
});
