import { describe, expect, it } from 'vitest';
import rawSeed from '../data/example-project.json';
import { GanttSvgTooLargeError, renderGanttSvg } from '../src/lib/gantt-svg';
import { buildPlannedGantt, parsePlannedGanttResponse } from '../src/lib/planned-gantt';
import { calculateSchedule } from '../src/lib/scheduling';
import { validateProject } from '../src/lib/validation';

const validation = validateProject(rawSeed);
if (!validation.ok) throw new Error(validation.errors.join('; '));
const seed = validation.value;

function fixture() {
  const project = structuredClone(seed);
  const schedule = calculateSchedule(project);
  const built = buildPlannedGantt(project, 'sha256:test', schedule);
  return { project, schedule, ...built };
}

describe('planned Gantt API model', () => {
  it('exposes the complete numbered hierarchy and scheduling semantics without pixels', () => {
    const { project } = fixture();
    project.items[0].deadline = '2026-08-03';
    const gantt = buildPlannedGantt(project, 'sha256:test', calculateSchedule(project)).gantt;
    expect(gantt).toMatchObject({
      schemaVersion: 1,
      projectId: project.projectId,
      revision: 'sha256:test',
      projectStart: project.schedule.startDate
    });
    expect(gantt.rows.map((row) => row.number)).toEqual(['1', '1.1', '1.2', '2']);
    expect(gantt.rows[0]).toMatchObject({
      kind: 'group',
      depth: 1,
      deadline: '2026-08-03',
      durationDays: 1.5,
      percentComplete: 0,
      status: 'not-started'
    });
    expect(gantt.diagnostics).toContainEqual({
      severity: 'warning',
      code: 'missed-deadline',
      itemId: project.items[0].id,
      deadline: '2026-08-03',
      finishDate: '2026-08-04',
      message: '“Define scope” finishes on 2026-08-04, after its deadline of 2026-08-03.'
    });
    expect(gantt.rows[1]).toMatchObject({ parentId: project.items[0].id, kind: 'task', depth: 2 });
    expect(gantt.rows[2]).toMatchObject({ kind: 'milestone' });
    expect(gantt.rows[0]).not.toHaveProperty('x');
    expect(gantt.rows[0]).not.toHaveProperty('width');
  });

  it('runtime-validates successful responses and rejects inconsistent shapes', () => {
    const { gantt } = fixture();
    expect(parsePlannedGanttResponse({ ok: true, gantt })).toEqual({
      ok: true,
      value: { ok: true, gantt }
    });
    expect(parsePlannedGanttResponse({ ok: true, gantt: { ...gantt, rows: [{ itemId: 42 }] } }).ok).toBe(false);
    expect(
      parsePlannedGanttResponse({
        ok: false,
        error: { code: 'project-not-found', message: 'Missing.', details: ['Invalid schema.'] }
      })
    ).toEqual({
      ok: true,
      value: {
        ok: false,
        error: { code: 'project-not-found', message: 'Missing.', details: ['Invalid schema.'] }
      }
    });
    expect(
      parsePlannedGanttResponse({
        ok: true,
        gantt: { ...gantt, rows: [{ ...gantt.rows[0], durationDays: -1 }] }
      }).ok
    ).toBe(false);
    expect(
      parsePlannedGanttResponse({
        ok: true,
        gantt: { ...gantt, rows: [{ ...gantt.rows[0], deadline: '2026-02-30' }] }
      }).ok
    ).toBe(false);
    expect(
      parsePlannedGanttResponse({
        ok: true,
        gantt: { ...gantt, diagnostics: [{ severity: 'error', code: 'made-up', message: 'Bad.' }] }
      }).ok
    ).toBe(false);
    expect(
      parsePlannedGanttResponse({
        ok: true,
        gantt: { ...gantt, diagnostics: [{ severity: 'warning', code: 'missed-deadline', message: 'Bad.' }] }
      }).ok
    ).toBe(false);
    const missedDeadline = {
      severity: 'warning',
      code: 'missed-deadline',
      itemId: gantt.rows[0].itemId,
      deadline: '2026-08-03',
      finishDate: '2026-08-04',
      message: 'Late.'
    } as const;
    expect(
      parsePlannedGanttResponse({
        ok: true,
        gantt: { ...gantt, diagnostics: [{ ...missedDeadline, severity: 'error' }] }
      }).ok
    ).toBe(false);
    expect(
      parsePlannedGanttResponse({
        ok: true,
        gantt: { ...gantt, diagnostics: [{ ...missedDeadline, finishDate: missedDeadline.deadline }] }
      }).ok
    ).toBe(false);
    expect(
      parsePlannedGanttResponse({
        ok: true,
        gantt: { ...gantt, diagnostics: [{ ...missedDeadline, finishDate: '2026-08-02' }] }
      }).ok
    ).toBe(false);
    expect(parsePlannedGanttResponse({ ok: true, gantt: { ...gantt, diagnostics: [missedDeadline] } }).ok).toBe(true);
  });
});

describe('standalone Gantt SVG', () => {
  it('renders labels, timeline geometry, and dependencies in one deterministic image', () => {
    const { project, schedule, rows } = fixture();
    const svg = renderGanttSvg(project, schedule, rows, { zoom: 'week', width: 1000, theme: 'light' });
    expect(svg).toMatch(/^<\?xml[^]*<svg /);
    expect(svg).toContain('Work breakdown structure');
    expect(svg).toContain(project.items[0].title);
    expect(svg).toContain('marker-end="url(#arrow)"');
    expect(svg).toContain('width="1000"');
    expect(svg).toMatch(/font-weight="600"[^>]*>1[ ]{2}Define scope<\/text>/);
    expect(svg).toMatch(/font-weight="400"[^>]*>1\.1[ ]{2}Gather requirements<\/text>/);
    expect(svg).toMatch(/font-weight="400"[^>]*>1\.2[ ]{2}Scope approved<\/text>/);
    expect(renderGanttSvg(project, schedule, rows, { zoom: 'week', width: 1000, theme: 'light' })).toBe(svg);
  });

  it('rejects output that would exceed the bounded renderer', () => {
    const { project, schedule, rows } = fixture();
    const pathological = { ...schedule, projectFinish: '2099-12-31' };
    expect(() => renderGanttSvg(project, pathological, rows, { zoom: 'day', width: 900, theme: 'light' })).toThrow(
      GanttSvgTooLargeError
    );
  });

  it('escapes user-owned text as valid XML', () => {
    const { project, schedule, rows } = fixture();
    project.title = 'Plan <A&B> "quoted"\u0001';
    project.items[0].title = 'Scope <unsafe> & validate';
    rows[0].item.title = project.items[0].title;
    const svg = renderGanttSvg(project, schedule, rows, { zoom: 'day', width: 900, theme: 'dark' });
    expect(svg).toContain('Plan &lt;A&amp;B&gt; &quot;quoted&quot;�');
    expect(svg).toContain('Scope &lt;unsafe&gt; &amp; validate');
    expect(svg).not.toContain('<unsafe>');
    expect(svg).not.toContain('\u0001');
    expect(new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector('parsererror')).toBeNull();
  });
});
