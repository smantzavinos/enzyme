import { validateProject } from './validation';
import {
  EXPORT_FORMAT_VERSION,
  EXPORT_VIEWER_VERSION,
  EXPORT_VALIDATION_LIMITS,
  type ExportSnapshot
} from './export-contract';
export {
  EXPORT_FORMAT_VERSION,
  EXPORT_VIEWER_VERSION,
  EXPORT_SNAPSHOT_ID,
  MAX_EXPORT_JSON_BYTES,
  EXPORT_VALIDATION_LIMITS,
  type ExportMetadata,
  type ExportSnapshot
} from './export-contract';

/** Validate embedded data, never execute it or trust a JSON type assertion. */
export function parseExportSnapshot(input: unknown): ExportSnapshot {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid plan snapshot.');
  const value = input as Record<string, unknown>;
  const keys = ['formatVersion', 'viewerVersion', 'exportedAt', 'revision', 'project'];
  if (Object.keys(value).some((key) => !keys.includes(key)) || value.formatVersion !== EXPORT_FORMAT_VERSION)
    throw new Error('Unsupported plan snapshot format.');
  if (value.viewerVersion !== EXPORT_VIEWER_VERSION) throw new Error('Unsupported plan viewer version.');
  if (typeof value.exportedAt !== 'string' || !Number.isFinite(Date.parse(value.exportedAt)))
    throw new Error('Invalid export timestamp.');
  if (typeof value.revision !== 'string' || !value.revision) throw new Error('Missing project revision.');
  const project = validateProject(value.project, EXPORT_VALIDATION_LIMITS);
  if (!project.ok) throw new Error(`Invalid project snapshot: ${project.errors.join('; ')}`);
  return {
    formatVersion: EXPORT_FORMAT_VERSION,
    viewerVersion: EXPORT_VIEWER_VERSION,
    exportedAt: value.exportedAt,
    revision: value.revision,
    project: project.value
  };
}
