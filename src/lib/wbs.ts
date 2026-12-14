import type { JiraReference } from './jira.ts';
import type { GitHubIssueReference, ProjectGitHubConfig } from './github.ts';

export type DependencyType = 'finish-to-start' | 'start-to-start';
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type WorkItemStatus = 'not-started' | 'in-progress' | 'done';

export interface Dependency {
  predecessorId: string;
  type: DependencyType;
  lagDays: number;
}

export interface SchedulingConstraint {
  type: 'start-no-earlier-than';
  date: string;
}

export interface Person {
  id: string;
  name: string;
  githubHandle?: string;
}

export interface WbsItem {
  id: string;
  title: string;
  durationDays: number;
  labels?: string[];
  jira?: JiraReference;
  githubIssues?: GitHubIssueReference[];
  dependencies: Dependency[];
  constraint?: SchedulingConstraint;
  /** Planning target only; it never changes the forward schedule. */
  deadline?: string;
  /** Optional 0–100 progress. Omitted means 0. Groups store it dormant; display uses descendant rollup. */
  percentComplete?: number;
  /** Direct assignees. Groups and leaves store their own lists; there is no rollup. */
  assigneeIds?: string[];
  /** Optional freeform notes. Groups and leaves store their own text; there is no rollup. */
  notes?: string;
  children: WbsItem[];
}

export interface WbsProject {
  $schema: 'urn:enzyme:schema:wbs:2';
  schemaVersion: 2;
  projectId: string;
  title: string;
  schedule: {
    startDate: string;
    workingWeekdays: Weekday[];
    nonWorkingDates: string[];
  };
  people?: Person[];
  github?: ProjectGitHubConfig;
  items: WbsItem[];
}

export interface VisibleItem {
  item: WbsItem;
  parentId?: string;
  number: string;
  depth: number;
}

export interface FilteredItems {
  rows: VisibleItem[];
  /** Items that satisfy every active filter, excluding ancestors shown only for context. */
  matchingIds: Set<string>;
}

export type BulkLabelAction = 'add' | 'remove' | 'clear';

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const clone = (project: WbsProject) => structuredClone(project);

export function allItems(project: WbsProject): WbsItem[] {
  const output: WbsItem[] = [];
  const walk = (items: WbsItem[]) =>
    items.forEach((item) => {
      output.push(item);
      walk(item.children);
    });
  walk(project.items);
  return output;
}

export function findItem(project: WbsProject, id: string): WbsItem | undefined {
  const walk = (items: WbsItem[]): WbsItem | undefined => {
    for (const item of items) {
      if (item.id === id) return item;
      const found = walk(item.children);
      if (found) return found;
    }
  };
  return walk(project.items);
}

export function findParent(project: WbsProject, id: string): WbsItem | undefined {
  const walk = (items: WbsItem[], parent?: WbsItem): WbsItem | undefined => {
    for (const item of items) {
      if (item.id === id) return parent;
      const found = walk(item.children, item);
      if (found !== undefined) return found;
    }
  };
  return walk(project.items);
}

export function descendantIds(item: WbsItem): Set<string> {
  const ids = new Set<string>();
  const walk = (entry: WbsItem) => {
    ids.add(entry.id);
    entry.children.forEach(walk);
  };
  walk(item);
  return ids;
}

/**
 * Return stored effort for a leaf, or the deterministic sum of descendant
 * leaf effort for a group. Stored group durations are intentionally dormant.
 */
export function itemEffortDays(item: WbsItem): number {
  if (!item.children.length) return item.durationDays;
  return item.children.reduce((total, child) => total + itemEffortDays(child), 0);
}

function leafPercentComplete(item: WbsItem): number {
  return item.percentComplete ?? 0;
}

/**
 * Return stored progress for a leaf, or the effort-weighted average of
 * descendant leaves for a group. Missing values count as 0. Zero-effort
 * groups (all milestones) use an unweighted leaf average.
 */
export function itemPercentComplete(item: WbsItem): number {
  if (!item.children.length) return leafPercentComplete(item);
  const leaves: WbsItem[] = [];
  const walk = (entry: WbsItem) => {
    if (!entry.children.length) leaves.push(entry);
    else entry.children.forEach(walk);
  };
  walk(item);
  if (!leaves.length) return 0;
  let weighted = 0;
  let weight = 0;
  let unweighted = 0;
  for (const leaf of leaves) {
    const percent = leafPercentComplete(leaf);
    unweighted += percent;
    weighted += percent * leaf.durationDays;
    weight += leaf.durationDays;
  }
  return weight > 0 ? weighted / weight : unweighted / leaves.length;
}

export function itemStatus(item: WbsItem): WorkItemStatus {
  const percent = itemPercentComplete(item);
  if (percent >= 100) return 'done';
  if (percent > 0) return 'in-progress';
  return 'not-started';
}

/**
 * Return true when a leaf is 100% done, or every leaf in a group's subtree is
 * 100% done. A group with an incomplete zero-day milestone stays open even if
 * its effort-weighted progress rounds to 100%.
 */
export function isItemCompleted(item: WbsItem): boolean {
  if (!item.children.length) return itemStatus(item) === 'done';
  return item.children.every(isItemCompleted);
}

export function visibleItems(project: WbsProject, expanded: Set<string>): VisibleItem[] {
  const output: VisibleItem[] = [];
  const walk = (items: WbsItem[], depth: number, prefix: string, parentId?: string) =>
    items.forEach((item, index) => {
      const number = `${prefix}${index + 1}`;
      output.push({ item, parentId, number, depth });
      if (expanded.has(item.id)) walk(item.children, depth + 1, `${number}.`, item.id);
    });
  walk(project.items, 1, '');
  return output;
}

export const labelKey = (label: string): string => label.trim().toLowerCase();

export function projectLabels(project: WbsProject): string[] {
  const labels = new Map<string, string>();
  allItems(project).forEach((item) =>
    item.labels?.forEach((label) => {
      const key = labelKey(label);
      if (!labels.has(key)) labels.set(key, label);
    })
  );
  return [...labels.values()].sort((left, right) => left.localeCompare(right));
}

/** Include matching items and their ancestors, revealing nested matches without losing hierarchy context. */
export function visibleItemsWithLabel(project: WbsProject, label: string): VisibleItem[] {
  const included = new Set<string>();
  const filterKey = labelKey(label);
  const mark = (item: WbsItem): boolean => {
    let descendantMatch = false;
    item.children.forEach((child) => {
      if (mark(child)) descendantMatch = true;
    });
    const include = (item.labels ?? []).some((itemLabel) => labelKey(itemLabel) === filterKey) || descendantMatch;
    if (include) included.add(item.id);
    return include;
  };
  project.items.forEach(mark);

  const output: VisibleItem[] = [];
  const walk = (items: WbsItem[], depth: number, prefix: string, parentId?: string) =>
    items.forEach((item, index) => {
      const number = `${prefix}${index + 1}`;
      if (!included.has(item.id)) return;
      output.push({ item, parentId, number, depth });
      walk(item.children, depth + 1, `${number}.`, item.id);
    });
  walk(project.items, 1, '');
  return output;
}

/**
 * Build the one row projection shared by the outline and Gantt while keeping
 * direct matches separate from ancestors rendered only to preserve context.
 */
function itemMatchesOutlineFilters(
  item: WbsItem,
  labelFilterKey?: string,
  assigneeIds?: Set<string>,
  sprintIssueKeys?: Set<string>
): boolean {
  const matchesLabel =
    labelFilterKey === undefined || (item.labels ?? []).some((itemLabel) => labelKey(itemLabel) === labelFilterKey);
  const matchesPeople = !assigneeIds?.size || (item.assigneeIds ?? []).some((id) => assigneeIds.has(id));
  const matchesSprint = sprintIssueKeys === undefined || Boolean(item.jira && sprintIssueKeys.has(item.jira.issueKey));
  return matchesLabel && matchesPeople && matchesSprint;
}

function visibleItemsMatchingFilters(
  project: WbsProject,
  label?: string,
  assigneeIds?: string[],
  sprintIssueKeys?: string[],
  hideCompleted = false
): VisibleItem[] {
  const labelFilterKey = label ? labelKey(label) : undefined;
  const assigneeFilter = assigneeIds?.length ? new Set(assigneeIds) : undefined;
  const sprintFilter = sprintIssueKeys ? new Set(sprintIssueKeys) : undefined;
  const included = new Set<string>();
  const mark = (item: WbsItem): boolean => {
    if (hideCompleted && isItemCompleted(item)) return false;
    let descendantMatch = false;
    item.children.forEach((child) => {
      if (mark(child)) descendantMatch = true;
    });
    const include = itemMatchesOutlineFilters(item, labelFilterKey, assigneeFilter, sprintFilter) || descendantMatch;
    if (include) included.add(item.id);
    return include;
  };
  project.items.forEach(mark);

  const output: VisibleItem[] = [];
  const walk = (items: WbsItem[], depth: number, prefix: string, parentId?: string) =>
    items.forEach((item, index) => {
      const number = `${prefix}${index + 1}`;
      if (!included.has(item.id)) return;
      output.push({ item, parentId, number, depth });
      walk(item.children, depth + 1, `${number}.`, item.id);
    });
  walk(project.items, 1, '');
  return output;
}

function visibleIncompleteItems(project: WbsProject, expanded: Set<string>): VisibleItem[] {
  const output: VisibleItem[] = [];
  const walk = (items: WbsItem[], depth: number, prefix: string, parentId?: string) =>
    items.forEach((item, index) => {
      const number = `${prefix}${index + 1}`;
      if (isItemCompleted(item)) return;
      output.push({ item, parentId, number, depth });
      if (expanded.has(item.id)) walk(item.children, depth + 1, `${number}.`, item.id);
    });
  walk(project.items, 1, '');
  return output;
}

export function filterVisibleItems(
  project: WbsProject,
  expanded: Set<string>,
  query: string,
  includeCollapsed: boolean,
  label?: string,
  assigneeIds?: string[],
  sprintIssueKeys?: string[],
  hideCompleted = false
): FilteredItems {
  const queryKey = query.trim().toLowerCase();
  if (!queryKey) {
    const hasFilters = Boolean(label) || Boolean(assigneeIds?.length) || sprintIssueKeys !== undefined;
    let rows: VisibleItem[];
    if (hasFilters) rows = visibleItemsMatchingFilters(project, label, assigneeIds, sprintIssueKeys, hideCompleted);
    else if (hideCompleted) rows = visibleIncompleteItems(project, expanded);
    else rows = visibleItems(project, expanded);
    return { rows, matchingIds: new Set<string>() };
  }

  const labelFilterKey = label ? labelKey(label) : undefined;
  const assigneeFilter = assigneeIds?.length ? new Set(assigneeIds) : undefined;
  const sprintFilter = sprintIssueKeys ? new Set(sprintIssueKeys) : undefined;
  const included = new Set<string>();
  const matchingIds = new Set<string>();
  const mark = (item: WbsItem, ancestors: string[], reachable: boolean): void => {
    if (!reachable || (hideCompleted && isItemCompleted(item))) return;
    const matchesTitle = item.title.toLowerCase().includes(queryKey);
    if (matchesTitle && itemMatchesOutlineFilters(item, labelFilterKey, assigneeFilter, sprintFilter)) {
      matchingIds.add(item.id);
      included.add(item.id);
      ancestors.forEach((id) => included.add(id));
    }
    const descendantsReachable = includeCollapsed || expanded.has(item.id);
    item.children.forEach((child) => mark(child, [...ancestors, item.id], descendantsReachable));
  };
  project.items.forEach((item) => mark(item, [], true));

  const rows: VisibleItem[] = [];
  const walk = (items: WbsItem[], depth: number, prefix: string, parentId?: string) =>
    items.forEach((item, index) => {
      const number = `${prefix}${index + 1}`;
      if (!included.has(item.id)) return;
      rows.push({ item, parentId, number, depth });
      walk(item.children, depth + 1, `${number}.`, item.id);
    });
  walk(project.items, 1, '');
  return { rows, matchingIds };
}

function normalizedLabel(label: string): Result<string> {
  const value = label.trim();
  if (!value) return { ok: false, error: 'Labels must not be blank.' };
  if (value.length > 40) return { ok: false, error: 'Labels may contain at most 40 characters.' };
  return { ok: true, value };
}

/** Apply one label operation to every target, or reject the complete change. */
export function updateItemLabels(
  project: WbsProject,
  targetIds: string[],
  action: BulkLabelAction,
  label?: string
): Result<WbsProject> {
  if (!targetIds.length) return { ok: false, error: 'At least one item is required.' };
  if (new Set(targetIds).size !== targetIds.length)
    return { ok: false, error: 'Bulk label target items must be unique.' };
  const normalized = action === 'clear' ? undefined : normalizedLabel(label ?? '');
  if (normalized && !normalized.ok) return normalized;
  const requestedLabel = normalized?.value;
  const targets = targetIds.map((id) => findItem(project, id));
  if (targets.some((item) => !item)) return { ok: false, error: 'One or more items no longer exist.' };

  if (action === 'add' && requestedLabel) {
    const requestedKey = labelKey(requestedLabel);
    const fullTarget = targets.find(
      (item) =>
        item &&
        !(item.labels ?? []).some((value) => labelKey(value) === requestedKey) &&
        (item.labels?.length ?? 0) >= 20
    );
    if (fullTarget) return { ok: false, error: `“${fullTarget.title}” already has the maximum of 20 labels.` };
  }

  const next = clone(project);
  targetIds.forEach((id) => {
    const item = findItem(next, id);
    if (!item) return;
    if (action === 'clear') item.labels = [];
    else if (requestedLabel) {
      const requestedKey = labelKey(requestedLabel);
      if (action === 'add') {
        if (!(item.labels ?? []).some((value) => labelKey(value) === requestedKey))
          item.labels = [...(item.labels ?? []), requestedLabel];
      } else item.labels = (item.labels ?? []).filter((value) => labelKey(value) !== requestedKey);
    }
  });
  return { ok: true, value: next };
}

function arrayFor(project: WbsProject, id: string): WbsItem[] | undefined {
  const parent = findParent(project, id);
  return parent ? parent.children : project.items;
}

export function editItem(project: WbsProject, id: string, title: string, durationDays: number): Result<WbsProject> {
  const clean = title.trim();
  if (!clean) return { ok: false, error: 'Title is required.' };
  if (!Number.isFinite(durationDays) || durationDays < 0)
    return { ok: false, error: 'Duration must be a non-negative number.' };
  const next = clone(project);
  const item = findItem(next, id);
  if (!item) return { ok: false, error: 'Item no longer exists.' };
  item.title = clean;
  item.durationDays = durationDays;
  return { ok: true, value: next };
}

export function setItemDeadline(project: WbsProject, id: string, deadline: string): Result<WbsProject> {
  const next = clone(project);
  const item = findItem(next, id);
  if (!item) return { ok: false, error: 'Item no longer exists.' };
  item.deadline = deadline;
  return { ok: true, value: next };
}

export function clearItemDeadline(project: WbsProject, id: string): Result<WbsProject> {
  const next = clone(project);
  const item = findItem(next, id);
  if (!item) return { ok: false, error: 'Item no longer exists.' };
  delete item.deadline;
  return { ok: true, value: next };
}

export function setItemPercentComplete(project: WbsProject, id: string, percentComplete: number): Result<WbsProject> {
  if (!Number.isFinite(percentComplete) || percentComplete < 0 || percentComplete > 100)
    return { ok: false, error: 'Percent complete must be between 0 and 100.' };
  const next = clone(project);
  const item = findItem(next, id);
  if (!item) return { ok: false, error: 'Item no longer exists.' };
  item.percentComplete = percentComplete;
  return { ok: true, value: next };
}

export function clearItemPercentComplete(project: WbsProject, id: string): Result<WbsProject> {
  const next = clone(project);
  const item = findItem(next, id);
  if (!item) return { ok: false, error: 'Item no longer exists.' };
  delete item.percentComplete;
  return { ok: true, value: next };
}

const MAX_ITEM_NOTES = 4000;

export function setItemNotes(project: WbsProject, id: string, notes: string): Result<WbsProject> {
  const trimmed = notes.trim();
  if (!trimmed) return { ok: false, error: 'Notes must not be blank.' };
  if (trimmed.length > MAX_ITEM_NOTES) return { ok: false, error: 'Notes may contain at most 4000 characters.' };
  const next = clone(project);
  const item = findItem(next, id);
  if (!item) return { ok: false, error: 'Item no longer exists.' };
  item.notes = trimmed;
  return { ok: true, value: next };
}

export function clearItemNotes(project: WbsProject, id: string): Result<WbsProject> {
  const next = clone(project);
  const item = findItem(next, id);
  if (!item) return { ok: false, error: 'Item no longer exists.' };
  delete item.notes;
  return { ok: true, value: next };
}

export function setItemLabels(project: WbsProject, id: string, labels: string[]): Result<WbsProject> {
  if (labels.length > 20) return { ok: false, error: 'An item may have at most 20 labels.' };
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const value of labels) {
    const label = value.trim();
    if (!label) return { ok: false, error: 'Labels must not be blank.' };
    if (label.length > 40) return { ok: false, error: 'Labels may contain at most 40 characters.' };
    const key = labelKey(label);
    if (seen.has(key)) return { ok: false, error: 'Labels must be unique, ignoring case.' };
    seen.add(key);
    normalized.push(label);
  }
  const next = clone(project);
  const item = findItem(next, id);
  if (!item) return { ok: false, error: 'Item no longer exists.' };
  item.labels = normalized;
  return { ok: true, value: next };
}

export const personNameKey = (name: string): string => name.trim().toLowerCase();

export function projectPeople(project: WbsProject): Person[] {
  return [...(project.people ?? [])].sort((left, right) => left.name.localeCompare(right.name));
}

export function itemAssignees(people: readonly Person[], item: WbsItem): Person[] {
  const byId = new Map(people.map((person) => [person.id, person]));
  return (item.assigneeIds ?? []).map((id) => byId.get(id)).filter((person): person is Person => person !== undefined);
}

function roster(project: WbsProject): Person[] {
  if (!project.people) project.people = [];
  return project.people;
}

export function createPerson(project: WbsProject, id: string, name: string, assignToId?: string): Result<WbsProject> {
  const clean = name.trim();
  if (!clean) return { ok: false, error: 'Person name is required.' };
  if (clean.length > 80) return { ok: false, error: 'Person names may contain at most 80 characters.' };
  const next = clone(project);
  const people = roster(next);
  if (people.length >= 100) return { ok: false, error: 'A project may have at most 100 people.' };
  const key = personNameKey(clean);
  if (people.some((person) => personNameKey(person.name) === key))
    return { ok: false, error: 'A person with this name already exists.' };
  people.push({ id, name: clean });
  if (assignToId) {
    const assigned = setItemAssignees(next, assignToId, [...(findItem(next, assignToId)?.assigneeIds ?? []), id]);
    if (!assigned.ok) return assigned;
    return assigned;
  }
  return { ok: true, value: next };
}

export function editPerson(project: WbsProject, personId: string, name: string): Result<WbsProject> {
  const clean = name.trim();
  if (!clean) return { ok: false, error: 'Person name is required.' };
  if (clean.length > 80) return { ok: false, error: 'Person names may contain at most 80 characters.' };
  const next = clone(project);
  const person = roster(next).find((entry) => entry.id === personId);
  if (!person) return { ok: false, error: 'Person no longer exists.' };
  const key = personNameKey(clean);
  if (roster(next).some((entry) => entry.id !== personId && personNameKey(entry.name) === key))
    return { ok: false, error: 'A person with this name already exists.' };
  person.name = clean;
  return { ok: true, value: next };
}

export function deletePerson(project: WbsProject, personId: string): Result<WbsProject> {
  const next = clone(project);
  const people = roster(next);
  const index = people.findIndex((entry) => entry.id === personId);
  if (index < 0) return { ok: false, error: 'Person no longer exists.' };
  people.splice(index, 1);
  const strip = (items: WbsItem[]) =>
    items.forEach((item) => {
      if (item.assigneeIds?.includes(personId)) item.assigneeIds = item.assigneeIds.filter((id) => id !== personId);
      strip(item.children);
    });
  strip(next.items);
  return { ok: true, value: next };
}

export function setPersonGitHubHandle(
  project: WbsProject,
  personId: string,
  githubHandle?: string
): Result<WbsProject> {
  const next = clone(project);
  const people = roster(next);
  const person = people.find((entry) => entry.id === personId);
  if (!person) return { ok: false, error: 'Person no longer exists.' };
  if (githubHandle === undefined) {
    delete person.githubHandle;
    return { ok: true, value: next };
  }
  const normalized = githubHandle.trim().replace(/^@/, '').toLowerCase();
  if (!normalized || normalized.includes('--') || !/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/.test(normalized))
    return { ok: false, error: 'GitHub handle is invalid.' };
  if (people.some((entry) => entry.id !== personId && entry.githubHandle?.toLowerCase() === normalized))
    return { ok: false, error: `GitHub handle “@${normalized}” is already assigned to another person.` };
  person.githubHandle = normalized;
  return { ok: true, value: next };
}

export function setProjectGitHubConfig(project: WbsProject, config: ProjectGitHubConfig): Result<WbsProject> {
  const next = clone(project);
  next.github = structuredClone(config);
  return { ok: true, value: next };
}

export function clearProjectGitHubConfig(project: WbsProject): Result<WbsProject> {
  const next = clone(project);
  delete next.github;
  return { ok: true, value: next };
}

export function addGitHubIssueLink(project: WbsProject, id: string, ref: GitHubIssueReference): Result<WbsProject> {
  const next = clone(project);
  const item = findItem(next, id);
  if (!item) return { ok: false, error: 'Item no longer exists.' };
  const normalizedRepo = ref.repo.trim().toLowerCase();
  const existing = item.githubIssues ?? [];
  if (existing.some((entry) => entry.repo.toLowerCase() === normalizedRepo && entry.number === ref.number))
    return { ok: false, error: `GitHub issue ${normalizedRepo}#${ref.number} is already linked to this item.` };
  if (existing.length >= 20) return { ok: false, error: 'An item may link to at most 20 GitHub issues.' };
  item.githubIssues = [...existing, { repo: normalizedRepo, number: ref.number }];
  return { ok: true, value: next };
}

export function removeGitHubIssueLink(project: WbsProject, id: string, ref: GitHubIssueReference): Result<WbsProject> {
  const next = clone(project);
  const item = findItem(next, id);
  if (!item) return { ok: false, error: 'Item no longer exists.' };
  const normalizedRepo = ref.repo.trim().toLowerCase();
  const existing = item.githubIssues ?? [];
  const filtered = existing.filter(
    (entry) => !(entry.repo.toLowerCase() === normalizedRepo && entry.number === ref.number)
  );
  if (filtered.length === existing.length) return { ok: false, error: 'GitHub issue link no longer exists.' };
  if (filtered.length) item.githubIssues = filtered;
  else delete item.githubIssues;
  return { ok: true, value: next };
}

export function setItemAssignees(project: WbsProject, id: string, assigneeIds: string[]): Result<WbsProject> {
  if (assigneeIds.length > 20) return { ok: false, error: 'An item may have at most 20 assignees.' };
  if (new Set(assigneeIds).size !== assigneeIds.length) return { ok: false, error: 'Assignees must be unique.' };
  const known = new Set((project.people ?? []).map((person) => person.id));
  if (assigneeIds.some((assigneeId) => !known.has(assigneeId)))
    return { ok: false, error: 'Every assignee must be a person on this project.' };
  const next = clone(project);
  const item = findItem(next, id);
  if (!item) return { ok: false, error: 'Item no longer exists.' };
  item.assigneeIds = [...assigneeIds];
  return { ok: true, value: next };
}

export function insertSibling(project: WbsProject, id: string, item: WbsItem): Result<WbsProject> {
  const next = clone(project);
  const list = arrayFor(next, id);
  if (!list) return { ok: false, error: 'Item no longer exists.' };
  const index = list.findIndex((entry) => entry.id === id);
  if (index < 0) return { ok: false, error: 'Item no longer exists.' };
  list.splice(index + 1, 0, item);
  return { ok: true, value: next };
}

export function insertChild(project: WbsProject, id: string, item: WbsItem): Result<WbsProject> {
  const next = clone(project);
  const parent = findItem(next, id);
  if (!parent) return { ok: false, error: 'Item no longer exists.' };
  parent.children.push(item);
  return { ok: true, value: next };
}

export function moveItem(
  project: WbsProject,
  targetId: string,
  parentId: string | null,
  beforeId?: string
): Result<WbsProject> {
  const target = findItem(project, targetId);
  if (!target) return { ok: false, error: 'Item no longer exists.' };
  const subtreeIds = descendantIds(target);
  if (parentId !== null && subtreeIds.has(parentId))
    return { ok: false, error: 'An item cannot be moved beneath itself or one of its descendants.' };
  const destinationParent = parentId === null ? undefined : findItem(project, parentId);
  if (parentId !== null && !destinationParent) return { ok: false, error: 'Destination parent does not exist.' };
  const destination = destinationParent ? destinationParent.children : project.items;
  if (beforeId !== undefined) {
    if (subtreeIds.has(beforeId)) return { ok: false, error: 'The destination anchor cannot be in the moved subtree.' };
    if (!destination.some((entry) => entry.id === beforeId))
      return { ok: false, error: 'Destination anchor must be a child of the destination parent.' };
  }

  const next = clone(project);
  const source = arrayFor(next, targetId);
  if (!source) return { ok: false, error: 'Item no longer exists.' };
  const sourceIndex = source.findIndex((entry) => entry.id === targetId);
  if (sourceIndex < 0) return { ok: false, error: 'Item no longer exists.' };
  const [moved] = source.splice(sourceIndex, 1);
  const nextParent = parentId === null ? undefined : findItem(next, parentId);
  const nextDestination = nextParent ? nextParent.children : next.items;
  const anchorIndex = beforeId === undefined ? -1 : nextDestination.findIndex((entry) => entry.id === beforeId);
  if (beforeId !== undefined && anchorIndex < 0) return { ok: false, error: 'Destination anchor no longer exists.' };
  nextDestination.splice(anchorIndex < 0 ? nextDestination.length : anchorIndex, 0, moved);
  return { ok: true, value: next };
}

export function reorder(project: WbsProject, id: string, direction: -1 | 1): Result<WbsProject> {
  const next = clone(project);
  const list = arrayFor(next, id);
  if (!list) return { ok: false, error: 'Item no longer exists.' };
  const index = list.findIndex((item) => item.id === id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= list.length)
    return { ok: false, error: 'Already at the edge of its siblings.' };
  [list[index], list[target]] = [list[target], list[index]];
  return { ok: true, value: next };
}

export function indentItem(project: WbsProject, id: string): Result<WbsProject> {
  const next = clone(project);
  const siblings = arrayFor(next, id);
  if (!siblings) return { ok: false, error: 'Item no longer exists.' };
  const index = siblings.findIndex((item) => item.id === id);
  if (index <= 0) return { ok: false, error: 'An item needs a previous sibling to be indented.' };
  const [item] = siblings.splice(index, 1);
  siblings[index - 1].children.push(item);
  return { ok: true, value: next };
}

export function outdentItem(project: WbsProject, id: string): Result<WbsProject> {
  const next = clone(project);
  const parent = findParent(next, id);
  if (!parent) return { ok: false, error: 'A top-level item cannot be outdented.' };
  const index = parent.children.findIndex((item) => item.id === id);
  if (index < 0) return { ok: false, error: 'Item no longer exists.' };
  const [item] = parent.children.splice(index, 1);
  const parentSiblings = arrayFor(next, parent.id);
  if (!parentSiblings) return { ok: false, error: 'Parent no longer exists.' };
  const parentIndex = parentSiblings.findIndex((entry) => entry.id === parent.id);
  parentSiblings.splice(parentIndex + 1, 0, item);
  return { ok: true, value: next };
}

export function removeItem(project: WbsProject, id: string): Result<WbsProject> {
  const target = findItem(project, id);
  if (!target) return { ok: false, error: 'Item no longer exists.' };
  const removedIds = descendantIds(target);
  const blocking = allItems(project).find(
    (item) =>
      !removedIds.has(item.id) && item.dependencies.some((dependency) => removedIds.has(dependency.predecessorId))
  );
  if (blocking) return { ok: false, error: `Cannot delete this subtree because “${blocking.title}” depends on it.` };

  const next = clone(project);
  const list = arrayFor(next, id);
  if (!list) return { ok: false, error: 'Item no longer exists.' };
  const index = list.findIndex((item) => item.id === id);
  if (index < 0) return { ok: false, error: 'Item no longer exists.' };
  list.splice(index, 1);
  return { ok: true, value: next };
}
