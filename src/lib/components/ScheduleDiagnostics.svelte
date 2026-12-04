<script lang="ts">
  import { CircleAlert, TriangleAlert } from '@lucide/svelte';
  import { panelClass } from '$lib/components/ui/styles';
  import type { ScheduleDiagnostic } from '$lib/scheduling';
  import { cn } from '$lib/utils';

  let { diagnostics }: { diagnostics: ScheduleDiagnostic[] } = $props();
</script>

<section class={cn(panelClass, 'shrink-0 p-4')} aria-labelledby="diagnostics-heading">
  <div class="mb-2 flex items-center gap-2">
    <TriangleAlert class="size-4 text-warning" aria-hidden="true" />
    <h2 id="diagnostics-heading" class="text-sm font-semibold tracking-tight">Schedule diagnostics</h2>
  </div>
  <ul class="space-y-1.5">
    {#each diagnostics as diagnostic, index (`${diagnostic.code}-${diagnostic.itemId ?? ''}-${index}`)}
      <li
        class={cn(
          'flex items-start gap-2 rounded-lg px-2.5 py-2 text-xs leading-relaxed',
          diagnostic.severity === 'error' ? 'bg-destructive-soft text-destructive' : 'bg-warning-soft text-warning'
        )}
      >
        <CircleAlert class="mt-px size-3.5 shrink-0" aria-hidden="true" />
        <span>{diagnostic.message}</span>
      </li>
    {/each}
  </ul>
</section>
