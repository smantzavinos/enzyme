import { allItems, findItem, findParent, type WbsItem, type WbsProject } from './wbs';

const STORAGE_PREFIX = 'enzyme-expanded-v1:';

export function expansionStorageKey(projectId: string): string {
  return `${STORAGE_PREFIX}${projectId}`;
}

/** Keep only expandable items that still exist in the authoritative project. */
export function reconcileExpanded(project: WbsProject, candidateIds: Iterable<string>): Set<string> {
  const expandableIds = new Set(
    allItems(project)
      .filter((item) => item.children.length > 0)
      .map((item) => item.id)
  );
  return new Set([...candidateIds].filter((id) => expandableIds.has(id)));
}

/**
 * Reveal one item without changing any unrelated expansion preferences.
 * The target itself is not expanded: only its hierarchy ancestors need opening.
 */
function descendantGroupIds(item: WbsItem): string[] {
  const ids: string[] = [];
  const walk = (node: WbsItem) => {
    if (!node.children.length) return;
    ids.push(node.id);
    node.children.forEach(walk);
  };
  walk(item);
  return ids;
}

/** Expand the selected group and every descendant group. */
export function expandDescendantTree(project: WbsProject, candidateIds: Iterable<string>, itemId: string): Set<string> {
  const expanded = reconcileExpanded(project, candidateIds);
  const item = findItem(project, itemId);
  if (!item) return expanded;
  descendantGroupIds(item).forEach((id) => expanded.add(id));
  return expanded;
}

/** Collapse the selected group and every descendant group. */
export function collapseDescendantTree(
  project: WbsProject,
  candidateIds: Iterable<string>,
  itemId: string
): Set<string> {
  const expanded = reconcileExpanded(project, candidateIds);
  const item = findItem(project, itemId);
  if (!item) return expanded;
  descendantGroupIds(item).forEach((id) => expanded.delete(id));
  return expanded;
}

export function expandAncestorPath(project: WbsProject, candidateIds: Iterable<string>, itemId: string): Set<string> {
  const expanded = reconcileExpanded(project, candidateIds);
  let parent = findParent(project, itemId);
  while (parent) {
    expanded.add(parent.id);
    parent = findParent(project, parent.id);
  }
  return expanded;
}

/** Parse browser-owned state defensively; malformed state falls back to a collapsed tree. */
export function parseStoredExpanded(project: WbsProject, stored: string | null): Set<string> {
  if (stored === null) return new Set();
  try {
    const value: unknown = JSON.parse(stored);
    if (!Array.isArray(value) || !value.every((id): id is string => typeof id === 'string')) return new Set();
    return reconcileExpanded(project, value);
  } catch {
    return new Set();
  }
}
