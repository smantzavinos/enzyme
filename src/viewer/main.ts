import { mount } from 'svelte';
import '@fontsource-variable/inter';
import '../app.css';
import PlanView from '../lib/components/PlanView.svelte';
import { EXPORT_SNAPSHOT_ID, MAX_EXPORT_JSON_BYTES, parseExportSnapshot } from '../lib/export-snapshot';

const target = document.getElementById('enzyme-viewer');
if (!target) throw new Error('Missing viewer container.');

try {
  const text = document.getElementById(EXPORT_SNAPSHOT_ID)?.textContent;
  if (!text) throw new Error('Missing project snapshot.');
  if (new TextEncoder().encode(text).byteLength > MAX_EXPORT_JSON_BYTES)
    throw new Error('Project snapshot is too large.');
  const input: unknown = JSON.parse(text);
  const snapshot = parseExportSnapshot(input);
  document.title = `${snapshot.project.title} — Enzyme read-only plan`;
  target.replaceChildren();
  mount(PlanView, {
    target,
    props: {
      data: { ok: true, project: snapshot.project, revision: snapshot.revision, projects: [], selectedProject: '' },
      metadata: snapshot
    }
  });
} catch (reason) {
  target.setAttribute('role', 'alert');
  target.textContent = `Could not open this plan: ${reason instanceof Error ? reason.message : 'Invalid snapshot.'}`;
}
