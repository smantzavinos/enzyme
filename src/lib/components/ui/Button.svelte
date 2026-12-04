<script lang="ts" module>
  export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'link';
  export type ButtonSize = 'sm' | 'md' | 'icon';
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '$lib/utils';

  let {
    variant = 'secondary',
    size = 'md',
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & {
    variant?: ButtonVariant;
    size?: ButtonSize;
    class?: string;
    children: Snippet;
  } = $props();

  const variants: Record<ButtonVariant, string> = {
    primary:
      'bg-primary text-primary-foreground shadow-sm hover:brightness-110 active:brightness-95 disabled:hover:brightness-100',
    secondary:
      'bg-surface text-foreground border border-border-strong shadow-xs hover:bg-surface-muted active:bg-accent disabled:hover:bg-surface',
    ghost: 'text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:hover:bg-transparent',
    danger: 'bg-destructive text-white shadow-sm hover:brightness-110 active:brightness-95',
    link: 'text-primary underline-offset-4 hover:underline'
  };

  const sizes: Record<ButtonSize, string> = {
    sm: 'h-7 gap-1.5 rounded-md px-2.5 text-xs',
    md: 'h-9 gap-2 rounded-lg px-3.5 text-sm',
    icon: 'size-9 rounded-lg'
  };
</script>

<button
  {...rest}
  class={cn(
    'inline-flex cursor-pointer items-center justify-center font-medium whitespace-nowrap transition-[background,color,filter,box-shadow] duration-150 select-none',
    'focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50',
    variants[variant],
    sizes[size],
    className
  )}
>
  {@render children()}
</button>
