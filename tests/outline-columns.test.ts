import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OUTLINE_COLUMNS,
  moveOutlineColumn,
  outlineGridTemplate,
  parseOutlineColumns,
  parseOutlineLayout,
  setOutlineColumnWidth,
  toggleOutlineColumn
} from '../src/lib/outline-columns';

describe('outline column preferences', () => {
  it('defaults to progress and effort, and can migrate a legacy Jira toggle', () => {
    expect(parseOutlineColumns(null)).toEqual(DEFAULT_OUTLINE_COLUMNS);
    expect(parseOutlineColumns('not-json')).toEqual(['percent', 'duration']);
    expect(parseOutlineColumns(null, true)).toEqual(['percent', 'duration', 'jira']);
    expect(parseOutlineColumns('["assignees","dates","assignees","nope"]')).toEqual(['assignees', 'dates']);
    expect(
      parseOutlineLayout('{"columns":["percent","dates"],"widths":{"dates":200,"nope":1,"percent":"wide"}}')
    ).toEqual({
      columns: ['percent', 'dates'],
      widths: { dates: 200 }
    });
  });

  it('toggles visibility by appending and removes without reordering the rest', () => {
    expect(toggleOutlineColumn(['percent', 'duration'], 'assignees', true)).toEqual([
      'percent',
      'duration',
      'assignees'
    ]);
    expect(toggleOutlineColumn(['percent', 'assignees', 'duration'], 'assignees', false)).toEqual([
      'percent',
      'duration'
    ]);
  });

  it('moves a visible column among its neighbors', () => {
    expect(moveOutlineColumn(['percent', 'duration', 'jira'], 'jira', -1)).toEqual(['percent', 'jira', 'duration']);
    expect(moveOutlineColumn(['percent', 'duration'], 'percent', -1)).toEqual(['percent', 'duration']);
    expect(moveOutlineColumn(['percent', 'duration'], 'duration', 1)).toEqual(['percent', 'duration']);
  });

  it('uses the same fixed tracks for every row instead of content-sized columns', () => {
    expect(outlineGridTemplate(['percent', 'dates', 'duration'])).toBe('minmax(0, 1fr) 72px 156px 68px');
    expect(outlineGridTemplate(['dates'], { dates: 200 })).toBe('minmax(0, 1fr) 200px');
    expect(setOutlineColumnWidth({}, 'percent', 72)).toEqual({});
    expect(setOutlineColumnWidth({}, 'percent', 80)).toEqual({ percent: 80 });
    expect(setOutlineColumnWidth({ percent: 80 }, 'percent', 10)).toEqual({ percent: 48 });
  });
});
