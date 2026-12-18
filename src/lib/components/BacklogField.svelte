<script lang="ts">
  import { allowed, fieldValue, type BacklogContext, type Card, type Field } from '$lib/backlog';
  import { cn } from '$lib/utils';
  import { selectClass } from './ui/styles';

  let { ctx, x, field }: { ctx: BacklogContext; x: Card; field: Field } = $props();
  const current = $derived(fieldValue(x, field));
  const schema = $derived(
    field === 'Fix version'
      ? ctx.fixVersionField
      : ctx.board.fields.find((f) => f.name.toLowerCase() === field.toLowerCase())
  );
  const values = $derived(schema?.options?.map((option) => option.name) ?? []);
  const editable = $derived(allowed(x, field, 'Human'));
  const control = cn(selectClass, 'h-7 w-auto max-w-full min-w-0 px-2 text-xs');
  function change(el: HTMLInputElement | HTMLSelectElement) {
    const value = el.value.trim();
    el.value = current;
    if (value && value !== current) void ctx.change(x, field, value);
  }
</script>

{#if editable && values.length}
  <select
    aria-label={field + ' for ' + x.key}
    disabled={ctx.busy}
    class={cn(control, 'max-w-44', !current && 'border-warning bg-warning-soft')}
    value={current}
    onchange={(e) => change(e.currentTarget)}
  >
    {#if !current || !values.includes(current)}<option value={current}>{current || 'No ' + field}</option>{/if}
    {#each values as value (value)}<option {value}>{value}</option>{/each}</select
  >
{:else if editable && schema?.dataType === 'text'}
  <input
    class={control}
    aria-label={field + ' for ' + x.key}
    placeholder={'No ' + field}
    value={current}
    disabled={ctx.busy}
    onchange={(e) => change(e.currentTarget)}
  />
{:else if field === 'Fix version'}
  <span>{current || 'Unscheduled'}</span>
{/if}
