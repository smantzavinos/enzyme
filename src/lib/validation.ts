import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import schema from '../../schemas/enzyme-wbs.v2.schema.json';
import type { ValidateFunction } from 'ajv';
import { calculateSchedule } from './scheduling';
import { allItems, labelKey, type WbsItem, type WbsProject } from './wbs';
import { estimatedScheduleDays } from './schedule-bounds';

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const validateSchema: ValidateFunction<WbsProject> = ajv.compile(schema);
export type Validation = { ok: true; value: WbsProject } | { ok: false; errors: string[]; limitExceeded?: true };

export interface ProjectValidationLimits {
  maxItems?: number;
  maxEstimatedWorkDays?: number;
}

export function validateProject(input: unknown, limits: ProjectValidationLimits = {}): Validation {
  if (!validateSchema(input))
    return {
      ok: false,
      errors: (validateSchema.errors ?? []).map(
        (error) => `${error.instancePath || '/'} ${error.message ?? 'is invalid'}`
      )
    };
  const project = input;
  if (limits.maxItems !== undefined && allItems(project).length > limits.maxItems)
    return { ok: false, limitExceeded: true, errors: [`This export supports at most ${limits.maxItems} work items.`] };
  if (limits.maxEstimatedWorkDays !== undefined && estimatedScheduleDays(project) > limits.maxEstimatedWorkDays)
    return { ok: false, limitExceeded: true, errors: ['The planned schedule is too large for an interactive export.'] };
  const ids = new Set<string>();
  const errors: string[] = [];
  if (!project.title.trim()) errors.push('/title must not be blank');
  const personIds = new Set<string>();
  const personNames = new Set<string>();
  const githubHandles = new Set<string>();
  project.people?.forEach((person, index) => {
    if (!person.name.trim()) errors.push(`/people/${index}/name must not be blank`);
    if (person.name !== person.name.trim()) errors.push(`/people/${index}/name must not have surrounding whitespace`);
    const nameKey = person.name.trim().toLowerCase();
    if (personNames.has(nameKey)) errors.push(`/people/${index}/name must be unique, ignoring case`);
    personNames.add(nameKey);
    if (person.githubHandle !== undefined) {
      if (person.githubHandle.includes('--'))
        errors.push(`/people/${index}/githubHandle must not contain consecutive hyphens`);
      const handleKey = person.githubHandle.toLowerCase();
      if (githubHandles.has(handleKey)) errors.push(`/people/${index}/githubHandle must be unique, ignoring case`);
      githubHandles.add(handleKey);
    }
    if (personIds.has(person.id) || ids.has(person.id))
      errors.push(`/people/${index}/id must be unique across the project`);
    personIds.add(person.id);
  });
  if (project.github) {
    if (project.github.org !== project.github.org.trim())
      errors.push('/github/org must not have surrounding whitespace');
    if (project.github.activeFixVersion !== project.github.activeFixVersion.trim())
      errors.push('/github/activeFixVersion must not have surrounding whitespace');
    if (project.github.activeRepos) {
      const seenRepos = new Set<string>();
      project.github.activeRepos.forEach((repo, repoIndex) => {
        const key = repo.toLowerCase();
        if (seenRepos.has(key)) errors.push(`/github/activeRepos/${repoIndex} must be unique, ignoring case`);
        seenRepos.add(key);
      });
    }
    if (project.github.stageDwellThresholdsHours) {
      for (const [stage, hours] of Object.entries(project.github.stageDwellThresholdsHours)) {
        if (!stage.trim()) errors.push('/github/stageDwellThresholdsHours keys must not be blank');
        if (!Number.isFinite(hours) || hours <= 0)
          errors.push(`/github/stageDwellThresholdsHours/${stage} must be a positive number`);
      }
    }
  }
  const walk = (items: WbsItem[], path: string) =>
    items.forEach((item, index) => {
      const itemPath = `${path}/${index}`;
      if (!item.title.trim()) errors.push(`${itemPath}/title must not be blank`);
      const labelKeys = new Set<string>();
      item.labels?.forEach((label, labelIndex) => {
        const key = labelKey(label);
        if (label !== label.trim())
          errors.push(`${itemPath}/labels/${labelIndex} must not have surrounding whitespace`);
        if (labelKeys.has(key)) errors.push(`${itemPath}/labels/${labelIndex} must be unique, ignoring case`);
        labelKeys.add(key);
      });
      item.assigneeIds?.forEach((assigneeId, assigneeIndex) => {
        if (!personIds.has(assigneeId))
          errors.push(`${itemPath}/assigneeIds/${assigneeIndex} must reference a person on this project`);
      });
      const githubKeys = new Set<string>();
      item.githubIssues?.forEach((ref, refIndex) => {
        const key = `${ref.repo.toLowerCase()}#${ref.number}`;
        if (githubKeys.has(key)) errors.push(`${itemPath}/githubIssues/${refIndex} must be unique on the item`);
        githubKeys.add(key);
      });
      if (ids.has(item.id) || personIds.has(item.id)) errors.push(`${itemPath}/id must be unique across the project`);
      ids.add(item.id);
      walk(item.children, `${itemPath}/children`);
    });
  walk(project.items, '/items');
  if (!errors.length) {
    errors.push(
      ...calculateSchedule(project)
        .diagnostics.filter((diagnostic) => diagnostic.severity === 'error')
        .map((diagnostic) => diagnostic.message)
    );
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: project };
}
