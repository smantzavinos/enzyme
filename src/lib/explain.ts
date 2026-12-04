import type { ScheduleReason } from './scheduling';
import { findItem, itemPercentComplete, itemStatus, type WbsItem, type WbsProject, type WorkItemStatus } from './wbs';

/** Human-readable explanation of what pins an item to its calculated start. */
export function describeScheduleReason(project: WbsProject, reason: ScheduleReason): string {
  if (reason.type === 'project-start') return 'Project start';
  if (reason.type === 'constraint') {
    const owner = findItem(project, reason.itemId);
    return `Start-no-earlier-than on ${owner?.title ?? 'an item'} (${reason.date})`;
  }
  const predecessor = findItem(project, reason.predecessorId);
  const owner = findItem(project, reason.itemId);
  const relationship = reason.dependencyType === 'finish-to-start' ? 'finish-to-start' : 'start-to-start';
  return `${relationship} dependency from ${predecessor?.title ?? 'an item'} to ${owner?.title ?? 'an item'}`;
}

interface DecimalDuration {
  coefficient: bigint;
  scale: number;
}

/** Convert a finite duration's canonical Number representation into a decimal value. */
function decimalDuration(durationDays: number): DecimalDuration {
  const [mantissa, exponentText] = durationDays.toString().toLowerCase().split('e');
  const exponent = exponentText === undefined ? 0 : Number(exponentText);
  const [whole, fraction = ''] = mantissa.split('.');
  const digits = `${whole}${fraction}`.replace(/^0+/, '') || '0';
  const unscaled = BigInt(digits);
  const rawScale = fraction.length - exponent;
  if (rawScale >= 0) return { coefficient: unscaled, scale: rawScale };
  return { coefficient: unscaled * 10n ** BigInt(-rawScale), scale: 0 };
}

function normalizeDecimal({ coefficient, scale }: DecimalDuration): DecimalDuration {
  if (coefficient === 0n) return { coefficient: 0n, scale: 0 };
  let normalizedCoefficient = coefficient;
  let normalizedScale = scale;
  while (normalizedScale > 0 && normalizedCoefficient % 10n === 0n) {
    normalizedCoefficient /= 10n;
    normalizedScale -= 1;
  }
  return { coefficient: normalizedCoefficient, scale: normalizedScale };
}

function formatDecimalDuration(decimal: DecimalDuration): string {
  const { coefficient, scale } = normalizeDecimal(decimal);
  if (coefficient === 0n) return '0';
  const digits = coefficient.toString();
  const exponent = digits.length - scale - 1;
  if (exponent < -6 || exponent >= 21) {
    const significant = digits.replace(/0+$/, '');
    const mantissa = significant.length === 1 ? significant : `${significant[0]}.${significant.slice(1)}`;
    return `${mantissa}e${exponent}`;
  }
  if (scale === 0) return digits;
  if (digits.length > scale) return `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
  return `0.${'0'.repeat(scale - digits.length)}${digits}`;
}

/**
 * Sum leaf Number.toString() decimals exactly for a derived group effort label.
 * This avoids binary arithmetic artifacts without imposing a precision cutoff.
 */
export function formatDerivedEffortDays(item: WbsItem): string {
  let total: DecimalDuration = { coefficient: 0n, scale: 0 };
  const addLeaves = (entry: WbsItem): void => {
    if (entry.children.length) {
      entry.children.forEach(addLeaves);
      return;
    }
    const duration = decimalDuration(entry.durationDays);
    if (duration.scale > total.scale) {
      total = { coefficient: total.coefficient * 10n ** BigInt(duration.scale - total.scale), scale: duration.scale };
    }
    const scaledDuration =
      duration.scale === total.scale
        ? duration.coefficient
        : duration.coefficient * 10n ** BigInt(total.scale - duration.scale);
    total = { ...total, coefficient: total.coefficient + scaledDuration };
  };
  addLeaves(item);
  return formatDecimalDuration(total);
}

/** Compact duration label used in the tree, chips, and chart tooltips. */
export function describeDuration(durationDays: number, isGroup: boolean): string {
  if (isGroup) return 'Group';
  if (durationDays === 0) return 'Milestone';
  return `${durationDays}d`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Short, unambiguous date label such as `10 Aug`. */
export function formatDayLabel(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) return date;
  return `${day} ${MONTHS[month - 1]}`;
}

export function formatPercentComplete(percent: number): string {
  const rounded = Math.round(percent);
  return `${rounded}%`;
}

export function formatItemStatus(status: WorkItemStatus): string {
  if (status === 'done') return 'Done';
  if (status === 'in-progress') return 'In progress';
  return 'Not started';
}

export function describeItemProgress(item: WbsItem): string {
  return `${formatItemStatus(itemStatus(item))} (${formatPercentComplete(itemPercentComplete(item))})`;
}
