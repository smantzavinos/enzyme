import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Merge conditional class lists while letting later Tailwind utilities win. */
export function cn(...classes: ClassValue[]): string {
  return twMerge(clsx(classes));
}
