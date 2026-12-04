import { describe, expect, it } from 'vitest';
import { describeDuration, formatDerivedEffortDays } from '../src/lib/explain';
import type { WbsItem } from '../src/lib/wbs';

function item(id: string, durationDays: number, children: WbsItem[] = []): WbsItem {
  return { id, title: id, durationDays, dependencies: [], children };
}

describe('duration display', () => {
  it('sums nested leaf Number representations exactly for derived effort labels', () => {
    const nested = item('group', 99, [
      item('nested', 88, [item('one tenth', 0.1), item('two tenths', 0.2)]),
      item('milestone', 0)
    ]);

    expect(formatDerivedEffortDays(nested)).toBe('0.3');
    expect(formatDerivedEffortDays(item('tiny group', 99, [item('tiny', 1e-13)]))).toBe('1e-13');
    expect(formatDerivedEffortDays(item('high precision', 99, [item('precise', 0.12345678901234566)]))).toBe(
      '0.12345678901234566'
    );
    expect(formatDerivedEffortDays(item('zero', 99, [item('negative zero', -0)]))).toBe('0');
  });

  it('retains exact leaf-duration labels', () => {
    expect(describeDuration(1e-13, false)).toBe('1e-13d');
  });
});
