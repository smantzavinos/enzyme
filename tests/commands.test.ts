import { createHash } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import rawSeed from '../data/example-project.json';
import {
  MAX_BATCH_COMMANDS,
  parseBatchCommandRequest,
  parseCommandRequest,
  WBS_COMMAND_CATALOG,
  WBS_COMMAND_DESCRIPTORS,
  WBS_COMMAND_TYPES
} from '../src/lib/commands';
import { parseCreateProjectRequest } from '../src/lib/project-management';
import {
  applyCommand,
  buildProjectDocument,
  createCommandService,
  executeBatchCommand,
  loadProject,
  type CommandServiceDependencies
} from '../src/lib/server/project-service';
import type { ProjectRepository } from '../src/lib/server/repository';
import { validateProject } from '../src/lib/validation';
import { moveItem, type WbsProject } from '../src/lib/wbs';

function project(): WbsProject {
  const validation = validateProject(structuredClone(rawSeed));
  if (!validation.ok) throw new Error(validation.errors.join('; '));
  return validation.value;
}

describe('project management contract', () => {
  it('validates exact create and clone request shapes', () => {
    expect(parseCreateProjectRequest({ operation: 'create', filename: 'next.json', title: 'Next' }).ok).toBe(true);
    expect(
      parseCreateProjectRequest({
        operation: 'clone',
        filename: 'copy.json',
        title: 'Copy',
        sourceProject: 'project.json'
      }).ok
    ).toBe(true);
    expect(
      parseCreateProjectRequest({ operation: 'create', filename: 'next.json', title: 'Next', extra: true }).ok
    ).toBe(false);
    expect(parseCreateProjectRequest({ operation: 'clone', filename: 'copy.json', title: 'Copy' }).ok).toBe(false);
    expect(parseCreateProjectRequest({ operation: 'create', filename: '../escape.json', title: 'Escape' }).ok).toBe(
      false
    );
  });

  it('builds blank projects and remaps every identity in clones', () => {
    let index = 0;
    const createId = () => `00000000-0000-4000-8000-${String(++index).padStart(12, '0')}`;
    const blank = buildProjectDocument(
      { operation: 'create', filename: 'blank.json', title: 'Blank' },
      undefined,
      createId,
      '2026-09-01'
    );
    expect(blank).toMatchObject({ title: 'Blank', items: [], schedule: { startDate: '2026-09-01' } });

    const source = project();
    const clone = buildProjectDocument(
      { operation: 'clone', filename: 'copy.json', title: 'Independent copy', sourceProject: 'project.json' },
      source,
      createId
    );
    expect(clone.title).toBe('Independent copy');
    expect(clone.projectId).not.toBe(source.projectId);
    const sourceIds = new Set(source.items.flatMap((item) => [item.id, ...item.children.map((child) => child.id)]));
    const clonedIds = clone.items.flatMap((item) => [item.id, ...item.children.map((child) => child.id)]);
    expect(clonedIds.every((id) => !sourceIds.has(id))).toBe(true);
    const sourceDependency = source.items.flatMap((item) => item.dependencies).at(0);
    const cloneDependency = clone.items.flatMap((item) => item.dependencies).at(0);
    if (sourceDependency && cloneDependency)
      expect(cloneDependency.predecessorId).not.toBe(sourceDependency.predecessorId);
    expect(validateProject(clone).ok).toBe(true);
  });
});

describe('WBS command contract', () => {
  it('accepts typed command envelopes and rejects unknown fields', () => {
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: { type: 'move-down', targetId: rawSeed.items[0].id }
      }).ok
    ).toBe(true);
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: { type: 'move-down', targetId: rawSeed.items[0].id, surprise: true }
      }).ok
    ).toBe(false);
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: { type: 'create-child', targetId: rawSeed.items[0].id, title: ' ' }
      }).ok
    ).toBe(false);
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: {
          type: 'add-dependency',
          targetId: rawSeed.items[1].id,
          predecessorId: rawSeed.items[0].id,
          dependencyType: 'finish-to-start',
          lagDays: -1
        }
      }).ok
    ).toBe(false);
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: { type: 'set-item-labels', targetId: rawSeed.items[0].id, labels: ['Release', 'release'] }
      }).ok
    ).toBe(false);
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: { type: 'bulk-update-labels', targetIds: [rawSeed.items[0].id], action: 'add', label: 'release' }
      }).ok
    ).toBe(true);
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: { type: 'bulk-update-labels', targetIds: [rawSeed.items[0].id], action: 'remove', label: 'release' }
      }).ok
    ).toBe(true);
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: { type: 'bulk-update-labels', targetIds: [rawSeed.items[0].id], action: 'clear' }
      }).ok
    ).toBe(true);
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: { type: 'bulk-update-labels', targetIds: [], action: 'clear' }
      }).ok
    ).toBe(false);
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: {
          type: 'bulk-update-labels',
          targetIds: [rawSeed.items[0].id, rawSeed.items[0].id],
          action: 'clear'
        }
      }).ok
    ).toBe(false);
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: { type: 'bulk-update-labels', targetIds: [rawSeed.items[0].id], action: 'replace', label: 'x' }
      }).ok
    ).toBe(false);
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: { type: 'bulk-update-labels', targetIds: [rawSeed.items[0].id], action: 'remove' }
      }).ok
    ).toBe(false);
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: { type: 'bulk-update-labels', targetIds: [rawSeed.items[0].id], action: 'clear', label: 'x' }
      }).ok
    ).toBe(false);
    for (const label of [' ', 'x'.repeat(41)])
      expect(
        parseCommandRequest({
          expectedRevision: 'sha256:test',
          command: { type: 'bulk-update-labels', targetIds: [rawSeed.items[0].id], action: 'add', label }
        }).ok
      ).toBe(false);
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: { type: 'set-jira-link', targetId: rawSeed.items[0].id, issueKey: 'not an issue' }
      }).ok
    ).toBe(false);
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: {
          type: 'set-project-schedule',
          startDate: '2026-02-30',
          workingWeekdays: [1, 2, 3, 4, 5],
          nonWorkingDates: []
        }
      }).ok
    ).toBe(false);
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: { type: 'set-item-deadline', targetId: rawSeed.items[0].id, date: '2026-02-30' }
      }).ok
    ).toBe(false);
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: { type: 'set-item-deadline', targetId: rawSeed.items[0].id, date: '2026-08-14' }
      }).ok
    ).toBe(true);
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: { type: 'set-item-percent-complete', targetId: rawSeed.items[0].id, percentComplete: 101 }
      }).ok
    ).toBe(false);
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: { type: 'set-item-percent-complete', targetId: rawSeed.items[0].id, percentComplete: 40 }
      }).ok
    ).toBe(true);
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: { type: 'set-item-notes', targetId: rawSeed.items[0].id, notes: '   ' }
      }).ok
    ).toBe(false);
    expect(
      parseCommandRequest({
        expectedRevision: 'sha256:test',
        command: { type: 'set-item-notes', targetId: rawSeed.items[0].id, notes: 'Clarify acceptance.' }
      }).ok
    ).toBe(true);
    const invalidPersistedDeadline = project();
    invalidPersistedDeadline.items[0].deadline = '2026-02-30';
    expect(validateProject(invalidPersistedDeadline).ok).toBe(false);
    // Omitting the optional v2 field remains valid for existing v2 project files.
    expect(validateProject(rawSeed).ok).toBe(true);
  });

  it('applies create, calendar, constraint, deadline, and dependency commands', () => {
    const created = applyCommand(project(), {
      type: 'create-child',
      targetId: rawSeed.items[1].id,
      title: 'Agent task',
      durationDays: 0.5
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.value.items[1].children.at(-1)).toMatchObject({
      title: 'Agent task',
      durationDays: 0.5,
      dependencies: [],
      children: []
    });

    const constrained = applyCommand(created.value, {
      type: 'set-item-constraint',
      targetId: rawSeed.items[1].id,
      date: '2026-08-12'
    });
    expect(constrained.ok).toBe(true);
    if (!constrained.ok) return;
    expect(constrained.value.items[1].constraint?.date).toBe('2026-08-12');

    const withDeadline = applyCommand(constrained.value, {
      type: 'set-item-deadline',
      targetId: rawSeed.items[1].id,
      date: '2026-08-14'
    });
    expect(withDeadline.ok).toBe(true);
    if (!withDeadline.ok) return;
    expect(withDeadline.value.items[1].deadline).toBe('2026-08-14');
    const withoutDeadline = applyCommand(withDeadline.value, {
      type: 'clear-item-deadline',
      targetId: rawSeed.items[1].id
    });
    expect(withoutDeadline.ok).toBe(true);
    if (!withoutDeadline.ok) return;
    expect(withoutDeadline.value.items[1].deadline).toBeUndefined();

    const withProgress = applyCommand(withoutDeadline.value, {
      type: 'set-item-percent-complete',
      targetId: rawSeed.items[1].id,
      percentComplete: 40
    });
    expect(withProgress.ok).toBe(true);
    if (!withProgress.ok) return;
    expect(withProgress.value.items[1].percentComplete).toBe(40);
    const withoutProgress = applyCommand(withProgress.value, {
      type: 'clear-item-percent-complete',
      targetId: rawSeed.items[1].id
    });
    expect(withoutProgress.ok).toBe(true);
    if (!withoutProgress.ok) return;
    expect(withoutProgress.value.items[1].percentComplete).toBeUndefined();

    const withNotes = applyCommand(withoutProgress.value, {
      type: 'set-item-notes',
      targetId: rawSeed.items[1].id,
      notes: '  Ship the first slice.  '
    });
    expect(withNotes.ok).toBe(true);
    if (!withNotes.ok) return;
    expect(withNotes.value.items[1].notes).toBe('Ship the first slice.');
    const withoutNotes = applyCommand(withNotes.value, {
      type: 'clear-item-notes',
      targetId: rawSeed.items[1].id
    });
    expect(withoutNotes.ok).toBe(true);
    if (!withoutNotes.ok) return;
    expect(withoutNotes.value.items[1].notes).toBeUndefined();

    const labeled = applyCommand(withoutNotes.value, {
      type: 'set-item-labels',
      targetId: rawSeed.items[1].id,
      labels: ['release', 'backend']
    });
    expect(labeled.ok).toBe(true);
    if (!labeled.ok) return;
    expect(labeled.value.items[1].labels).toEqual(['release', 'backend']);

    const bulkLabeled = applyCommand(labeled.value, {
      type: 'bulk-update-labels',
      targetIds: [rawSeed.items[0].id, rawSeed.items[1].id],
      action: 'add',
      label: 'bulk'
    });
    expect(bulkLabeled.ok).toBe(true);
    if (!bulkLabeled.ok) return;
    expect(bulkLabeled.value.items.map((item) => item.labels)).toEqual([['bulk'], ['release', 'backend', 'bulk']]);

    const linked = applyCommand(bulkLabeled.value, {
      type: 'set-jira-link',
      targetId: rawSeed.items[1].id,
      issueKey: 'https://jira.example.com/browse/proj-123'
    });
    expect(linked.ok).toBe(true);
    if (!linked.ok) return;
    expect(linked.value.items[1].jira).toEqual({ issueKey: 'PROJ-123' });
    const unlinked = applyCommand(linked.value, { type: 'clear-jira-link', targetId: rawSeed.items[1].id });
    expect(unlinked.ok).toBe(true);
    if (!unlinked.ok) return;
    expect(unlinked.value.items[1].jira).toBeUndefined();

    const calendar = applyCommand(labeled.value, {
      type: 'set-project-schedule',
      startDate: '2026-08-04',
      workingWeekdays: [1, 2, 3, 4, 5],
      nonWorkingDates: ['2026-08-10']
    });
    expect(calendar.ok && calendar.value.schedule.startDate).toBe('2026-08-04');
  });

  it('rejects duplicate and cyclic dependencies without changing the project', () => {
    const original = project();
    expect(
      applyCommand(original, {
        type: 'add-dependency',
        targetId: original.items[1].id,
        predecessorId: original.items[0].id,
        dependencyType: 'start-to-start',
        lagDays: 0
      })
    ).toEqual({ ok: false, error: 'This predecessor is already linked to the item.' });

    const cyclic = applyCommand(original, {
      type: 'add-dependency',
      targetId: original.items[0].id,
      predecessorId: original.items[1].id,
      dependencyType: 'finish-to-start',
      lagDays: 0
    });
    expect(cyclic.ok).toBe(false);
    if (!cyclic.ok) expect(cyclic.error).toContain('cycle');
    expect(original).toEqual(project());
  });

  it('creates people, assigns them to groups or leaves, and rejects unknown assignees', () => {
    const original = project();
    const created = applyCommand(original, {
      type: 'create-person',
      name: 'Ada Lovelace',
      assignToId: original.items[0].id
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const personId = created.value.people?.[0]?.id;
    expect(personId).toBeTruthy();
    if (!personId) return;
    expect(created.value.items[0].assigneeIds).toEqual([personId]);
    const leaf = applyCommand(created.value, {
      type: 'set-item-assignees',
      targetId: created.value.items[1].id,
      assigneeIds: [personId]
    });
    expect(leaf.ok).toBe(true);
    if (!leaf.ok) return;
    expect(leaf.value.items[1].assigneeIds).toEqual([personId]);
    expect(
      applyCommand(original, { type: 'set-item-assignees', targetId: original.items[0].id, assigneeIds: [personId] }).ok
    ).toBe(false);
    expect(applyCommand(created.value, { type: 'create-person', name: 'ada lovelace' }).ok).toBe(false);
  });

  it('rejects domain-invalid movement commands', () => {
    const original = project();
    const result = applyCommand(original, { type: 'outdent', targetId: original.items[0].id });
    expect(result).toEqual({ ok: false, error: 'A top-level item cannot be outdented.' });
  });

  it('uses one descriptor authority for parser, catalog, and reference data', () => {
    expect(new Set(WBS_COMMAND_TYPES).size).toBe(WBS_COMMAND_TYPES.length);
    expect(WBS_COMMAND_CATALOG.schemaVersion).toBe(1);
    expect(WBS_COMMAND_CATALOG.commands).toEqual(WBS_COMMAND_DESCRIPTORS);
    for (const descriptor of WBS_COMMAND_DESCRIPTORS)
      expect(parseCommandRequest({ expectedRevision: 'sha256:test', command: descriptor.example }).ok).toBe(true);
    const move = WBS_COMMAND_CATALOG.commands.find(({ type }) => type === 'move-item');
    expect(move?.fields.find(({ name }) => name === 'parentId')).toMatchObject({
      required: true,
      nullable: true,
      id: true,
      trim: true,
      minLength: 1
    });
    expect(
      WBS_COMMAND_CATALOG.commands
        .find(({ type }) => type === 'edit-item')
        ?.fields.find(({ name }) => name === 'durationDays')
    ).toMatchObject({ type: 'number', minimum: 0, finite: true });
    const bulkLabels = WBS_COMMAND_CATALOG.commands.find(({ type }) => type === 'bulk-update-labels');
    expect(bulkLabels?.fields.find(({ name }) => name === 'targetIds')).toMatchObject({
      minItems: 1,
      uniqueItems: true
    });
    expect(bulkLabels?.fields.find(({ name }) => name === 'label')).toMatchObject({
      maxLength: 40,
      requiredWhen: { field: 'action', values: ['add', 'remove'] },
      forbiddenWhen: { field: 'action', values: ['clear'] }
    });
    const deadline = WBS_COMMAND_CATALOG.commands.find(({ type }) => type === 'set-item-deadline');
    expect(deadline?.fields.find(({ name }) => name === 'date')).toMatchObject({
      required: true,
      type: 'string',
      trim: true,
      minLength: 1,
      format: 'iso-date'
    });
    const percent = WBS_COMMAND_CATALOG.commands.find(({ type }) => type === 'set-item-percent-complete');
    expect(percent?.fields.find(({ name }) => name === 'percentComplete')).toMatchObject({
      required: true,
      type: 'number',
      minimum: 0,
      maximum: 100,
      finite: true
    });
    const notes = WBS_COMMAND_CATALOG.commands.find(({ type }) => type === 'set-item-notes');
    expect(notes?.fields.find(({ name }) => name === 'notes')).toMatchObject({
      required: true,
      type: 'string',
      trim: true,
      minLength: 1,
      maxLength: 4000
    });
    const schedule = WBS_COMMAND_CATALOG.commands.find(({ type }) => type === 'set-project-schedule');
    expect(schedule?.fields.find(({ name }) => name === 'workingWeekdays')).toMatchObject({
      type: 'array',
      minItems: 1,
      uniqueItems: true,
      items: { type: 'integer', minimum: 0, maximum: 6 }
    });
    const labels = WBS_COMMAND_CATALOG.commands
      .find(({ type }) => type === 'set-item-labels')
      ?.fields.find(({ name }) => name === 'labels');
    expect(labels).toMatchObject({
      type: 'array',
      maxItems: 20,
      uniqueItems: true,
      uniqueBy: 'trim-lowercase',
      items: { type: 'string', trim: true, minLength: 1, maxLength: 40 }
    });
  });

  it('strictly parses bounded batches, fields, aliases, and symbolic IDs', () => {
    const valid = parseBatchCommandRequest({
      expectedRevision: 'sha256:test',
      commands: [
        { as: 'parent', command: { type: 'create-child', targetId: 'existing', title: 'Parent' } },
        { as: 'child', command: { type: 'create-child', targetId: '$parent', title: 'Child' } },
        { command: { type: 'move-item', targetId: '$child', parentId: null, beforeId: 'existing' } }
      ]
    });
    expect(valid.ok).toBe(true);
    expect(parseBatchCommandRequest({ expectedRevision: 'x', commands: [] })).toMatchObject({
      ok: false,
      field: 'commands'
    });
    expect(parseBatchCommandRequest({ expectedRevision: 'x', commands: [], extra: true })).toMatchObject({
      ok: false,
      field: 'extra'
    });
    expect(
      parseBatchCommandRequest({
        expectedRevision: 'x',
        commands: Array.from({ length: MAX_BATCH_COMMANDS + 1 }, () => ({
          command: { type: 'move-up', targetId: 'x' }
        }))
      }).ok
    ).toBe(false);
    expect(
      parseBatchCommandRequest({
        expectedRevision: 'x',
        commands: [{ as: 'bad name', command: { type: 'create-first', title: 'x' } }]
      })
    ).toMatchObject({ ok: false, index: 0, field: 'as' });
    expect(
      parseBatchCommandRequest({
        expectedRevision: 'x',
        commands: [
          { as: 'same', command: { type: 'create-first', title: 'x' } },
          { as: 'same', command: { type: 'create-child', targetId: '$same', title: 'y' } }
        ]
      })
    ).toMatchObject({ ok: false, index: 1, field: 'as' });
    expect(
      parseBatchCommandRequest({
        expectedRevision: 'x',
        commands: [{ command: { type: 'move-up', targetId: 'x', mystery: true } }]
      })
    ).toMatchObject({ ok: false, index: 0, field: 'mystery' });
    expect(
      parseBatchCommandRequest({
        expectedRevision: 'x',
        commands: [{ command: { type: 'move-up', targetId: '' } }]
      })
    ).toMatchObject({ ok: false, index: 0, field: 'targetId' });
    expect(
      parseBatchCommandRequest({
        expectedRevision: 'x',
        commands: [{ as: 'move', command: { type: 'move-up', targetId: 'x' } }]
      }).ok
    ).toBe(false);
    expect(
      parseBatchCommandRequest({
        expectedRevision: 'x',
        commands: [{ command: { type: 'move-up', targetId: '$bad!' } }]
      })
    ).toMatchObject({ ok: false, index: 0, field: 'targetId' });
    expect(
      parseBatchCommandRequest({
        expectedRevision: 'x',
        commands: [{ command: { type: 'move-up', targetId: '$literal' } }]
      }).ok
    ).toBe(true);
  });
});

describe('atomic move-item', () => {
  const movable = (): WbsProject => ({
    $schema: 'urn:enzyme:schema:wbs:2',
    schemaVersion: 2,
    projectId: 'p',
    title: 'P',
    schedule: { startDate: '2026-01-01', workingWeekdays: [1, 2, 3, 4, 5], nonWorkingDates: [] },
    items: [
      {
        id: 'a',
        title: 'A',
        durationDays: 1,
        labels: ['keep'],
        jira: { issueKey: 'ABC-1' },
        dependencies: [],
        constraint: { type: 'start-no-earlier-than', date: '2026-01-02' },
        children: [{ id: 'child', title: 'Child', durationDays: 2, dependencies: [], children: [] }]
      },
      { id: 'b', title: 'B', durationDays: 1, dependencies: [], children: [] },
      { id: 'c', title: 'C', durationDays: 1, dependencies: [], children: [] }
    ]
  });

  it('moves the complete subtree immutably across levels and before anchors', () => {
    const original = movable();
    const nested = moveItem(original, 'a', 'b');
    expect(nested.ok).toBe(true);
    if (!nested.ok) return;
    expect(nested.value.items.map(({ id }) => id)).toEqual(['b', 'c']);
    expect(nested.value.items[0].children[0]).toEqual(original.items[0]);
    expect(original.items.map(({ id }) => id)).toEqual(['a', 'b', 'c']);
    const rooted = moveItem(nested.value, 'a', null, 'c');
    expect(rooted.ok && rooted.value.items.map(({ id }) => id)).toEqual(['b', 'a', 'c']);
  });

  it('rejects invalid parents, descendants, and destination anchors', () => {
    const original = movable();
    expect(moveItem(original, 'missing', null).ok).toBe(false);
    expect(moveItem(original, 'a', 'missing').ok).toBe(false);
    expect(moveItem(original, 'a', 'child').ok).toBe(false);
    expect(moveItem(original, 'a', null, 'child').ok).toBe(false);
    expect(moveItem(original, 'a', 'b', 'c').ok).toBe(false);
  });
});

function revisionOf(value: WbsProject): string {
  return `sha256:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`;
}

function memoryCommandDependencies(
  options: { failSave?: boolean; delaySave?: Promise<void>; initial?: WbsProject } = {}
) {
  let stored = structuredClone(options.initial ?? project());
  let revision = revisionOf(stored);
  const load = vi.fn(async () => ({
    ok: true as const,
    snapshot: { project: structuredClone(stored), revision, path: 'memory.json' }
  }));
  const save = vi.fn(async (input: unknown) => {
    if (options.delaySave) await options.delaySave;
    if (options.failSave)
      return {
        ok: false as const,
        error: { message: 'forced safe replacement failure', path: 'memory.json' }
      };
    const validated = validateProject(input);
    if (!validated.ok)
      return { ok: false as const, error: { message: 'invalid', details: validated.errors, path: 'memory.json' } };
    stored = structuredClone(validated.value);
    revision = revisionOf(stored);
    return { ok: true as const };
  });
  const repository: ProjectRepository = {
    path: 'memory.json',
    load: async () => ({ ok: true, project: structuredClone(stored), path: 'memory.json' }),
    create: async () => ({ ok: false, error: { message: 'not supported', path: 'memory.json' } }),
    save
  };
  const dependencies: CommandServiceDependencies = { load, repository: () => repository };
  return { dependencies, load, save, stored: () => structuredClone(stored), revision: () => revision };
}

describe('atomic bulk label service', () => {
  it('persists add, remove, and clear as one authoritative command and rejects stale revisions', async () => {
    const memory = memoryCommandDependencies();
    const service = createCommandService(memory.dependencies);
    const targetIds = [memory.stored().items[0].id, memory.stored().items[1].id];
    const staleRevision = memory.revision();
    const added = await service.executeCommand('memory.json', staleRevision, {
      type: 'bulk-update-labels',
      targetIds,
      action: 'add',
      label: 'release'
    });
    expect(added.ok).toBe(true);
    expect(memory.load).toHaveBeenCalledTimes(1);
    expect(memory.save).toHaveBeenCalledTimes(1);
    expect(memory.stored().items.map(({ labels }) => labels)).toEqual([['release'], ['release']]);

    const stale = await service.executeCommand('memory.json', staleRevision, {
      type: 'bulk-update-labels',
      targetIds,
      action: 'clear'
    });
    expect(stale).toMatchObject({ ok: false, error: { code: 'revision-conflict' } });
    expect(memory.save).toHaveBeenCalledTimes(1);
    expect(memory.stored().items.map(({ labels }) => labels)).toEqual([['release'], ['release']]);

    const removed = await service.executeCommand('memory.json', memory.revision(), {
      type: 'bulk-update-labels',
      targetIds,
      action: 'remove',
      label: 'RELEASE'
    });
    expect(removed.ok).toBe(true);
    const restored = await service.executeCommand('memory.json', memory.revision(), {
      type: 'bulk-update-labels',
      targetIds,
      action: 'add',
      label: 'other'
    });
    expect(restored.ok).toBe(true);
    const cleared = await service.executeCommand('memory.json', memory.revision(), {
      type: 'bulk-update-labels',
      targetIds,
      action: 'clear'
    });
    expect(cleared.ok).toBe(true);
    expect(memory.stored().items.map(({ labels }) => labels)).toEqual([[], []]);
  });

  it('preflights every target and saves nothing when one item is at label capacity', async () => {
    const initial = project();
    initial.items[1].labels = Array.from({ length: 20 }, (_, index) => `label-${index}`);
    const before = structuredClone(initial);
    const memory = memoryCommandDependencies({ initial });
    const service = createCommandService(memory.dependencies);
    const result = await service.executeCommand('memory.json', memory.revision(), {
      type: 'bulk-update-labels',
      targetIds: [initial.items[0].id, initial.items[1].id],
      action: 'add',
      label: 'overflow'
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'operation-rejected' } });
    expect(memory.save).not.toHaveBeenCalled();
    expect(memory.stored()).toEqual(before);
  });
});

describe('atomic batch service', () => {
  it('resolves only backward aliases, returns ordered IDs, and persists all-or-none', async () => {
    const filename = `batch-test-${process.pid}.json`;
    const path = resolve('data', filename);
    await writeFile(path, JSON.stringify(project(), null, 2));
    try {
      const loaded = await loadProject(filename);
      if (!loaded.ok) throw new Error(loaded.error.message);
      const success = await executeBatchCommand(filename, loaded.snapshot.revision, [
        {
          as: 'parent',
          command: { type: 'create-child', targetId: loaded.snapshot.project.items[1].id, title: 'Parent' }
        },
        { as: 'child', command: { type: 'create-child', targetId: '$parent', title: 'Child' } },
        { command: { type: 'move-item', targetId: '$child', parentId: null } }
      ]);
      expect(success.ok).toBe(true);
      if (!success.ok) return;
      expect(success.results.map(({ index }) => index)).toEqual([0, 1, 2]);
      expect(success.results[0].createdItemId).toBeTruthy();
      expect(success.results[1].createdItemId).toBe(success.results[2].affectedItemId);

      const beforeFailure = await loadProject(filename);
      if (!beforeFailure.ok) throw new Error(beforeFailure.error.message);
      const bytesBeforeFailure = await readFile(path, 'utf8');
      const failed = await executeBatchCommand(filename, beforeFailure.snapshot.revision, [
        {
          as: 'created',
          command: { type: 'create-child', targetId: beforeFailure.snapshot.project.items[1].id, title: 'In memory' }
        },
        { command: { type: 'move-up', targetId: beforeFailure.snapshot.project.items[0].id } }
      ]);
      expect(failed).toMatchObject({ ok: false, error: { code: 'operation-rejected', index: 1 } });
      const afterFailure = await loadProject(filename);
      expect(afterFailure.ok && afterFailure.snapshot.revision).toBe(beforeFailure.snapshot.revision);
      expect(await readFile(path, 'utf8')).toBe(bytesBeforeFailure);

      const stale = await executeBatchCommand(filename, 'sha256:stale', [
        {
          command: {
            type: 'edit-item',
            targetId: beforeFailure.snapshot.project.items[0].id,
            title: 'No',
            durationDays: 1
          }
        }
      ]);
      expect(stale).toMatchObject({ ok: false, error: { code: 'revision-conflict' } });
      expect(await readFile(path, 'utf8')).toBe(bytesBeforeFailure);
    } finally {
      await unlink(path).catch(() => undefined);
    }
  });

  it('resolves symbols in every ID field and rejects forward, missing, and dollar-prefixed literal IDs', async () => {
    const memory = memoryCommandDependencies();
    const service = createCommandService(memory.dependencies);
    const existingParent = memory.stored().items[1].id;
    const beforeRoot = memory.stored().items[0].id;
    const success = await service.executeBatchCommand('memory.json', memory.revision(), [
      { as: 'parent', command: { type: 'create-child', targetId: existingParent, title: 'Parent' } },
      { as: 'anchor', command: { type: 'create-child', targetId: '$parent', title: 'Anchor' } },
      { as: 'moving', command: { type: 'create-child', targetId: existingParent, title: 'Moving' } },
      { command: { type: 'move-item', targetId: '$moving', parentId: '$parent', beforeId: '$anchor' } },
      {
        command: {
          type: 'add-dependency',
          targetId: '$moving',
          predecessorId: '$anchor',
          dependencyType: 'finish-to-start',
          lagDays: 0
        }
      },
      { command: { type: 'move-item', targetId: '$moving', parentId: null, beforeId: beforeRoot } },
      { command: { type: 'remove-dependency', targetId: '$moving', predecessorId: '$anchor' } }
    ]);
    expect(success.ok).toBe(true);
    if (success.ok) expect(success.results.at(-1)).toMatchObject({ index: 6 });

    for (const reference of ['$later', '$missing', '$literal']) {
      const isolated = memoryCommandDependencies();
      const isolatedService = createCommandService(isolated.dependencies);
      const entries =
        reference === '$later'
          ? [
              { command: { type: 'move-up' as const, targetId: '$later' } },
              { as: 'later', command: { type: 'create-child' as const, targetId: existingParent, title: 'Later' } }
            ]
          : [{ command: { type: 'move-up' as const, targetId: reference } }];
      expect(await isolatedService.executeBatchCommand('memory.json', isolated.revision(), entries)).toMatchObject({
        ok: false,
        error: { code: 'operation-rejected', index: 0, field: 'targetId', reference }
      });
      expect(isolated.save).not.toHaveBeenCalled();
    }
  });

  it('loads once, saves exactly once, and retains state when the final save fails', async () => {
    const memory = memoryCommandDependencies();
    const service = createCommandService(memory.dependencies);
    const originalRevision = memory.revision();
    const targetId = memory.stored().items[1].id;
    const success = await service.executeBatchCommand('memory.json', originalRevision, [
      { as: 'child', command: { type: 'create-child', targetId, title: 'Created' } },
      { command: { type: 'set-item-labels', targetId: '$child', labels: [' Release '] } }
    ]);
    expect(success.ok).toBe(true);
    if (!success.ok) throw new Error(success.error.message);
    expect(success.revision).toBe(memory.revision());
    expect(success.project.items).toBeInstanceOf(Array);
    expect(success.results.map(({ index }) => index)).toEqual([0, 1]);
    expect(typeof success.results[0].affectedItemId).toBe('string');
    expect(typeof success.results[0].createdItemId).toBe('string');
    expect(success.results[1].affectedItemId).toBe(success.results[0].createdItemId);
    expect(memory.load).toHaveBeenCalledTimes(1);
    expect(memory.save).toHaveBeenCalledTimes(1);

    const failing = memoryCommandDependencies({ failSave: true });
    const failingService = createCommandService(failing.dependencies);
    const before = failing.stored();
    const failure = await failingService.executeBatchCommand('memory.json', failing.revision(), [
      { command: { type: 'edit-item', targetId: before.items[0].id, title: 'Changed', durationDays: 2 } }
    ]);
    expect(failure).toMatchObject({ ok: false, error: { code: 'persistence-failed' } });
    expect(failing.load).toHaveBeenCalledTimes(1);
    expect(failing.save).toHaveBeenCalledTimes(1);
    expect(failing.stored()).toEqual(before);
  });

  it('serializes same-project batches through the service queue', async () => {
    let releaseSave: (() => void) | undefined;
    const saveGate = new Promise<void>((resolveGate) => {
      releaseSave = resolveGate;
    });
    const memory = memoryCommandDependencies({ delaySave: saveGate });
    const service = createCommandService(memory.dependencies);
    const expectedRevision = memory.revision();
    const targetId = memory.stored().items[0].id;
    const first = service.executeBatchCommand('memory.json', expectedRevision, [
      { command: { type: 'edit-item', targetId, title: 'First', durationDays: 1 } }
    ]);
    const second = service.executeBatchCommand('memory.json', expectedRevision, [
      { command: { type: 'edit-item', targetId, title: 'Second', durationDays: 1 } }
    ]);
    await vi.waitFor(() => expect(memory.save).toHaveBeenCalledTimes(1));
    expect(memory.load).toHaveBeenCalledTimes(1);
    releaseSave?.();
    expect(await first).toMatchObject({ ok: true });
    expect(await second).toMatchObject({ ok: false, error: { code: 'revision-conflict' } });
    expect(memory.load).toHaveBeenCalledTimes(2);
    expect(memory.save).toHaveBeenCalledTimes(1);
  });
});
