import type { WbsProject } from './wbs';

export const EXPORT_FORMAT_VERSION = 1;
export const EXPORT_VIEWER_VERSION = '1.0.0';
export const EXPORT_SNAPSHOT_ID = 'enzyme-plan-snapshot';
export const MAX_EXPORT_JSON_BYTES = 5_000_000;
export const EXPORT_VALIDATION_LIMITS = { maxItems: 2_000, maxEstimatedWorkDays: 10_000 } as const;

export interface ExportMetadata {
  formatVersion: typeof EXPORT_FORMAT_VERSION;
  viewerVersion: string;
  exportedAt: string;
  revision: string;
}

export interface ExportSnapshot extends ExportMetadata {
  project: WbsProject;
}
