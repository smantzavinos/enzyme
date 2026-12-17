<script lang="ts">
  import { allowed, complete, plain, type BacklogContext, type Card } from '$lib/backlog';
  import { selectClass } from './ui/styles';
  import { cn } from '$lib/utils';
  let { ctx, x }: { ctx: BacklogContext; x: Card } = $props();
</script>

{#if allowed(x, 'attach')}
  <select
    aria-label={'Attach Epic to ' + x.key}
    class={cn(
      selectClass,
      'h-7 w-auto max-w-full px-2 text-xs',
      x.status === 'Backlog' && 'border-warning bg-warning-soft'
    )}
    disabled={ctx.busy}
    onchange={(e) => {
      const id = e.currentTarget.value;
      e.currentTarget.value = '';
      if (id) void ctx.change(x, 'attach', id);
    }}
  >
    <option value="">{x.status === 'Backlog' ? '⚠ Orphan / No Epic' : 'Attach Epic'}</option>
    {#each ctx.epics.filter((e) => !complete(e) && plain(e.fields.Driver) !== 'Bot') as e (e.id)}<option value={e.id}
        >#{e.ref.number} {e.title}</option
      >{/each}
  </select>
{/if}
