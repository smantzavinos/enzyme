/** Shared control styling so every form surface in the app looks identical. */
export const inputClass =
  'h-9 w-full rounded-lg border border-border-strong bg-surface px-3 text-sm text-foreground shadow-xs transition-colors placeholder:text-muted-foreground/70 focus-visible:border-primary focus-visible:outline-ring disabled:opacity-50';

export const textareaClass =
  'min-h-24 w-full rounded-lg border border-border-strong bg-surface px-3 py-2 text-sm text-foreground shadow-xs transition-colors placeholder:text-muted-foreground/70 focus-visible:border-primary focus-visible:outline-ring disabled:opacity-50';

// Keep the native indicator so it follows the document color scheme. Arbitrary
// background-position utilities are intentionally avoided: tailwind-merge can
// treat them as conflicting with `bg-surface` and make composed selects transparent.
export const selectClass = `${inputClass} cursor-pointer pr-9`;

export const panelClass = 'rounded-xl border border-border bg-surface shadow-xs';
