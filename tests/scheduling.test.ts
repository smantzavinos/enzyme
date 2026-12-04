import { describe, expect, it } from 'vitest';
import rawSeed from '../data/example-project.json';
import { calculateSchedule } from '../src/lib/scheduling';
import { validateProject } from '../src/lib/validation';
import type { WbsProject } from '../src/lib/wbs';

function seedProject(): WbsProject {
  const validation = validateProject(structuredClone(rawSeed));
  if (!validation.ok) throw new Error(validation.errors.join('; '));
  return validation.value;
}

describe('forward scheduling', () => {
  it('schedules group dependencies, milestones, and non-working dates', () => {
    const project = seedProject();
    const schedule = calculateSchedule(project);
    expect(schedule.diagnostics).toEqual([]);
    expect(schedule.items[project.items[0].id]).toMatchObject({
      startDate: '2026-08-03',
      finishDate: '2026-08-04',
      group: true
    });
    expect(schedule.items[project.items[0].children[1].id]).toMatchObject({
      startDate: '2026-08-04',
      finishDate: '2026-08-04',
      milestone: true
    });
    expect(schedule.items[project.items[1].id]).toMatchObject({
      startDate: '2026-08-04',
      startOffsetDays: 1.5,
      finishDate: '2026-08-10'
    });
  });

  it('shows a finish-to-start milestone on its predecessor inclusive finish date', () => {
    const project = seedProject();
    const predecessor = project.items[0].children[0];
    const milestone = project.items[0].children[1];
    predecessor.durationDays = 1;

    const scheduledMilestone = calculateSchedule(project).items[milestone.id];
    expect(scheduledMilestone).toMatchObject({
      startDate: '2026-08-03',
      finishDate: '2026-08-03',
      startOffsetDays: 1,
      finishOffsetDays: 1,
      milestone: true
    });
  });

  it('ignores a group own duration while it has children', () => {
    const project = seedProject();
    const before = calculateSchedule(project).items[project.items[0].id];
    project.items[0].durationDays = 100;
    expect(calculateSchedule(project).items[project.items[0].id]).toEqual(before);
  });

  it('supports start-to-start lag and start-no-earlier-than', () => {
    const project = seedProject();
    const firstLeaf = project.items[0].children[0];
    const delivery = project.items[1];
    delivery.dependencies = [{ predecessorId: firstLeaf.id, type: 'start-to-start', lagDays: 1 }];
    delivery.constraint = { type: 'start-no-earlier-than', date: '2026-08-06' };
    const schedule = calculateSchedule(project);
    expect(schedule.items[delivery.id].startDate).toBe('2026-08-06');
    expect(schedule.items[delivery.id].reason).toEqual({
      type: 'constraint',
      itemId: delivery.id,
      date: '2026-08-06'
    });
  });

  it('reports deterministic missed-deadline warnings for leaves, milestones, and derived groups without shifting dates', () => {
    const project = seedProject();
    const baseline = calculateSchedule(project);
    const group = project.items[0];
    const leaf = group.children[0];
    const milestone = group.children[1];
    const delivery = project.items[1];
    group.deadline = '2026-08-03';
    leaf.deadline = '2026-08-03';
    milestone.deadline = '2026-08-03';
    delivery.deadline = baseline.items[delivery.id].finishDate;

    const schedule = calculateSchedule(project);
    expect(schedule.items[group.id]).toEqual(baseline.items[group.id]);
    expect(schedule.items[leaf.id]).toEqual(baseline.items[leaf.id]);
    expect(schedule.items[milestone.id]).toEqual(baseline.items[milestone.id]);
    expect(schedule.items[delivery.id]).toEqual(baseline.items[delivery.id]);
    expect(schedule.diagnostics.filter((diagnostic) => diagnostic.code === 'missed-deadline')).toEqual([
      {
        severity: 'warning',
        code: 'missed-deadline',
        itemId: group.id,
        deadline: '2026-08-03',
        finishDate: '2026-08-04',
        message: '“Define scope” finishes on 2026-08-04, after its deadline of 2026-08-03.'
      },
      {
        severity: 'warning',
        code: 'missed-deadline',
        itemId: leaf.id,
        deadline: '2026-08-03',
        finishDate: '2026-08-04',
        message: '“Gather requirements” finishes on 2026-08-04, after its deadline of 2026-08-03.'
      },
      {
        severity: 'warning',
        code: 'missed-deadline',
        itemId: milestone.id,
        deadline: '2026-08-03',
        finishDate: '2026-08-04',
        message: '“Scope approved” finishes on 2026-08-04, after its deadline of 2026-08-03.'
      }
    ]);
  });

  it('gates every entry task when a dependency targets a group', () => {
    const project = seedProject();
    const delivery = project.items[1];
    const group = project.items[0];
    const parallel = {
      id: '66666666-6666-4666-8666-666666666666',
      title: 'Parallel entry',
      durationDays: 1,
      dependencies: [],
      children: []
    };
    group.children.push(parallel);
    group.dependencies = [{ predecessorId: delivery.id, type: 'start-to-start', lagDays: 1 }];
    delivery.dependencies = [];
    const schedule = calculateSchedule(project);
    expect(schedule.items[group.children[0].id].startDate).toBe('2026-08-04');
    expect(schedule.items[parallel.id].startDate).toBe('2026-08-04');
  });

  it('reports aggregate cycles and hierarchy dependencies', () => {
    const cyclic = seedProject();
    cyclic.items[0].dependencies = [{ predecessorId: cyclic.items[1].id, type: 'finish-to-start', lagDays: 0 }];
    expect(calculateSchedule(cyclic).diagnostics.some((diagnostic) => diagnostic.code === 'dependency-cycle')).toBe(
      true
    );

    const hierarchy = seedProject();
    hierarchy.items[0].dependencies = [
      { predecessorId: hierarchy.items[0].children[0].id, type: 'finish-to-start', lagDays: 0 }
    ];
    expect(
      calculateSchedule(hierarchy).diagnostics.some((diagnostic) => diagnostic.code === 'hierarchy-dependency')
    ).toBe(true);
  });
});
