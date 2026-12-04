<script lang="ts" module>
  export type ChipTone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'info';
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import { cn } from '$lib/utils';

  let {
    tone = 'neutral',
    class: className,
    children
  }: { tone?: ChipTone; class?: string; children: Snippet } = $props();

  const tones: Record<ChipTone, string> = {
    neutral: 'bg-surface-muted text-muted-foreground border-border',
    primary: 'bg-primary-soft text-accent-foreground border-transparent',
    success: 'bg-success-soft text-success border-transparent',
    warning: 'bg-warning-soft text-warning border-transparent',
    danger: 'bg-destructive-soft text-destructive border-transparent',
    info: 'bg-info-soft text-info border-transparent'
  };
</script>

<span
  class={cn(
    'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[0.7rem] leading-none font-medium tracking-wide whitespace-nowrap',
    tones[tone],
    className
  )}
>
  {@render children()}
</span>
