<script lang="ts">
  import type { Snippet } from 'svelte';
  import { cn } from '$lib/utils';

  let {
    label,
    hint,
    class: className,
    children
  }: { label: string; hint?: string; class?: string; children: Snippet } = $props();
</script>

<div class={cn('block', className)}>
  <!-- The hint sits outside <label> so it never pollutes the accessible name. -->
  <label class="block">
    <span class="mb-1 block text-xs font-medium tracking-wide text-muted-foreground">{label}</span>
    {@render children()}
  </label>
  {#if hint}
    <p class="mt-1 text-xs text-muted-foreground">{hint}</p>
  {/if}
</div>
