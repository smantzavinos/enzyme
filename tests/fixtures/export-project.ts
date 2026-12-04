import type { WbsProject } from '../../src/lib/wbs';

export const exportProject: WbsProject = {
  $schema: 'urn:enzyme:schema:wbs:2',
  schemaVersion: 2,
  projectId: '11111111-1111-4111-8111-111111111111',
  title: 'Offline review plan',
  schedule: { startDate: '2026-08-03', workingWeekdays: [2, 4], nonWorkingDates: ['2026-08-06'] },
  people: [{ id: '22222222-2222-4222-8222-222222222222', name: 'Ada' }],
  items: [
    {
      id: '33333333-3333-4333-8333-333333333333',
      title: 'Preparation',
      durationDays: 99,
      dependencies: [],
      notes: 'Preparation notes\nSecond line',
      labels: ['planning'],
      children: [
        {
          id: '44444444-4444-4444-8444-444444444444',
          title: 'Research',
          durationDays: 0.5,
          assigneeIds: ['22222222-2222-4222-8222-222222222222'],
          labels: ['review'],
          dependencies: [],
          children: []
        }
      ]
    },
    {
      id: '55555555-5555-4555-8555-555555555555',
      title: 'Implementation',
      durationDays: 2,
      dependencies: [{ predecessorId: '44444444-4444-4444-8444-444444444444', type: 'finish-to-start', lagDays: 1 }],
      percentComplete: 50,
      deadline: '2026-08-10',
      jira: { issueKey: 'PLAN-123' },
      constraint: { type: 'start-no-earlier-than', date: '2026-08-11' },
      notes:
        '</script><script>window.pwned = true</script><img src="https://example.invalid/track" onerror="alert(1)">\nUnicode: α & β \u2028 \u2029',
      children: []
    }
  ]
};
