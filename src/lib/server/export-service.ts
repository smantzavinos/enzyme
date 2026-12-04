import viewerJavascript from '../../../.export-viewer/viewer.js?raw';
import viewerCss from '../../../.export-viewer/viewer.css?raw';
import { renderExportHtml, serializeExportSnapshot } from '$lib/export-html';
import {
  EXPORT_FORMAT_VERSION,
  EXPORT_VIEWER_VERSION,
  EXPORT_VALIDATION_LIMITS,
  MAX_EXPORT_JSON_BYTES,
  type ExportSnapshot
} from '$lib/export-snapshot';
import { loadProject } from './project-service';

export type ExportResult =
  | { ok: true; html: string; revision: string }
  | { ok: false; status: 404 | 409 | 422; error: { code: string; message: string; details?: string[] } };

/** One validated authoritative read, with no initialization, writes, or Jira calls. */
export async function exportProjectHtml(projectFile: string, expectedRevision?: string): Promise<ExportResult> {
  const loaded = await loadProject(projectFile, { initialize: false, validationLimits: EXPORT_VALIDATION_LIMITS });
  if (!loaded.ok)
    return {
      ok: false,
      status: loaded.error.limitExceeded ? 422 : 404,
      error: {
        code: loaded.error.limitExceeded ? 'export-too-large' : 'project-not-found',
        message: loaded.error.message,
        ...(loaded.error.details ? { details: loaded.error.details } : {})
      }
    };
  if (expectedRevision !== undefined && expectedRevision !== loaded.snapshot.revision)
    return {
      ok: false,
      status: 409,
      error: { code: 'revision-conflict', message: 'The project has changed. Reload it before exporting.' }
    };
  const snapshot: ExportSnapshot = {
    formatVersion: EXPORT_FORMAT_VERSION,
    viewerVersion: EXPORT_VIEWER_VERSION,
    exportedAt: new Date().toISOString(),
    revision: loaded.snapshot.revision,
    project: loaded.snapshot.project
  };
  if (new TextEncoder().encode(serializeExportSnapshot(snapshot)).byteLength > MAX_EXPORT_JSON_BYTES)
    return {
      ok: false,
      status: 422,
      error: { code: 'export-too-large', message: 'The serialized snapshot exceeds the 5 MB export limit.' }
    };
  return {
    ok: true,
    revision: snapshot.revision,
    html: renderExportHtml(snapshot, { javascript: viewerJavascript, css: viewerCss })
  };
}
