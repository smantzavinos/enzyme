import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import UnlinkedJiraIssues from '../src/lib/components/UnlinkedJiraIssues.svelte';

afterEach(() => cleanup());

describe('UnlinkedJiraIssues', () => {
  it('lists unlinked issues and reports type-filter changes', async () => {
    const onChangeTypes = vi.fn();
    render(UnlinkedJiraIssues, {
      sprintName: 'Sprint 42',
      issues: [
        {
          key: 'PROJ-9',
          url: 'https://jira.example.com/browse/PROJ-9',
          summary: 'Unplanned story',
          issueType: 'Story',
          status: 'Open'
        }
      ],
      selectedTypes: [],
      loading: false,
      error: '',
      onChangeTypes
    });

    expect(screen.getByRole('heading', { name: /Unlinked in Sprint 42/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'PROJ-9' }).getAttribute('href')).toBe(
      'https://jira.example.com/browse/PROJ-9'
    );
    await fireEvent.click(screen.getByRole('checkbox', { name: 'Bug' }));
    expect(onChangeTypes).toHaveBeenCalledWith(['bug']);
  });
});
