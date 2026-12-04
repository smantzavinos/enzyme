import { describe, expect, it } from 'vitest';
import { renderExportHtml, serializeExportSnapshot } from '../src/lib/export-html';
import {
  EXPORT_FORMAT_VERSION,
  EXPORT_VIEWER_VERSION,
  EXPORT_VALIDATION_LIMITS,
  parseExportSnapshot,
  type ExportSnapshot
} from '../src/lib/export-snapshot';
import { validateProject } from '../src/lib/validation';
import { exportProject } from './fixtures/export-project';

const snapshot: ExportSnapshot = {
  formatVersion: EXPORT_FORMAT_VERSION,
  viewerVersion: EXPORT_VIEWER_VERSION,
  exportedAt: '2026-08-04T12:00:00.000Z',
  revision: 'sha256:test-revision',
  project: exportProject
};

describe('self-contained export serialization', () => {
  it('round-trips hostile text in an inert JSON element and escapes the document title', () => {
    const hostile = structuredClone(snapshot);
    hostile.project.title = '</title><script>alert("title")</script> & "Plan"';
    const serialized = serializeExportSnapshot(hostile);
    expect(serialized).not.toMatch(/[<>&\u2028\u2029]/);
    const input: unknown = JSON.parse(serialized);
    expect(parseExportSnapshot(input)).toEqual(hostile);
    const documentFragment = new DOMParser().parseFromString(
      renderExportHtml(hostile, { javascript: '/* trusted bundle */', css: 'body { color: black }' }),
      'text/html'
    );
    expect(documentFragment.querySelector('title')?.textContent).toBe(
      `${hostile.project.title} — Enzyme read-only plan`
    );
    expect(documentFragment.querySelectorAll('script')).toHaveLength(3);
    expect(documentFragment.querySelector('img')).toBeNull();
    expect(documentFragment.querySelector('#enzyme-plan-snapshot')?.textContent).toBe(serialized);
    expect(documentFragment.querySelector('script[src]')).toBeNull();
    expect(documentFragment.querySelector('link[href]')).toBeNull();
  });

  it.each([
    { ...snapshot, formatVersion: 2 },
    { ...snapshot, viewerVersion: '99.0.0' },
    { ...snapshot, exportedAt: 'not-a-date' },
    { ...snapshot, revision: '' },
    { ...snapshot, project: {} },
    { ...snapshot, jiraCredentials: 'must-not-be-included' }
  ])('rejects malformed or unsupported snapshots', (input) => {
    expect(() => parseExportSnapshot(input)).toThrow();
  });

  it('bounds pathological schedules before invoking the scheduler', () => {
    const huge = structuredClone(exportProject);
    huge.items[1].durationDays = 1e15;
    const validation = validateProject(huge, EXPORT_VALIDATION_LIMITS);
    expect(validation).toMatchObject({ ok: false, limitExceeded: true });
    expect(() => parseExportSnapshot({ ...snapshot, project: huge })).toThrow(/too large/);
  });

  it('bounds row counts without changing persisted validation policy', () => {
    const many = structuredClone(exportProject);
    many.items = Array.from({ length: EXPORT_VALIDATION_LIMITS.maxItems + 1 }, () =>
      structuredClone(exportProject.items[1])
    );
    expect(validateProject(many, EXPORT_VALIDATION_LIMITS)).toMatchObject({ ok: false, limitExceeded: true });
  });

  it('rejects build assets that could terminate an inline script or style', () => {
    expect(() => renderExportHtml(snapshot, { javascript: '</script>', css: '' })).toThrow(/unsafe HTML closing tag/);
    expect(() => renderExportHtml(snapshot, { javascript: '', css: '</STYLE>' })).toThrow(/unsafe HTML closing tag/);
  });
});
