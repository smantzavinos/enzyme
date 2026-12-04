import { describe, expect, it } from 'vitest';
import rawSeed from '../data/example-project.json';
import {
  collapseDescendantTree,
  expandAncestorPath,
  expandDescendantTree,
  expansionStorageKey,
  parseStoredExpanded,
  reconcileExpanded
} from '../src/lib/tree-expansion';
import { validateProject } from '../src/lib/validation';

const validation = validateProject(rawSeed);
if (!validation.ok) throw new Error(`Invalid test project: ${validation.errors.join('; ')}`);
const project = validation.value;
const group = project.items.find((item) => item.children.length > 0);
const leaf = project.items.find((item) => item.children.length === 0);
if (!group || !leaf) throw new Error('The seed must contain a group and a leaf.');

describe('tree expansion preferences', () => {
  it('scopes storage by stable project identity', () => {
    expect(expansionStorageKey('project-one')).toBe('enzyme-expanded-v1:project-one');
    expect(expansionStorageKey('project-one')).not.toBe(expansionStorageKey('project-two'));
  });

  it('restores only expandable IDs that still exist', () => {
    expect([...parseStoredExpanded(project, JSON.stringify([group.id, leaf.id, 'deleted-id']))]).toEqual([group.id]);
    expect([...reconcileExpanded(project, [group.id, leaf.id])]).toEqual([group.id]);
  });

  it('fails closed for malformed or incorrectly shaped browser state', () => {
    expect(parseStoredExpanded(project, '{bad json')).toEqual(new Set());
    expect(parseStoredExpanded(project, JSON.stringify({ expanded: [group.id] }))).toEqual(new Set());
    expect(parseStoredExpanded(project, JSON.stringify([group.id, 42]))).toEqual(new Set());
  });

  it('expands only the ancestor path needed to reveal a nested item', () => {
    const child = group.children[0];
    if (!child) throw new Error('The seed group must have a child.');

    expect([...expandAncestorPath(project, new Set(), child.id)]).toEqual([group.id]);
    expect([...expandAncestorPath(project, new Set([group.id]), child.id)]).toEqual([group.id]);
    expect([...expandAncestorPath(project, new Set([group.id]), 'missing')]).toEqual([group.id]);
  });

  it('expands and collapses every descendant group under the selected item', () => {
    const nested = group.children.find((item) => item.children.length > 0);
    const firstChild = group.children[0];
    if (!firstChild) throw new Error('The seed group must have a child.');
    const nestedProject = nested
      ? project
      : {
          ...project,
          items: [
            {
              ...group,
              children: [{ ...firstChild, id: 'nested-group', children: [{ ...leaf, id: 'nested-leaf' }] }]
            }
          ]
        };
    const root = nestedProject.items[0];
    if (!root) throw new Error('Expected a root group.');
    const inner = root.children.find((item) => item.children.length > 0);
    if (!inner) throw new Error('Expected a nested group.');

    expect([...expandDescendantTree(nestedProject, new Set(), root.id)].sort()).toEqual([inner.id, root.id].sort());
    expect([...collapseDescendantTree(nestedProject, [root.id, inner.id], root.id)]).toEqual([]);
    expect([...expandDescendantTree(nestedProject, new Set(), leaf.id)]).toEqual([]);
  });
});
