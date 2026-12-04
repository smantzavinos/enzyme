import {
  normalizeGitHubHandle,
  normalizeGitHubIssueRef,
  normalizeGitHubRepo,
  type GitHubFixVersionFieldType
} from './github.ts';
import { normalizeJiraIssueKey } from './jira.ts';
import { labelKey, type DependencyType, type WbsProject, type Weekday } from './wbs.ts';

export type WbsCommand =
  | { type: 'create-first'; title: string; durationDays?: number }
  | { type: 'create-sibling'; targetId: string; title: string; durationDays?: number }
  | { type: 'create-child'; targetId: string; title: string; durationDays?: number }
  | { type: 'edit-item'; targetId: string; title: string; durationDays: number }
  | { type: 'delete-subtree'; targetId: string }
  | { type: 'move-up'; targetId: string }
  | { type: 'move-down'; targetId: string }
  | { type: 'indent'; targetId: string }
  | { type: 'outdent'; targetId: string }
  | { type: 'move-item'; targetId: string; parentId: string | null; beforeId?: string }
  | { type: 'set-project-schedule'; startDate: string; workingWeekdays: Weekday[]; nonWorkingDates: string[] }
  | { type: 'set-item-constraint'; targetId: string; date: string }
  | { type: 'clear-item-constraint'; targetId: string }
  | { type: 'set-item-deadline'; targetId: string; date: string }
  | { type: 'clear-item-deadline'; targetId: string }
  | { type: 'set-item-percent-complete'; targetId: string; percentComplete: number }
  | { type: 'clear-item-percent-complete'; targetId: string }
  | { type: 'set-item-notes'; targetId: string; notes: string }
  | { type: 'clear-item-notes'; targetId: string }
  | { type: 'set-item-labels'; targetId: string; labels: string[] }
  | { type: 'bulk-update-labels'; targetIds: string[]; action: 'add' | 'remove' | 'clear'; label?: string }
  | { type: 'create-person'; name: string; assignToId?: string }
  | { type: 'edit-person'; personId: string; name: string }
  | { type: 'delete-person'; personId: string }
  | { type: 'set-item-assignees'; targetId: string; assigneeIds: string[] }
  | { type: 'set-jira-link'; targetId: string; issueKey: string }
  | { type: 'clear-jira-link'; targetId: string }
  | {
      type: 'set-github-config';
      org: string;
      projectId: string;
      projectNumber: number;
      projectTitle?: string;
      trackingRepo: string;
      activeRepos?: string[];
      fixVersionFieldId: string;
      fixVersionFieldName?: string;
      fixVersionFieldType: GitHubFixVersionFieldType;
      activeFixVersion: string;
      activeStatusNames?: string[];
      doneStatusNames?: string[];
      defaultDwellThresholdHours?: number;
      stageDwellThresholdsHours?: Record<string, number>;
    }
  | { type: 'clear-github-config' }
  | { type: 'set-person-github-handle'; personId: string; githubHandle: string | null }
  | { type: 'add-github-issue-link'; targetId: string; issue: string }
  | { type: 'remove-github-issue-link'; targetId: string; repo: string; number: number }
  | {
      type: 'add-dependency';
      targetId: string;
      predecessorId: string;
      dependencyType: DependencyType;
      lagDays: number;
    }
  | { type: 'remove-dependency'; targetId: string; predecessorId: string };

export type CommandRequest = { expectedRevision: string; command: WbsCommand };
export const MAX_BATCH_COMMANDS = 100;
export type BatchCommandEntry = { as?: string; command: WbsCommand };
export type BatchCommandRequest = { expectedRevision: string; commands: BatchCommandEntry[] };
export type BatchCommandResult = { index: number; affectedItemId?: string; createdItemId?: string };

export type CommandErrorCode =
  | 'invalid-command'
  | 'project-not-found'
  | 'revision-conflict'
  | 'operation-rejected'
  | 'persistence-failed';

export type CommandResponse =
  | { ok: true; project: WbsProject; revision: string; affectedItemId?: string }
  | { ok: false; error: { code: CommandErrorCode; message: string; details?: string[]; currentRevision?: string } };

export type BatchCommandResponse =
  | { ok: true; project: WbsProject; revision: string; results: BatchCommandResult[] }
  | {
      ok: false;
      error: {
        code: CommandErrorCode;
        message: string;
        details?: string[];
        currentRevision?: string;
        index?: number;
        field?: string;
        reference?: string;
      };
    };

export type CommandFieldType = 'string' | 'number' | 'array' | 'enum' | 'object';
export interface CommandArrayItemDescriptor {
  type: 'string' | 'integer';
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  trim?: boolean;
  format?: 'iso-date';
}
export interface CommandFieldDescriptor {
  name: string;
  required: boolean;
  type: CommandFieldType;
  nullable?: boolean;
  id?: boolean;
  minimum?: number;
  maximum?: number;
  finite?: boolean;
  minLength?: number;
  maxLength?: number;
  trim?: boolean;
  enum?: readonly string[];
  minItems?: number;
  maxItems?: number;
  items?: CommandArrayItemDescriptor;
  uniqueItems?: boolean;
  uniqueBy?: 'trim-lowercase';
  format?: 'iso-date' | 'jira-issue' | 'github-repo' | 'github-handle' | 'github-issue';
  integer?: boolean;
  positiveValues?: boolean;
  requiredWhen?: { field: string; values: readonly string[] };
  forbiddenWhen?: { field: string; values: readonly string[] };
  description?: string;
}
export interface CommandDescriptor {
  type: WbsCommand['type'];
  description: string;
  example: WbsCommand;
  fields: readonly CommandFieldDescriptor[];
}

const field = (
  name: string,
  required: boolean,
  type: CommandFieldType,
  options: Omit<CommandFieldDescriptor, 'name' | 'required' | 'type'> = {}
): CommandFieldDescriptor => ({ name, required, type, ...options });
const nonblankString = { minLength: 1, trim: true } as const;
const target = field('targetId', true, 'string', { ...nonblankString, id: true });
const title = field('title', true, 'string', nonblankString);
const duration = field('durationDays', false, 'number', { minimum: 0, finite: true });
const percentComplete = field('percentComplete', true, 'number', { minimum: 0, maximum: 100, finite: true });

export const WBS_COMMAND_DESCRIPTORS: readonly CommandDescriptor[] = [
  {
    type: 'create-first',
    description: 'Create the first top-level item in an empty project.',
    example: { type: 'create-first', title: 'Plan release', durationDays: 1 },
    fields: [title, duration]
  },
  {
    type: 'create-sibling',
    description: 'Create an item immediately after the target at the same hierarchy level.',
    example: { type: 'create-sibling', targetId: 'item-id', title: 'Validate release', durationDays: 1 },
    fields: [target, title, duration]
  },
  {
    type: 'create-child',
    description: 'Append a child to the target item.',
    example: { type: 'create-child', targetId: 'parent-id', title: 'Draft requirements', durationDays: 0.5 },
    fields: [target, title, duration]
  },
  {
    type: 'edit-item',
    description: 'Replace the target title and stored duration.',
    example: { type: 'edit-item', targetId: 'item-id', title: 'Updated title', durationDays: 2 },
    fields: [target, title, { ...duration, required: true }]
  },
  {
    type: 'delete-subtree',
    description: 'Delete the target and all descendants when no surviving item depends on them.',
    example: { type: 'delete-subtree', targetId: 'item-id' },
    fields: [target]
  },
  {
    type: 'move-up',
    description: 'Move the target before its previous sibling.',
    example: { type: 'move-up', targetId: 'item-id' },
    fields: [target]
  },
  {
    type: 'move-down',
    description: 'Move the target after its next sibling.',
    example: { type: 'move-down', targetId: 'item-id' },
    fields: [target]
  },
  {
    type: 'indent',
    description: 'Make the target the last child of its previous sibling.',
    example: { type: 'indent', targetId: 'item-id' },
    fields: [target]
  },
  {
    type: 'outdent',
    description: 'Move the target after its parent, one hierarchy level higher.',
    example: { type: 'outdent', targetId: 'item-id' },
    fields: [target]
  },
  {
    type: 'move-item',
    description:
      'Atomically relocate a complete subtree, appending under parentId or inserting before a destination sibling.',
    example: { type: 'move-item', targetId: 'item-id', parentId: null, beforeId: 'root-item-id' },
    fields: [
      target,
      field('parentId', true, 'string', { ...nonblankString, id: true, nullable: true }),
      field('beforeId', false, 'string', { ...nonblankString, id: true })
    ]
  },
  {
    type: 'set-project-schedule',
    description: 'Replace the project start date, working weekdays, and non-working dates.',
    example: {
      type: 'set-project-schedule',
      startDate: '2026-08-03',
      workingWeekdays: [1, 2, 3, 4, 5],
      nonWorkingDates: ['2026-09-07']
    },
    fields: [
      field('startDate', true, 'string', { ...nonblankString, format: 'iso-date' }),
      field('workingWeekdays', true, 'array', {
        minItems: 1,
        uniqueItems: true,
        items: { type: 'integer', minimum: 0, maximum: 6 }
      }),
      field('nonWorkingDates', true, 'array', { items: { type: 'string', format: 'iso-date' } })
    ]
  },
  {
    type: 'set-item-constraint',
    description: 'Set a start-no-earlier-than constraint on the target.',
    example: { type: 'set-item-constraint', targetId: 'item-id', date: '2026-08-10' },
    fields: [target, field('date', true, 'string', { ...nonblankString, format: 'iso-date' })]
  },
  {
    type: 'clear-item-constraint',
    description: 'Remove the target start constraint.',
    example: { type: 'clear-item-constraint', targetId: 'item-id' },
    fields: [target]
  },
  {
    type: 'set-item-deadline',
    description: 'Set a planning deadline on the target without changing its forward schedule.',
    example: { type: 'set-item-deadline', targetId: 'item-id', date: '2026-08-14' },
    fields: [target, field('date', true, 'string', { ...nonblankString, format: 'iso-date' })]
  },
  {
    type: 'clear-item-deadline',
    description: 'Remove the target planning deadline.',
    example: { type: 'clear-item-deadline', targetId: 'item-id' },
    fields: [target]
  },
  {
    type: 'set-item-percent-complete',
    description:
      'Set 0–100 percent complete on the target. Groups store the value dormant; display rolls up descendant effort.',
    example: { type: 'set-item-percent-complete', targetId: 'item-id', percentComplete: 40 },
    fields: [target, percentComplete]
  },
  {
    type: 'clear-item-percent-complete',
    description: 'Remove stored percent complete so the target is treated as 0%.',
    example: { type: 'clear-item-percent-complete', targetId: 'item-id' },
    fields: [target]
  },
  {
    type: 'set-item-notes',
    description: 'Replace the target notes. Groups and leaves store their own text; there is no rollup.',
    example: { type: 'set-item-notes', targetId: 'item-id', notes: 'Clarify acceptance with the reviewer.' },
    fields: [target, field('notes', true, 'string', { ...nonblankString, maxLength: 4000 })]
  },
  {
    type: 'clear-item-notes',
    description: 'Remove notes from the target.',
    example: { type: 'clear-item-notes', targetId: 'item-id' },
    fields: [target]
  },
  {
    type: 'set-item-labels',
    description: 'Replace the target labels with up to 20 unique, nonblank labels.',
    example: { type: 'set-item-labels', targetId: 'item-id', labels: ['frontend', 'release'] },
    fields: [
      target,
      field('labels', true, 'array', {
        maxItems: 20,
        uniqueItems: true,
        uniqueBy: 'trim-lowercase',
        items: { type: 'string', trim: true, minLength: 1, maxLength: 40 }
      })
    ]
  },
  {
    type: 'bulk-update-labels',
    description: 'Atomically add, remove, or clear labels across the selected work items.',
    example: {
      type: 'bulk-update-labels',
      targetIds: ['first-item-id', 'second-item-id'],
      action: 'add',
      label: 'release'
    },
    fields: [
      field('targetIds', true, 'array', {
        minItems: 1,
        uniqueItems: true,
        items: { type: 'string', trim: true, minLength: 1 }
      }),
      field('action', true, 'enum', { enum: ['add', 'remove', 'clear'] }),
      field('label', false, 'string', {
        ...nonblankString,
        maxLength: 40,
        requiredWhen: { field: 'action', values: ['add', 'remove'] },
        forbiddenWhen: { field: 'action', values: ['clear'] },
        description: 'Required for add/remove and forbidden for clear.'
      })
    ]
  },
  {
    type: 'create-person',
    description: 'Add a person to the project roster. Optionally assign them to a group or leaf in the same command.',
    example: { type: 'create-person', name: 'Ada Lovelace', assignToId: 'item-id' },
    fields: [
      field('name', true, 'string', { ...nonblankString, maxLength: 80 }),
      field('assignToId', false, 'string', { ...nonblankString, id: true })
    ]
  },
  {
    type: 'edit-person',
    description: 'Rename a person on the project roster.',
    example: { type: 'edit-person', personId: 'person-id', name: 'Ada Lovelace' },
    fields: [
      field('personId', true, 'string', { ...nonblankString, id: true }),
      field('name', true, 'string', { ...nonblankString, maxLength: 80 })
    ]
  },
  {
    type: 'delete-person',
    description: 'Remove a person from the roster and from every assigned work item.',
    example: { type: 'delete-person', personId: 'person-id' },
    fields: [field('personId', true, 'string', { ...nonblankString, id: true })]
  },
  {
    type: 'set-item-assignees',
    description: 'Replace the direct assignees on a group or leaf. Assignees must already exist on the project.',
    example: { type: 'set-item-assignees', targetId: 'item-id', assigneeIds: ['person-id'] },
    fields: [
      target,
      field('assigneeIds', true, 'array', {
        maxItems: 20,
        uniqueItems: true,
        items: { type: 'string', trim: true, minLength: 1 }
      })
    ]
  },
  {
    type: 'set-jira-link',
    description: 'Link the target to one Jira Data Center issue using an issue key or browse URL.',
    example: { type: 'set-jira-link', targetId: 'item-id', issueKey: 'PROJ-123' },
    fields: [target, field('issueKey', true, 'string', { ...nonblankString, format: 'jira-issue' })]
  },
  {
    type: 'clear-jira-link',
    description: 'Remove the Jira issue reference from the target.',
    example: { type: 'clear-jira-link', targetId: 'item-id' },
    fields: [target]
  },
  {
    type: 'set-github-config',
    description:
      'Configure project-level GitHub Project (v2) binding, active Fix Version scope, status role overrides, and dwell thresholds.',
    example: {
      type: 'set-github-config',
      org: 'acme',
      projectId: 'PVT_kwDOExample',
      projectNumber: 1,
      projectTitle: 'Q3 Roadmap',
      trackingRepo: 'acme/platform',
      activeRepos: ['acme/auth-svc', 'acme/ui-web'],
      fixVersionFieldId: 'PVTSSF_fixVersion',
      fixVersionFieldName: 'Fix Version',
      fixVersionFieldType: 'single-select',
      activeFixVersion: 'v2.4',
      activeStatusNames: ['In Progress', 'In Review'],
      doneStatusNames: ['Done'],
      defaultDwellThresholdHours: 48
    },
    fields: [
      field('org', true, 'string', { ...nonblankString, maxLength: 80 }),
      field('projectId', true, 'string', { ...nonblankString, maxLength: 120 }),
      field('projectNumber', true, 'number', { minimum: 1, finite: true, integer: true }),
      field('projectTitle', false, 'string', { ...nonblankString, maxLength: 120 }),
      field('trackingRepo', true, 'string', { ...nonblankString, format: 'github-repo' }),
      field('activeRepos', false, 'array', {
        maxItems: 30,
        uniqueItems: true,
        items: { type: 'string', trim: true, minLength: 3, maxLength: 140 },
        description:
          'Optional team repository subset (owner/repo) used for fast direct PR review queues and private-repo commit activity instead of org-wide search.'
      }),
      field('fixVersionFieldId', true, 'string', { ...nonblankString, maxLength: 120 }),
      field('fixVersionFieldName', false, 'string', { ...nonblankString, maxLength: 120 }),
      field('fixVersionFieldType', true, 'enum', { enum: ['single-select', 'text'] }),
      field('activeFixVersion', true, 'string', { ...nonblankString, maxLength: 120 }),
      field('activeStatusNames', false, 'array', {
        maxItems: 50,
        uniqueItems: true,
        items: { type: 'string', trim: true, minLength: 1, maxLength: 80 }
      }),
      field('doneStatusNames', false, 'array', {
        maxItems: 50,
        uniqueItems: true,
        items: { type: 'string', trim: true, minLength: 1, maxLength: 80 }
      }),
      field('defaultDwellThresholdHours', false, 'number', { minimum: 0.01, finite: true }),
      field('stageDwellThresholdsHours', false, 'object', {
        positiveValues: true,
        description: 'Optional map of GitHub Project Status name to positive dwell threshold hours.'
      })
    ]
  },
  {
    type: 'clear-github-config',
    description: 'Remove the GitHub integration configuration from the project.',
    example: { type: 'clear-github-config' },
    fields: []
  },
  {
    type: 'set-person-github-handle',
    description: 'Set or clear the GitHub username mapped to a person on the project roster.',
    example: { type: 'set-person-github-handle', personId: 'person-id', githubHandle: 'octocat' },
    fields: [
      field('personId', true, 'string', { ...nonblankString, id: true }),
      field('githubHandle', true, 'string', {
        ...nonblankString,
        nullable: true,
        maxLength: 40,
        format: 'github-handle'
      })
    ]
  },
  {
    type: 'add-github-issue-link',
    description:
      'Link a GitHub issue (owner/repo#number, GitHub issue URL, or #number using the project tracking repo) to the target item.',
    example: { type: 'add-github-issue-link', targetId: 'item-id', issue: 'acme/platform#42' },
    fields: [target, field('issue', true, 'string', { ...nonblankString, format: 'github-issue' })]
  },
  {
    type: 'remove-github-issue-link',
    description: 'Remove one GitHub issue reference from the target item.',
    example: { type: 'remove-github-issue-link', targetId: 'item-id', repo: 'acme/platform', number: 42 },
    fields: [
      target,
      field('repo', true, 'string', { ...nonblankString, format: 'github-repo' }),
      field('number', true, 'number', { minimum: 1, finite: true, integer: true })
    ]
  },
  {
    type: 'add-dependency',
    description: 'Add a finish-to-start or start-to-start predecessor with nonnegative working-day lag.',
    example: {
      type: 'add-dependency',
      targetId: 'successor-id',
      predecessorId: 'predecessor-id',
      dependencyType: 'finish-to-start',
      lagDays: 0
    },
    fields: [
      target,
      field('predecessorId', true, 'string', { ...nonblankString, id: true }),
      field('dependencyType', true, 'enum', { enum: ['finish-to-start', 'start-to-start'] }),
      field('lagDays', true, 'number', { minimum: 0, finite: true })
    ]
  },
  {
    type: 'remove-dependency',
    description: 'Remove a predecessor from the target.',
    example: { type: 'remove-dependency', targetId: 'successor-id', predecessorId: 'predecessor-id' },
    fields: [target, field('predecessorId', true, 'string', { ...nonblankString, id: true })]
  }
];

export const WBS_COMMAND_TYPES = WBS_COMMAND_DESCRIPTORS.map(({ type }) => type);
export const WBS_COMMAND_REFERENCE = WBS_COMMAND_DESCRIPTORS;
export const WBS_COMMAND_CATALOG = {
  ok: true as const,
  schemaVersion: 1 as const,
  commands: WBS_COMMAND_DESCRIPTORS.map(({ type, description, example, fields }) => ({
    type,
    description,
    example,
    fields
  }))
};

const descriptorByType = new Map<string, CommandDescriptor>(
  WBS_COMMAND_DESCRIPTORS.map((descriptor) => [descriptor.type, descriptor])
);
const creationTypes = new Set<WbsCommand['type']>(['create-first', 'create-sibling', 'create-child']);
const validDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function validateArrayItem(spec: CommandArrayItemDescriptor, value: unknown): boolean {
  if (spec.type === 'integer') {
    return (
      typeof value === 'number' &&
      Number.isInteger(value) &&
      (spec.minimum === undefined || value >= spec.minimum) &&
      (spec.maximum === undefined || value <= spec.maximum)
    );
  }
  if (typeof value !== 'string') return false;
  const measured = spec.trim ? value.trim() : value;
  return (
    (spec.minLength === undefined || measured.length >= spec.minLength) &&
    (spec.maxLength === undefined || measured.length <= spec.maxLength) &&
    (spec.format !== 'iso-date' || validDate(value))
  );
}

function validateField(spec: CommandFieldDescriptor, value: unknown): string | undefined {
  if (value === undefined) return spec.required ? `${spec.name} is required.` : undefined;
  if (value === null) return spec.nullable ? undefined : `${spec.name} must not be null.`;
  if (spec.type === 'string') {
    if (typeof value !== 'string') return `${spec.name} must be a string.`;
    const measured = spec.trim ? value.trim() : value;
    if (spec.minLength !== undefined && measured.length < spec.minLength)
      return `${spec.name} must contain at least ${spec.minLength} character.`;
    if (spec.maxLength !== undefined && measured.length > spec.maxLength)
      return `${spec.name} must contain at most ${spec.maxLength} characters.`;
  }
  if (
    spec.type === 'number' &&
    (typeof value !== 'number' ||
      (spec.finite === true && !Number.isFinite(value)) ||
      (spec.integer === true && !Number.isInteger(value)) ||
      (spec.minimum !== undefined && value < spec.minimum) ||
      (spec.maximum !== undefined && value > spec.maximum))
  )
    return `${spec.name} must satisfy its numeric constraints.`;
  if (spec.type === 'enum' && (typeof value !== 'string' || !spec.enum?.includes(value)))
    return `${spec.name} is not supported.`;
  if (spec.type === 'object') {
    if (!record(value)) return `${spec.name} must be an object.`;
    if (spec.positiveValues) {
      for (const [key, entry] of Object.entries(value)) {
        if (!key.trim() || typeof entry !== 'number' || !Number.isFinite(entry) || entry <= 0)
          return `${spec.name} must map nonblank keys to positive numbers.`;
      }
    }
  }
  if (spec.type === 'array') {
    if (!Array.isArray(value)) return `${spec.name} must be an array.`;
    if (spec.minItems !== undefined && value.length < spec.minItems)
      return `${spec.name} must contain at least ${spec.minItems} item.`;
    if (spec.maxItems !== undefined && value.length > spec.maxItems)
      return `${spec.name} must contain at most ${spec.maxItems} items.`;
    const itemSpec = spec.items;
    if (!itemSpec || !value.every((entry) => validateArrayItem(itemSpec, entry)))
      return `${spec.name} contains an invalid item.`;
    const keys = spec.uniqueBy === 'trim-lowercase' ? value.map((entry) => labelKey(String(entry))) : value;
    if (spec.uniqueItems && new Set(keys).size !== value.length) return `${spec.name} must contain unique items.`;
  }
  if (spec.format === 'iso-date' && !validDate(value)) return `${spec.name} must be a valid ISO date.`;
  if (spec.format === 'jira-issue' && (typeof value !== 'string' || !normalizeJiraIssueKey(value)))
    return `${spec.name} must be a Jira issue key or browse URL.`;
  if (spec.format === 'github-repo' && (typeof value !== 'string' || !normalizeGitHubRepo(value)))
    return `${spec.name} must be a GitHub repository in owner/repo format.`;
  if (spec.format === 'github-handle' && (typeof value !== 'string' || !normalizeGitHubHandle(value)))
    return `${spec.name} must be a valid GitHub username.`;
  if (
    spec.format === 'github-issue' &&
    (typeof value !== 'string' || !normalizeGitHubIssueRef(value, 'placeholder/repo'))
  )
    return `${spec.name} must be a GitHub issue reference (owner/repo#123, URL, or #123).`;
  return undefined;
}
const stringValue = (source: Record<string, unknown>, name: string): string => {
  const value = source[name];
  if (typeof value !== 'string') throw new Error(`Validated field ${name} was not a string.`);
  return value;
};
const numberValue = (source: Record<string, unknown>, name: string): number => {
  const value = source[name];
  if (typeof value !== 'number') throw new Error(`Validated field ${name} was not a number.`);
  return value;
};
const weekdayArrayValue = (source: Record<string, unknown>, name: string): Weekday[] => {
  const value = source[name];
  if (!Array.isArray(value) || !value.every((entry) => Number.isInteger(entry) && entry >= 0 && entry <= 6))
    throw new Error(`Validated field ${name} was not a weekday array.`);
  return value as Weekday[];
};
const stringArrayValue = (source: Record<string, unknown>, name: string): string[] => {
  const value = source[name];
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === 'string'))
    throw new Error(`Validated field ${name} was not a string array.`);
  return value;
};
const positiveNumberRecordValue = (source: Record<string, unknown>, name: string): Record<string, number> => {
  const value = source[name];
  if (!record(value)) throw new Error(`Validated field ${name} was not an object.`);
  const out: Record<string, number> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== 'number' || !Number.isFinite(entry) || entry <= 0)
      throw new Error(`Validated field ${name}.${key} was not a positive number.`);
    out[key.trim()] = entry;
  }
  return out;
};

type ParsedCommand = { ok: true; value: WbsCommand } | { ok: false; error: string; field?: string };
function parseCommand(input: unknown): ParsedCommand {
  if (!record(input)) return { ok: false, error: 'command must be an object.', field: 'command' };
  if (typeof input.type !== 'string') return { ok: false, error: 'Unknown command type.', field: 'type' };
  const descriptor = descriptorByType.get(input.type);
  if (!descriptor) return { ok: false, error: 'Unknown command type.', field: 'type' };
  const allowed = new Set(['type', ...descriptor.fields.map(({ name }) => name)]);
  const unknownField = Object.keys(input).find((key) => !allowed.has(key));
  if (unknownField) return { ok: false, error: 'Command contains unknown properties.', field: unknownField };
  for (const spec of descriptor.fields) {
    const error = validateField(spec, input[spec.name]);
    if (error) return { ok: false, error, field: spec.name };
  }
  const targetId = () => stringValue(input, 'targetId');
  switch (descriptor.type) {
    case 'create-first':
      return {
        ok: true,
        value: {
          type: descriptor.type,
          title: stringValue(input, 'title'),
          ...(input.durationDays === undefined ? {} : { durationDays: numberValue(input, 'durationDays') })
        }
      };
    case 'create-sibling':
    case 'create-child':
      return {
        ok: true,
        value: {
          type: descriptor.type,
          targetId: targetId(),
          title: stringValue(input, 'title'),
          ...(input.durationDays === undefined ? {} : { durationDays: numberValue(input, 'durationDays') })
        }
      };
    case 'edit-item':
      return {
        ok: true,
        value: {
          type: descriptor.type,
          targetId: targetId(),
          title: stringValue(input, 'title'),
          durationDays: numberValue(input, 'durationDays')
        }
      };
    case 'delete-subtree':
    case 'move-up':
    case 'move-down':
    case 'indent':
    case 'outdent':
    case 'clear-item-constraint':
    case 'clear-item-deadline':
    case 'clear-item-percent-complete':
    case 'clear-item-notes':
    case 'clear-jira-link':
      return { ok: true, value: { type: descriptor.type, targetId: targetId() } };
    case 'move-item':
      return {
        ok: true,
        value: {
          type: descriptor.type,
          targetId: targetId(),
          parentId: input.parentId === null ? null : stringValue(input, 'parentId'),
          ...(input.beforeId === undefined ? {} : { beforeId: stringValue(input, 'beforeId') })
        }
      };
    case 'set-project-schedule':
      return {
        ok: true,
        value: {
          type: descriptor.type,
          startDate: stringValue(input, 'startDate'),
          workingWeekdays: weekdayArrayValue(input, 'workingWeekdays'),
          nonWorkingDates: stringArrayValue(input, 'nonWorkingDates')
        }
      };
    case 'set-item-constraint':
    case 'set-item-deadline':
      return { ok: true, value: { type: descriptor.type, targetId: targetId(), date: stringValue(input, 'date') } };
    case 'set-item-percent-complete':
      return {
        ok: true,
        value: { type: descriptor.type, targetId: targetId(), percentComplete: numberValue(input, 'percentComplete') }
      };
    case 'set-item-notes':
      return {
        ok: true,
        value: { type: descriptor.type, targetId: targetId(), notes: stringValue(input, 'notes').trim() }
      };
    case 'set-item-labels':
      return {
        ok: true,
        value: {
          type: descriptor.type,
          targetId: targetId(),
          labels: stringArrayValue(input, 'labels').map((label) => label.trim())
        }
      };
    case 'bulk-update-labels': {
      const action = input.action === 'add' || input.action === 'remove' ? input.action : 'clear';
      if (action === 'clear' && input.label !== undefined)
        return { ok: false, error: 'label is not allowed when clearing labels.', field: 'label' };
      if (action !== 'clear' && input.label === undefined)
        return { ok: false, error: 'label is required when adding or removing a label.', field: 'label' };
      return {
        ok: true,
        value: {
          type: descriptor.type,
          targetIds: stringArrayValue(input, 'targetIds'),
          action,
          ...(action === 'clear' ? {} : { label: stringValue(input, 'label').trim() })
        }
      };
    }
    case 'create-person':
      return {
        ok: true,
        value: {
          type: descriptor.type,
          name: stringValue(input, 'name').trim(),
          ...(input.assignToId === undefined ? {} : { assignToId: stringValue(input, 'assignToId') })
        }
      };
    case 'edit-person':
      return {
        ok: true,
        value: {
          type: descriptor.type,
          personId: stringValue(input, 'personId'),
          name: stringValue(input, 'name').trim()
        }
      };
    case 'delete-person':
      return { ok: true, value: { type: descriptor.type, personId: stringValue(input, 'personId') } };
    case 'set-item-assignees':
      return {
        ok: true,
        value: {
          type: descriptor.type,
          targetId: targetId(),
          assigneeIds: stringArrayValue(input, 'assigneeIds')
        }
      };
    case 'set-jira-link':
      return {
        ok: true,
        value: { type: descriptor.type, targetId: targetId(), issueKey: stringValue(input, 'issueKey') }
      };
    case 'set-github-config': {
      const fixVersionFieldType: GitHubFixVersionFieldType =
        input.fixVersionFieldType === 'text' ? 'text' : 'single-select';
      const trackingRepo = normalizeGitHubRepo(stringValue(input, 'trackingRepo'));
      if (!trackingRepo) return { ok: false, error: 'trackingRepo must be a valid owner/repo.', field: 'trackingRepo' };
      let activeRepos: string[] | undefined;
      if (input.activeRepos !== undefined) {
        const normalizedRepos: string[] = [];
        for (const rawRepo of stringArrayValue(input, 'activeRepos')) {
          const normalized = normalizeGitHubRepo(rawRepo);
          if (!normalized)
            return {
              ok: false,
              error: `activeRepos entry “${rawRepo}” must be a valid owner/repo.`,
              field: 'activeRepos'
            };
          if (!normalizedRepos.includes(normalized)) normalizedRepos.push(normalized);
        }
        activeRepos = normalizedRepos;
      }
      return {
        ok: true,
        value: {
          type: descriptor.type,
          org: stringValue(input, 'org').trim(),
          projectId: stringValue(input, 'projectId').trim(),
          projectNumber: numberValue(input, 'projectNumber'),
          ...(input.projectTitle === undefined ? {} : { projectTitle: stringValue(input, 'projectTitle').trim() }),
          trackingRepo,
          ...(activeRepos === undefined ? {} : { activeRepos }),
          fixVersionFieldId: stringValue(input, 'fixVersionFieldId').trim(),
          ...(input.fixVersionFieldName === undefined
            ? {}
            : { fixVersionFieldName: stringValue(input, 'fixVersionFieldName').trim() }),
          fixVersionFieldType,
          activeFixVersion: stringValue(input, 'activeFixVersion').trim(),
          ...(input.activeStatusNames === undefined
            ? {}
            : { activeStatusNames: stringArrayValue(input, 'activeStatusNames').map((entry) => entry.trim()) }),
          ...(input.doneStatusNames === undefined
            ? {}
            : { doneStatusNames: stringArrayValue(input, 'doneStatusNames').map((entry) => entry.trim()) }),
          ...(input.defaultDwellThresholdHours === undefined
            ? {}
            : { defaultDwellThresholdHours: numberValue(input, 'defaultDwellThresholdHours') }),
          ...(input.stageDwellThresholdsHours === undefined
            ? {}
            : { stageDwellThresholdsHours: positiveNumberRecordValue(input, 'stageDwellThresholdsHours') })
        }
      };
    }
    case 'clear-github-config':
      return { ok: true, value: { type: descriptor.type } };
    case 'set-person-github-handle':
      return {
        ok: true,
        value: {
          type: descriptor.type,
          personId: stringValue(input, 'personId'),
          githubHandle:
            input.githubHandle === null ? null : (normalizeGitHubHandle(stringValue(input, 'githubHandle')) ?? null)
        }
      };
    case 'add-github-issue-link':
      return {
        ok: true,
        value: { type: descriptor.type, targetId: targetId(), issue: stringValue(input, 'issue').trim() }
      };
    case 'remove-github-issue-link': {
      const repo = normalizeGitHubRepo(stringValue(input, 'repo'));
      if (!repo) return { ok: false, error: 'repo must be a valid owner/repo.', field: 'repo' };
      return {
        ok: true,
        value: { type: descriptor.type, targetId: targetId(), repo, number: numberValue(input, 'number') }
      };
    }
    case 'add-dependency':
      return {
        ok: true,
        value: {
          type: descriptor.type,
          targetId: targetId(),
          predecessorId: stringValue(input, 'predecessorId'),
          dependencyType: input.dependencyType === 'start-to-start' ? 'start-to-start' : 'finish-to-start',
          lagDays: numberValue(input, 'lagDays')
        }
      };
    case 'remove-dependency':
      return {
        ok: true,
        value: { type: descriptor.type, targetId: targetId(), predecessorId: stringValue(input, 'predecessorId') }
      };
  }
}

export function parseCommandRequest(
  input: unknown
): { ok: true; value: CommandRequest } | { ok: false; error: string; field?: string } {
  if (!record(input)) return { ok: false, error: 'Request must be an object.' };
  if (Object.keys(input).some((key) => key !== 'expectedRevision' && key !== 'command'))
    return { ok: false, error: 'Request contains unknown properties.' };
  if (typeof input.expectedRevision !== 'string' || !input.expectedRevision)
    return { ok: false, error: 'expectedRevision is required.' };
  const command = parseCommand(input.command);
  return command.ok
    ? { ok: true, value: { expectedRevision: input.expectedRevision, command: command.value } }
    : command;
}

const symbolPattern = /^\$[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const aliasPattern = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
export function parseBatchCommandRequest(
  input: unknown
): { ok: true; value: BatchCommandRequest } | { ok: false; error: string; index?: number; field?: string } {
  if (!record(input)) return { ok: false, error: 'Request must be an object.' };
  const unknownEnvelopeField = Object.keys(input).find((key) => key !== 'expectedRevision' && key !== 'commands');
  if (unknownEnvelopeField)
    return { ok: false, error: 'Request contains unknown properties.', field: unknownEnvelopeField };
  if (typeof input.expectedRevision !== 'string' || !input.expectedRevision)
    return { ok: false, error: 'expectedRevision is required.', field: 'expectedRevision' };
  if (!Array.isArray(input.commands) || input.commands.length < 1 || input.commands.length > MAX_BATCH_COMMANDS)
    return {
      ok: false,
      error: `commands must contain between 1 and ${MAX_BATCH_COMMANDS} entries.`,
      field: 'commands'
    };
  const aliases = new Set<string>();
  const entries: BatchCommandEntry[] = [];
  const commandEntries: unknown[] = input.commands;
  for (let index = 0; index < commandEntries.length; index += 1) {
    const entry = commandEntries[index];
    if (!record(entry))
      return { ok: false, error: 'Batch entry must contain command and optional as.', index, field: 'commands' };
    const unknownEntryField = Object.keys(entry).find((key) => key !== 'as' && key !== 'command');
    if (unknownEntryField)
      return { ok: false, error: 'Batch entry contains an unknown property.', index, field: unknownEntryField };
    if (entry.as !== undefined && (typeof entry.as !== 'string' || !aliasPattern.test(entry.as)))
      return { ok: false, error: 'as must be a valid symbolic name.', index, field: 'as' };
    if (typeof entry.as === 'string' && aliases.has(entry.as))
      return { ok: false, error: 'as must be unique in the batch.', index, field: 'as' };
    const parsed = parseCommand(entry.command);
    if (!parsed.ok) return { ...parsed, index };
    if (entry.as !== undefined && !creationTypes.has(parsed.value.type))
      return { ok: false, error: 'as is allowed only on creation commands.', index, field: 'as' };
    const descriptor = descriptorByType.get(parsed.value.type);
    if (!descriptor) return { ok: false, error: 'Unknown command type.', index, field: 'type' };
    const commandRecord = entry.command;
    if (!record(commandRecord)) return { ok: false, error: 'command must be an object.', index, field: 'command' };
    for (const spec of descriptor.fields.filter(({ id }) => id)) {
      const value = commandRecord[spec.name];
      if (typeof value === 'string' && value.startsWith('$') && !symbolPattern.test(value))
        return { ok: false, error: `${spec.name} contains an invalid symbolic reference.`, index, field: spec.name };
    }
    if (typeof entry.as === 'string') aliases.add(entry.as);
    entries.push({ ...(typeof entry.as === 'string' ? { as: entry.as } : {}), command: parsed.value });
  }
  return { ok: true, value: { expectedRevision: input.expectedRevision, commands: entries } };
}

export function commandIdFields(type: WbsCommand['type']): readonly string[] {
  return (
    descriptorByType
      .get(type)
      ?.fields.filter(({ id }) => id)
      .map(({ name }) => name) ?? []
  );
}
