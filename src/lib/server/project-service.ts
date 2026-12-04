import { createHash, randomUUID } from 'node:crypto';
import {
  type BatchCommandEntry,
  type BatchCommandResponse,
  type BatchCommandResult,
  type CommandResponse,
  type WbsCommand
} from '$lib/commands';
import { normalizeGitHubIssueRef } from '$lib/github';
import { normalizeJiraIssueKey } from '$lib/jira';
import type { CreateProjectRequest, CreateProjectResponse } from '$lib/project-management';
import {
  addGitHubIssueLink,
  clearItemDeadline,
  clearItemNotes,
  clearItemPercentComplete,
  clearProjectGitHubConfig,
  createPerson,
  deletePerson,
  editItem,
  editPerson,
  findItem,
  indentItem,
  insertChild,
  insertSibling,
  moveItem,
  outdentItem,
  removeGitHubIssueLink,
  removeItem,
  reorder,
  setItemAssignees,
  setItemDeadline,
  setItemNotes,
  setItemPercentComplete,
  setItemLabels,
  setPersonGitHubHandle,
  setProjectGitHubConfig,
  updateItemLabels,
  type Result,
  type WbsItem,
  type WbsProject
} from '$lib/wbs';
import { validateProject } from '$lib/validation';
import {
  isProjectFileName,
  listProjectFiles,
  repositoryForProject,
  type ProjectRepository,
  type RepositoryLoadOptions,
  type RepositoryError
} from './repository';

export type ProjectSnapshot = { project: WbsProject; revision: string; path: string };
export type ProjectLoadResult = { ok: true; snapshot: ProjectSnapshot } | { ok: false; error: RepositoryError };

function revisionOf(project: WbsProject): string {
  return `sha256:${createHash('sha256').update(JSON.stringify(project)).digest('hex')}`;
}

function item(command: Extract<WbsCommand, { title: string }>, id: string): WbsItem {
  return {
    id,
    title: command.title.trim(),
    durationDays: command.durationDays ?? 1,
    labels: [],
    dependencies: [],
    children: []
  };
}

function mutate(project: WbsProject, change: (next: WbsProject) => Result<WbsProject>): Result<WbsProject> {
  return change(structuredClone(project));
}

function validateResult(result: Result<WbsProject>): Result<WbsProject> {
  if (!result.ok) return result;
  const validation = validateProject(result.value);
  return validation.ok ? result : { ok: false, error: validation.errors.join(' ') };
}

interface AppliedCommand {
  project: WbsProject;
  affectedItemId?: string;
  createdItemId?: string;
}

function applyCommandDetailed(project: WbsProject, command: WbsCommand): Result<AppliedCommand> {
  let result: Result<WbsProject>;
  let createdItemId: string | undefined;
  switch (command.type) {
    case 'create-first':
      createdItemId = randomUUID();
      result = project.items.length
        ? { ok: false, error: 'The project already has a top-level item.' }
        : { ok: true, value: { ...structuredClone(project), items: [item(command, createdItemId)] } };
      break;
    case 'create-sibling':
      createdItemId = randomUUID();
      result = insertSibling(project, command.targetId, item(command, createdItemId));
      break;
    case 'create-child':
      createdItemId = randomUUID();
      result = insertChild(project, command.targetId, item(command, createdItemId));
      break;
    case 'edit-item':
      result = editItem(project, command.targetId, command.title, command.durationDays);
      break;
    case 'delete-subtree':
      result = removeItem(project, command.targetId);
      break;
    case 'move-up':
      result = reorder(project, command.targetId, -1);
      break;
    case 'move-down':
      result = reorder(project, command.targetId, 1);
      break;
    case 'indent':
      result = indentItem(project, command.targetId);
      break;
    case 'outdent':
      result = outdentItem(project, command.targetId);
      break;
    case 'move-item':
      result = moveItem(project, command.targetId, command.parentId, command.beforeId);
      break;
    case 'set-project-schedule':
      result = {
        ok: true,
        value: {
          ...structuredClone(project),
          schedule: {
            startDate: command.startDate,
            workingWeekdays: [...command.workingWeekdays],
            nonWorkingDates: [...new Set(command.nonWorkingDates)].sort()
          }
        }
      };
      break;
    case 'set-item-constraint':
      result = mutate(project, (next) => {
        const target = findItem(next, command.targetId);
        if (!target) return { ok: false, error: 'Item no longer exists.' };
        target.constraint = { type: 'start-no-earlier-than', date: command.date };
        return { ok: true, value: next };
      });
      break;
    case 'clear-item-constraint':
      result = mutate(project, (next) => {
        const target = findItem(next, command.targetId);
        if (!target) return { ok: false, error: 'Item no longer exists.' };
        delete target.constraint;
        return { ok: true, value: next };
      });
      break;
    case 'set-item-deadline':
      result = setItemDeadline(project, command.targetId, command.date);
      break;
    case 'clear-item-deadline':
      result = clearItemDeadline(project, command.targetId);
      break;
    case 'set-item-percent-complete':
      result = setItemPercentComplete(project, command.targetId, command.percentComplete);
      break;
    case 'clear-item-percent-complete':
      result = clearItemPercentComplete(project, command.targetId);
      break;
    case 'set-item-notes':
      result = setItemNotes(project, command.targetId, command.notes);
      break;
    case 'clear-item-notes':
      result = clearItemNotes(project, command.targetId);
      break;
    case 'set-item-labels':
      result = setItemLabels(project, command.targetId, command.labels);
      break;
    case 'bulk-update-labels':
      result = updateItemLabels(project, command.targetIds, command.action, command.label);
      break;
    case 'create-person':
      createdItemId = randomUUID();
      result = createPerson(project, createdItemId, command.name, command.assignToId);
      break;
    case 'edit-person':
      result = editPerson(project, command.personId, command.name);
      break;
    case 'delete-person':
      result = deletePerson(project, command.personId);
      break;
    case 'set-item-assignees':
      result = setItemAssignees(project, command.targetId, command.assigneeIds);
      break;
    case 'set-jira-link':
      result = mutate(project, (next) => {
        const target = findItem(next, command.targetId);
        if (!target) return { ok: false, error: 'Item no longer exists.' };
        const issueKey = normalizeJiraIssueKey(command.issueKey);
        if (!issueKey) return { ok: false, error: 'Jira issue key is invalid.' };
        target.jira = { issueKey };
        return { ok: true, value: next };
      });
      break;
    case 'clear-jira-link':
      result = mutate(project, (next) => {
        const target = findItem(next, command.targetId);
        if (!target) return { ok: false, error: 'Item no longer exists.' };
        delete target.jira;
        return { ok: true, value: next };
      });
      break;
    case 'set-github-config':
      result = setProjectGitHubConfig(project, {
        org: command.org,
        projectId: command.projectId,
        projectNumber: command.projectNumber,
        ...(command.projectTitle ? { projectTitle: command.projectTitle } : {}),
        trackingRepo: command.trackingRepo,
        ...(command.activeRepos?.length ? { activeRepos: command.activeRepos } : {}),
        fixVersionFieldId: command.fixVersionFieldId,
        ...(command.fixVersionFieldName ? { fixVersionFieldName: command.fixVersionFieldName } : {}),
        fixVersionFieldType: command.fixVersionFieldType,
        activeFixVersion: command.activeFixVersion,
        ...(command.activeStatusNames?.length ? { activeStatusNames: command.activeStatusNames } : {}),
        ...(command.doneStatusNames?.length ? { doneStatusNames: command.doneStatusNames } : {}),
        ...(command.defaultDwellThresholdHours !== undefined
          ? { defaultDwellThresholdHours: command.defaultDwellThresholdHours }
          : {}),
        ...(command.stageDwellThresholdsHours && Object.keys(command.stageDwellThresholdsHours).length
          ? { stageDwellThresholdsHours: command.stageDwellThresholdsHours }
          : {})
      });
      break;
    case 'clear-github-config':
      result = clearProjectGitHubConfig(project);
      break;
    case 'set-person-github-handle':
      result = setPersonGitHubHandle(project, command.personId, command.githubHandle ?? undefined);
      break;
    case 'add-github-issue-link': {
      const ref = normalizeGitHubIssueRef(command.issue, project.github?.trackingRepo);
      if (!ref) {
        result = {
          ok: false,
          error: 'Enter owner/repo#number, a GitHub issue URL, or configure a default tracking repo to use #number.'
        };
      } else {
        result = addGitHubIssueLink(project, command.targetId, ref);
      }
      break;
    }
    case 'remove-github-issue-link':
      result = removeGitHubIssueLink(project, command.targetId, { repo: command.repo, number: command.number });
      break;
    case 'add-dependency':
      result = mutate(project, (next) => {
        const target = findItem(next, command.targetId);
        if (!target) return { ok: false, error: 'Item no longer exists.' };
        if (target.dependencies.some((dependency) => dependency.predecessorId === command.predecessorId))
          return { ok: false, error: 'This predecessor is already linked to the item.' };
        target.dependencies.push({
          predecessorId: command.predecessorId,
          type: command.dependencyType,
          lagDays: command.lagDays
        });
        return { ok: true, value: next };
      });
      break;
    case 'remove-dependency':
      result = mutate(project, (next) => {
        const target = findItem(next, command.targetId);
        if (!target) return { ok: false, error: 'Item no longer exists.' };
        const index = target.dependencies.findIndex((dependency) => dependency.predecessorId === command.predecessorId);
        if (index < 0) return { ok: false, error: 'Dependency no longer exists.' };
        target.dependencies.splice(index, 1);
        return { ok: true, value: next };
      });
      break;
  }
  const validated = validateResult(result);
  if (!validated.ok) return validated;
  return {
    ok: true,
    value: {
      project: validated.value,
      affectedItemId: createdItemId ?? ('targetId' in command ? command.targetId : undefined),
      ...(createdItemId === undefined ? {} : { createdItemId })
    }
  };
}

export function applyCommand(project: WbsProject, command: WbsCommand): Result<WbsProject> {
  const applied = applyCommandDetailed(project, command);
  return applied.ok ? { ok: true, value: applied.value.project } : applied;
}

export async function listProjects(): Promise<string[]> {
  return listProjectFiles();
}

export async function loadProject(name: string, options: RepositoryLoadOptions = {}): Promise<ProjectLoadResult> {
  const available = await listProjectFiles();
  const repository = available.includes(name) ? repositoryForProject(name) : undefined;
  if (!repository) return { ok: false, error: { message: 'Project file does not exist.', path: name } };
  const loaded = await repository.load(options);
  return loaded.ok
    ? { ok: true, snapshot: { project: loaded.project, revision: revisionOf(loaded.project), path: loaded.path } }
    : loaded;
}

/** Create an independent document, remapping item IDs so cloned plans never share identity. */
export function buildProjectDocument(
  request: CreateProjectRequest,
  source?: WbsProject,
  createId: () => string = randomUUID,
  today = new Date().toISOString().slice(0, 10)
): WbsProject {
  if (request.operation === 'create') {
    return {
      $schema: 'urn:enzyme:schema:wbs:2',
      schemaVersion: 2,
      projectId: createId(),
      title: request.title,
      schedule: { startDate: today, workingWeekdays: [1, 2, 3, 4, 5], nonWorkingDates: [] },
      people: [],
      items: []
    };
  }
  if (!source) throw new Error('A source project is required to clone a project.');
  const idMap = new Map<string, string>();
  const assignIds = (items: WbsItem[]) =>
    items.forEach((entry) => {
      idMap.set(entry.id, createId());
      assignIds(entry.children);
    });
  assignIds(source.items);
  (source.people ?? []).forEach((person) => idMap.set(person.id, createId()));
  const mappedId = (id: string): string => {
    const mapped = idMap.get(id);
    if (!mapped) throw new Error(`Could not remap item identity ${id}.`);
    return mapped;
  };
  const copyItems = (items: WbsItem[]): WbsItem[] =>
    items.map((entry) => ({
      ...structuredClone(entry),
      id: mappedId(entry.id),
      dependencies: entry.dependencies.map((dependency) => ({
        ...dependency,
        predecessorId: mappedId(dependency.predecessorId)
      })),
      ...(entry.assigneeIds ? { assigneeIds: entry.assigneeIds.map(mappedId) } : {}),
      children: copyItems(entry.children)
    }));
  return {
    ...structuredClone(source),
    projectId: createId(),
    title: request.title,
    people: (source.people ?? []).map((person) => ({ ...person, id: mappedId(person.id) })),
    items: copyItems(source.items)
  };
}

export async function createProject(request: CreateProjectRequest): Promise<CreateProjectResponse> {
  if (!isProjectFileName(request.filename)) {
    return {
      ok: false,
      error: { message: 'Use a safe .json filename containing letters, numbers, dots, dashes, or underscores.' }
    };
  }
  let source: WbsProject | undefined;
  if (request.operation === 'clone') {
    const loaded = await loadProject(request.sourceProject);
    if (!loaded.ok) return { ok: false, error: { message: loaded.error.message, details: loaded.error.details } };
    source = loaded.snapshot.project;
  }
  const repository = repositoryForProject(request.filename);
  if (!repository) return { ok: false, error: { message: 'Project repository is unavailable.' } };
  const created = await repository.create(buildProjectDocument(request, source));
  return created.ok
    ? { ok: true, project: request.filename }
    : { ok: false, error: { message: created.error.message, details: created.error.details } };
}

interface TransactionStart {
  project: WbsProject;
  repository: ProjectRepository;
}

export interface CommandServiceDependencies {
  load(name: string): Promise<ProjectLoadResult>;
  repository(name: string): ProjectRepository | undefined;
}

const defaultCommandServiceDependencies: CommandServiceDependencies = {
  load: loadProject,
  repository: repositoryForProject
};

type TransactionStartResult =
  | { ok: true; value: TransactionStart }
  | { ok: false; error: Extract<CommandResponse, { ok: false }>['error'] };

async function startTransaction(
  dependencies: CommandServiceDependencies,
  name: string,
  expectedRevision: string
): Promise<TransactionStartResult> {
  const loaded = await dependencies.load(name);
  if (!loaded.ok)
    return {
      ok: false,
      error: { code: 'project-not-found', message: loaded.error.message, details: loaded.error.details }
    };
  if (loaded.snapshot.revision !== expectedRevision)
    return {
      ok: false,
      error: {
        code: 'revision-conflict',
        message: 'The project changed after it was loaded.',
        currentRevision: loaded.snapshot.revision
      }
    };
  const repository = dependencies.repository(name);
  if (!repository)
    return { ok: false, error: { code: 'persistence-failed', message: 'Project repository is unavailable.' } };
  return { ok: true, value: { project: loaded.snapshot.project, repository } };
}

async function executeNow(
  dependencies: CommandServiceDependencies,
  name: string,
  expectedRevision: string,
  command: WbsCommand
): Promise<CommandResponse> {
  const transaction = await startTransaction(dependencies, name, expectedRevision);
  if (!transaction.ok) return transaction;
  const applied = applyCommandDetailed(transaction.value.project, command);
  if (!applied.ok) return { ok: false, error: { code: 'operation-rejected', message: applied.error } };
  const saved = await transaction.value.repository.save(applied.value.project);
  if (!saved.ok)
    return {
      ok: false,
      error: { code: 'persistence-failed', message: saved.error.message, details: saved.error.details }
    };
  return {
    ok: true,
    project: applied.value.project,
    revision: revisionOf(applied.value.project),
    affectedItemId: applied.value.affectedItemId
  };
}

type ResolvedCommand = { ok: true; command: WbsCommand } | { ok: false; reference: string; field: string };
function resolveReference(
  field: string,
  value: string,
  symbols: Map<string, string>
): { ok: true; value: string } | { ok: false; reference: string; field: string } {
  if (!value.startsWith('$')) return { ok: true, value };
  const resolved = symbols.get(value.slice(1));
  return resolved ? { ok: true, value: resolved } : { ok: false, reference: value, field };
}
function resolveCommand(command: WbsCommand, symbols: Map<string, string>): ResolvedCommand {
  const target = 'targetId' in command ? resolveReference('targetId', command.targetId, symbols) : undefined;
  if (target && !target.ok) return target;
  switch (command.type) {
    case 'create-first':
    case 'set-project-schedule':
    case 'bulk-update-labels':
    case 'set-github-config':
    case 'clear-github-config':
      return { ok: true, command };
    case 'create-person': {
      if (!command.assignToId) return { ok: true, command };
      const assigned = resolveReference('assignToId', command.assignToId, symbols);
      if (!assigned.ok) return assigned;
      return { ok: true, command: { ...command, assignToId: assigned.value } };
    }
    case 'edit-person':
    case 'delete-person':
    case 'set-person-github-handle': {
      const person = resolveReference('personId', command.personId, symbols);
      if (!person.ok) return person;
      return { ok: true, command: { ...command, personId: person.value } };
    }
    case 'move-item': {
      const parent =
        command.parentId === null
          ? { ok: true as const, value: null }
          : resolveReference('parentId', command.parentId, symbols);
      if (!parent.ok) return parent;
      const before =
        command.beforeId === undefined ? undefined : resolveReference('beforeId', command.beforeId, symbols);
      if (before && !before.ok) return before;
      if (!target?.ok) return { ok: false, reference: command.targetId, field: 'targetId' };
      return {
        ok: true,
        command: {
          ...command,
          targetId: target.value,
          parentId: parent.value,
          ...(before === undefined ? {} : { beforeId: before.value })
        }
      };
    }
    case 'set-item-assignees': {
      if (!target?.ok) return { ok: false, reference: command.targetId, field: 'targetId' };
      const assigneeIds: string[] = [];
      for (const assigneeId of command.assigneeIds) {
        const resolved = resolveReference('assigneeIds', assigneeId, symbols);
        if (!resolved.ok) return resolved;
        assigneeIds.push(resolved.value);
      }
      return { ok: true, command: { ...command, targetId: target.value, assigneeIds } };
    }
    case 'add-dependency':
    case 'remove-dependency': {
      const predecessor = resolveReference('predecessorId', command.predecessorId, symbols);
      if (!predecessor.ok) return predecessor;
      if (!target?.ok) return { ok: false, reference: command.targetId, field: 'targetId' };
      return { ok: true, command: { ...command, targetId: target.value, predecessorId: predecessor.value } };
    }
    default:
      if (!target?.ok)
        return { ok: false, reference: 'targetId' in command ? command.targetId : '', field: 'targetId' };
      return { ok: true, command: { ...command, targetId: target.value } };
  }
}

async function executeBatchNow(
  dependencies: CommandServiceDependencies,
  name: string,
  expectedRevision: string,
  entries: BatchCommandEntry[]
): Promise<BatchCommandResponse> {
  const transaction = await startTransaction(dependencies, name, expectedRevision);
  if (!transaction.ok) return transaction;
  let working = transaction.value.project;
  const symbols = new Map<string, string>();
  const results: BatchCommandResult[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const resolved = resolveCommand(entry.command, symbols);
    if (!resolved.ok)
      return {
        ok: false,
        error: {
          code: 'operation-rejected',
          message: `Symbolic reference ${resolved.reference} is not available.`,
          index,
          field: resolved.field,
          reference: resolved.reference
        }
      };
    const applied = applyCommandDetailed(working, resolved.command);
    if (!applied.ok) return { ok: false, error: { code: 'operation-rejected', message: applied.error, index } };
    if (entry.as) {
      if (!applied.value.createdItemId)
        return {
          ok: false,
          error: { code: 'operation-rejected', message: 'The aliased command did not create an item.', index }
        };
      symbols.set(entry.as, applied.value.createdItemId);
    }
    working = applied.value.project;
    results.push({
      index,
      affectedItemId: applied.value.affectedItemId,
      ...(applied.value.createdItemId === undefined ? {} : { createdItemId: applied.value.createdItemId })
    });
  }
  const saved = await transaction.value.repository.save(working);
  if (!saved.ok)
    return {
      ok: false,
      error: { code: 'persistence-failed', message: saved.error.message, details: saved.error.details }
    };
  return { ok: true, project: working, revision: revisionOf(working), results };
}

export function createCommandService(dependencies: CommandServiceDependencies = defaultCommandServiceDependencies) {
  const queues = new Map<string, Promise<void>>();
  const queued = <T>(name: string, operation: () => Promise<T>): Promise<T> => {
    const previous = queues.get(name) ?? Promise.resolve();
    const result = previous.then(operation);
    queues.set(
      name,
      result.then(
        () => undefined,
        () => undefined
      )
    );
    return result;
  };
  return {
    executeCommand(name: string, expectedRevision: string, command: WbsCommand): Promise<CommandResponse> {
      return queued(name, () => executeNow(dependencies, name, expectedRevision, command));
    },
    executeBatchCommand(
      name: string,
      expectedRevision: string,
      entries: BatchCommandEntry[]
    ): Promise<BatchCommandResponse> {
      return queued(name, () => executeBatchNow(dependencies, name, expectedRevision, entries));
    }
  };
}

const commandService = createCommandService();
export const executeCommand: ReturnType<typeof createCommandService>['executeCommand'] = (...args) =>
  commandService.executeCommand(...args);
export const executeBatchCommand: ReturnType<typeof createCommandService>['executeBatchCommand'] = (...args) =>
  commandService.executeBatchCommand(...args);
