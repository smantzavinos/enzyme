import { describe, expect, it } from 'vitest';
import {
  createPerson,
  deletePerson,
  editItem,
  editPerson,
  filterVisibleItems,
  indentItem,
  isItemCompleted,
  itemAssignees,
  insertChild,
  itemEffortDays,
  itemPercentComplete,
  itemStatus,
  insertSibling,
  outdentItem,
  projectLabels,
  removeItem,
  reorder,
  setItemAssignees,
  setItemLabels,
  setItemNotes,
  clearItemNotes,
  updateItemLabels,
  visibleItems,
  visibleItemsWithLabel,
  type WbsProject
} from '../src/lib/wbs';
import { validateProject } from '../src/lib/validation';
import rawSeed from '../data/example-project.json';

function project(): WbsProject {
  const validation = validateProject(structuredClone(rawSeed));
  if (!validation.ok) throw new Error(validation.errors.join('; '));
  return validation.value;
}

const newItem = (title: string) => ({
  id: '11111111-1111-4111-8111-111111111111',
  title,
  durationDays: 1,
  dependencies: [],
  children: []
});

describe('WBS contract and operations', () => {
  it('accepts the seed and rejects distant duplicate IDs and blank titles', () => {
    expect(validateProject(rawSeed).ok).toBe(true);
    const duplicate = project();
    duplicate.items[1].children.push({
      ...newItem('duplicate'),
      id: duplicate.items[0].children[0].id
    });
    expect(validateProject(duplicate)).toMatchObject({ ok: false });
    expect(validateProject({ ...rawSeed, title: '  ' }).ok).toBe(false);
  });

  it('rolls group effort up from nested leaf durations without using dormant group durations', () => {
    const original = project();
    const group = original.items[0];
    const nestedGroup = group.children[0];
    group.durationDays = 99;
    nestedGroup.durationDays = 88;
    nestedGroup.children = [
      { ...newItem('Fractional task'), id: '11111111-1111-4111-8111-111111111112', durationDays: 1.25 },
      { ...newItem('Fractional task'), id: '11111111-1111-4111-8111-111111111113', durationDays: 0.5 },
      { ...newItem('Milestone'), id: '11111111-1111-4111-8111-111111111114', durationDays: 0 }
    ];

    expect(itemEffortDays(nestedGroup)).toBe(1.75);
    expect(itemEffortDays(group)).toBe(1.75);
    expect(itemEffortDays(original.items[1])).toBe(3);
  });

  it('rolls group percent complete from descendant effort and derives status', () => {
    const original = project();
    const group = original.items[0];
    group.percentComplete = 99;
    group.children[0].percentComplete = 50;
    group.children[1].percentComplete = 0;
    expect(itemPercentComplete(group.children[0])).toBe(50);
    expect(itemStatus(group.children[0])).toBe('in-progress');
    expect(itemPercentComplete(group.children[1])).toBe(0);
    expect(itemStatus(group.children[1])).toBe('not-started');
    const nested = group.children[0];
    nested.children = [
      { ...newItem('Half done'), id: '11111111-1111-4111-8111-111111111112', durationDays: 2, percentComplete: 50 },
      { ...newItem('Done'), id: '11111111-1111-4111-8111-111111111113', durationDays: 2, percentComplete: 100 }
    ];
    expect(itemPercentComplete(nested)).toBe(75);
    expect(itemPercentComplete(group)).toBe(75);
    nested.children[0].percentComplete = 100;
    nested.children[1].percentComplete = 100;
    expect(itemStatus(group)).toBe('done');
  });

  it('sets and clears notes on a group or leaf without rolling up', () => {
    const original = project();
    const group = original.items[0];
    const leaf = original.items[1];
    const withNotes = setItemNotes(original, group.id, '  Group context.  ');
    expect(withNotes.ok).toBe(true);
    if (!withNotes.ok) return;
    expect(withNotes.value.items[0].notes).toBe('Group context.');
    expect(withNotes.value.items[1].notes).toBeUndefined();
    const blank = setItemNotes(original, leaf.id, '   ');
    expect(blank.ok).toBe(false);
    const tooLong = setItemNotes(original, leaf.id, 'x'.repeat(4001));
    expect(tooLong.ok).toBe(false);
    const cleared = clearItemNotes(withNotes.value, group.id);
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) return;
    expect(cleared.value.items[0].notes).toBeUndefined();
  });

  it('derives visible numbering and preserves descendants while reordering', () => {
    const original = project();
    const first = original.items[0].id;
    expect(visibleItems(original, new Set([first])).map((item) => item.number)).toEqual(['1', '1.1', '1.2', '2']);
    const moved = reorder(original, first, 1);
    expect(moved.ok).toBe(true);
    if (moved.ok) expect(moved.value.items[1].children).toHaveLength(2);
  });

  it('indents a subtree under its previous sibling and outdents it after its parent', () => {
    const original = project();
    original.items[1].dependencies = [];
    const secondId = original.items[1].id;
    const indented = indentItem(original, secondId);
    expect(indented.ok).toBe(true);
    if (!indented.ok) return;
    expect(indented.value.items).toHaveLength(1);
    expect(indented.value.items[0].children.at(-1)?.id).toBe(secondId);
    expect(indented.value.items[0].children.at(-1)?.durationDays).toBe(3);

    const outdented = outdentItem(indented.value, secondId);
    expect(outdented.ok).toBe(true);
    if (!outdented.ok) return;
    expect(outdented.value.items.map((item) => item.id)).toEqual([original.items[0].id, secondId]);
    expect(outdented.value.items[1].durationDays).toBe(3);
  });

  it('assigns people on groups and leaves and strips them when a person is deleted', () => {
    const original = project();
    const personId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const created = createPerson(original, personId, ' Ada Lovelace ', original.items[0].id);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.value.people?.[0]).toEqual({ id: personId, name: 'Ada Lovelace' });
    expect(created.value.items[0].assigneeIds).toEqual([personId]);
    const leafAssigned = setItemAssignees(created.value, created.value.items[1].id, [personId]);
    expect(leafAssigned.ok).toBe(true);
    if (!leafAssigned.ok) return;
    expect(
      itemAssignees(leafAssigned.value.people ?? [], leafAssigned.value.items[1]).map((person) => person.name)
    ).toEqual(['Ada Lovelace']);
    const renamed = editPerson(leafAssigned.value, personId, 'Ada');
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    const removed = deletePerson(renamed.value, personId);
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(removed.value.people).toEqual([]);
    expect(removed.value.items[0].assigneeIds).toEqual([]);
    expect(removed.value.items[1].assigneeIds).toEqual([]);
    expect(createPerson(created.value, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'ada lovelace').ok).toBe(false);
    expect(setItemAssignees(original, original.items[0].id, [personId]).ok).toBe(false);
  });

  it('rejects indentation without a previous sibling and outdentation at the root', () => {
    const original = project();
    expect(indentItem(original, original.items[0].id).ok).toBe(false);
    expect(outdentItem(original, original.items[0].id).ok).toBe(false);
  });

  it('inserts a sibling immediately after the selected item', () => {
    const original = project();
    const added = insertSibling(original, original.items[0].id, newItem('Sibling'));
    expect(added.ok).toBe(true);
    if (added.ok)
      expect(added.value.items.map((item) => item.title)).toEqual(['Define scope', 'Sibling', 'Deliver first slice']);
  });

  it('edits, adds a child, and removes the full subtree immutably', () => {
    const original = project();
    original.items[1].dependencies = [];
    const id = original.items[0].id;
    const edited = editItem(original, id, ' Scope ', 0);
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.value.items[0].title).toBe('Scope');
    const added = insertChild(edited.value, id, newItem('Child'));
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const removed = removeItem(added.value, id);
    expect(removed.ok).toBe(true);
    if (removed.ok) expect(removed.value.items).toHaveLength(1);
  });

  it('sets normalized labels and filters matching branches while preserving original numbering', () => {
    const original = project();
    const parentId = original.items[0].id;
    const firstChildId = original.items[0].children[0].id;
    const secondChildId = original.items[0].children[1].id;
    const labeledParent = setItemLabels(original, parentId, ['release']);
    expect(labeledParent.ok).toBe(true);
    if (!labeledParent.ok) return;
    const labeledFirst = setItemLabels(labeledParent.value, firstChildId, ['frontend', 'release']);
    expect(labeledFirst.ok).toBe(true);
    if (!labeledFirst.ok) return;
    const labeledSecond = setItemLabels(labeledFirst.value, secondChildId, ['frontend']);
    expect(labeledSecond.ok).toBe(true);
    if (!labeledSecond.ok) return;

    const differentlyCased = setItemLabels(labeledSecond.value, original.items[1].id, ['Frontend']);
    expect(differentlyCased.ok).toBe(true);
    if (!differentlyCased.ok) return;

    expect(projectLabels(differentlyCased.value)).toEqual(['frontend', 'release']);
    expect(visibleItemsWithLabel(differentlyCased.value, 'FRONTEND').map((entry) => entry.number)).toEqual([
      '1',
      '1.1',
      '1.2',
      '2'
    ]);
    expect(visibleItemsWithLabel(differentlyCased.value, 'release').map((entry) => entry.number)).toEqual(['1', '1.1']);
    expect(original.items[0].labels).toBeUndefined();
  });

  it('searches reachable rows by title, optionally revealing collapsed matches and requiring labels', () => {
    const original = project();
    const parentId = original.items[0].id;
    const childId = original.items[0].children[0].id;
    original.items[0].children[0].labels = ['research'];

    expect(filterVisibleItems(original, new Set(), 'REQUIRE', false).rows).toEqual([]);
    const revealed = filterVisibleItems(original, new Set(), 'require', true);
    expect(revealed.rows.map(({ number }) => number)).toEqual(['1', '1.1']);
    expect([...revealed.matchingIds]).toEqual([childId]);
    expect(revealed.matchingIds.has(parentId)).toBe(false);
    expect(filterVisibleItems(original, new Set([parentId]), 'require', false, 'research').rows).toHaveLength(2);
    expect(filterVisibleItems(original, new Set(), 'define', false, 'research').rows).toEqual([]);
    expect(filterVisibleItems(original, new Set([parentId]), 'require', false, 'other').rows).toEqual([]);
    expect(filterVisibleItems(original, new Set(), '', false, 'research').rows.map(({ number }) => number)).toEqual([
      '1',
      '1.1'
    ]);
  });

  it('filters reachable rows by selected people and composes with title search', () => {
    const original = project();
    const personId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const created = createPerson(original, personId, 'Ada Lovelace');
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const assigned = setItemAssignees(created.value, original.items[0].children[0].id, [personId]);
    expect(assigned.ok).toBe(true);
    if (!assigned.ok) return;
    const parentId = original.items[0].id;

    expect(
      filterVisibleItems(assigned.value, new Set(), '', false, undefined, [personId]).rows.map(({ number }) => number)
    ).toEqual(['1', '1.1']);
    expect(
      filterVisibleItems(assigned.value, new Set([parentId]), 'require', false, undefined, [personId]).rows
    ).toHaveLength(2);
    expect(filterVisibleItems(assigned.value, new Set(), 'deliver', false, undefined, [personId]).rows).toEqual([]);
  });

  it('filters reachable rows by Jira sprint membership and keeps ancestor context', () => {
    const original = project();
    original.items[0].children[0].jira = { issueKey: 'PROJ-1' };
    original.items[1].jira = { issueKey: 'PROJ-2' };
    expect(
      filterVisibleItems(original, new Set(), '', false, undefined, undefined, ['PROJ-1']).rows.map(
        ({ number }) => number
      )
    ).toEqual(['1', '1.1']);
    expect(filterVisibleItems(original, new Set(), '', false, undefined, undefined, []).rows).toEqual([]);
    expect(filterVisibleItems(original, new Set(), 'deliver', false, undefined, undefined, ['PROJ-1']).rows).toEqual(
      []
    );
  });

  it('updates labels across multiple items atomically while preserving unrelated labels', () => {
    const original = project();
    const ids = [original.items[0].id, original.items[0].children[0].id];
    original.items[0].labels = ['keep'];
    original.items[0].children[0].labels = ['Release', 'other'];

    const added = updateItemLabels(original, ids, 'add', ' release ');
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.value.items[0].labels).toEqual(['keep', 'release']);
    expect(added.value.items[0].children[0].labels).toEqual(['Release', 'other']);
    expect(original.items[0].labels).toEqual(['keep']);

    const removed = updateItemLabels(added.value, ids, 'remove', 'RELEASE');
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(removed.value.items[0].labels).toEqual(['keep']);
    expect(removed.value.items[0].children[0].labels).toEqual(['other']);

    const cleared = updateItemLabels(removed.value, ids, 'clear');
    expect(cleared.ok && cleared.value.items[0].labels).toEqual([]);
    expect(cleared.ok && cleared.value.items[0].children[0].labels).toEqual([]);

    expect(updateItemLabels(original, [ids[0], 'missing'], 'add', 'x').ok).toBe(false);
    expect(updateItemLabels(original, [ids[0], ids[0]], 'add', 'x').ok).toBe(false);
    expect(original.items[0].labels).toEqual(['keep']);
  });

  it('rejects blank, duplicate, and oversized label sets', () => {
    const original = project();
    const id = original.items[0].id;
    expect(setItemLabels(original, id, [' ']).ok).toBe(false);
    expect(setItemLabels(original, id, ['Release', 'release']).ok).toBe(false);
    expect(
      setItemLabels(
        original,
        id,
        Array.from({ length: 21 }, (_, index) => `label-${index}`)
      ).ok
    ).toBe(false);
  });

  it('hides completed leaves and fully completed subtrees while preserving expand state and WBS numbers', () => {
    const original = project();
    const parentId = original.items[0].id;
    // Mark all existing children of group 1 as 100% done; add a zero-day incomplete milestone and mark item 2 as 100% done.
    original.items[0].children.forEach((child) => {
      child.percentComplete = 100;
    });
    const added = insertChild(original, parentId, {
      ...newItem('Review'),
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      durationDays: 0
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const work = added.value;
    work.items[1].percentComplete = 100;
    const milestoneIndex = work.items[0].children.length - 1;
    const milestoneNumber = `1.${milestoneIndex + 1}`;

    // Group 1 has 100% tasks plus a 0% zero-day milestone, so group 1 is NOT completed.
    expect(isItemCompleted(work.items[0].children[0])).toBe(true);
    expect(isItemCompleted(work.items[0].children[milestoneIndex])).toBe(false);
    expect(isItemCompleted(work.items[0])).toBe(false);
    expect(isItemCompleted(work.items[1])).toBe(true);

    // Collapsed: only group 1 is visible (item 2 is hidden because it's done; group 1 stays collapsed).
    expect(
      filterVisibleItems(work, new Set(), '', false, undefined, undefined, undefined, true).rows.map(
        ({ number }) => number
      )
    ).toEqual(['1']);

    // Expanded: group 1 and its incomplete milestone keep canonical WBS numbering; completed siblings and item 2 stay hidden.
    expect(
      filterVisibleItems(work, new Set([parentId]), '', false, undefined, undefined, undefined, true).rows.map(
        ({ number }) => number
      )
    ).toEqual(['1', milestoneNumber]);

    // Composes with search and label filters and excludes hidden completed items from matchingIds.
    work.items[0].children[0].labels = ['release'];
    work.items[0].children[milestoneIndex].labels = ['release'];
    expect(
      filterVisibleItems(work, new Set([parentId]), '', false, 'release', undefined, undefined, true).rows.map(
        ({ number }) => number
      )
    ).toEqual(['1', milestoneNumber]);
    const searchCompleted = filterVisibleItems(
      work,
      new Set([parentId]),
      'require',
      true,
      undefined,
      undefined,
      undefined,
      true
    );
    expect(searchCompleted.rows).toEqual([]);
    expect(searchCompleted.matchingIds.size).toBe(0);

    // Once the milestone is also 100% done, the entire group 1 subtree is hidden.
    work.items[0].children[milestoneIndex].percentComplete = 100;
    expect(isItemCompleted(work.items[0])).toBe(true);
    expect(
      filterVisibleItems(work, new Set([parentId]), '', false, undefined, undefined, undefined, true).rows
    ).toEqual([]);
  });

  it('rejects surviving incoming references but removes dependencies owned by a deleted subtree', () => {
    const original = project();
    const blocked = removeItem(original, original.items[0].id);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error).toContain('depends on it');

    const removedOwner = removeItem(original, original.items[1].id);
    expect(removedOwner.ok).toBe(true);
    if (removedOwner.ok) expect(removedOwner.value.items).toHaveLength(1);
  });
});
