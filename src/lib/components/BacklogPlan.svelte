<script lang="ts">
  import { Bot, Undo2 } from '@lucide/svelte';
  import {
    allowed,
    bot,
    choices,
    effort,
    fieldValue,
    percent,
    shaping,
    version,
    type BacklogContext,
    type Card,
    type Field
  } from '$lib/backlog';
  import { formatDwellDuration } from '$lib/github';
  import { cn } from '$lib/utils';
  import Button from './ui/Button.svelte';
  import Chip from './ui/Chip.svelte';
  import { panelClass, selectClass } from './ui/styles';
  import BacklogCard from './BacklogCard.svelte';
  import BacklogAttach from './BacklogAttach.svelte';
  let { ctx, assign }: { ctx: BacklogContext; assign: (x: Card, handle: string) => Promise<void> } = $props();
  let step = $state(2),
    filters = $state<Record<string, string>>({}),
    drivers = $state<Record<string, string>>({});
  const inbox = $derived(ctx.open.filter((x) => x.status === 'Inbox')),
    groom = $derived(ctx.open.filter((x) => x.status === 'Backlog'));
  const progress = $derived(new Map(ctx.epics.map((x) => [x.id, percent(ctx.tree.leaves(x))])));
  const completion = (x: Card) => progress.get(ctx.tree.epic(x)?.id ?? '') ?? 0;
  const options = $derived({
    Priority: choices(ctx.board.fields, 'Priority'),
    Driver: ['Human', 'Bot'],
    'Fix version': ctx.versions,
    Epic: ctx.epics.map((e) => e.key).concat('No Epic')
  });
  const pool = $derived(
    ctx.open
      .filter(
        (x) =>
          allowed(x, 'commit') &&
          (!filters.Priority || x.fields.Priority === filters.Priority) &&
          (!filters.Driver || fieldValue(x, 'Driver') === filters.Driver) &&
          (!filters['Fix version'] || version(x) === filters['Fix version']) &&
          (!filters.Epic || (ctx.tree.epic(x)?.key ?? 'No Epic') === filters.Epic)
      )
      .sort((a, b) => completion(b) - completion(a))
  );
  const loads = $derived(
    ['@bots', ...ctx.handles, '']
      .map((id) => ({
        id,
        cards: ctx.work.filter((x) => (bot(x) ? id === '@bots' : id ? x.assignees.includes(id) : !x.assignees.length))
      }))
      .filter((g) => g.id || g.cards.length)
  );
  const select = cn(selectClass, 'h-7 w-auto max-w-full min-w-0 px-2 text-xs');
  function changeField(el: HTMLSelectElement, x: Card, k: Field) {
    const value = el.value;
    el.value = fieldValue(x, k);
    if (value) void ctx.change(x, k, value);
  }
</script>

{#snippet editor(x: Card, k: Field)}
  {@const current = fieldValue(x, k)}{@const values = choices(ctx.board.fields, k)}
  {#if allowed(x, k, 'Human') && values.length}
    <select
      aria-label={k + ' for ' + x.key}
      disabled={ctx.busy}
      class={cn(select, 'max-w-44', !current && 'border-warning bg-warning-soft')}
      value={current}
      onchange={(e) => changeField(e.currentTarget, x, k)}
    >
      {#if !current || !values.includes(current)}<option value={current}>{current || 'No ' + k}</option>{/if}
      {#each values as value (value)}<option {value}>{value}</option>{/each}</select
    >
  {:else if allowed(x, k, 'Human') && ctx.board.fields.some((f) => f.name === k && f.dataType === 'text')}
    <input
      class={select}
      aria-label={k + ' for ' + x.key}
      placeholder={'No ' + k}
      value={current}
      disabled={ctx.busy}
      onchange={(e) => {
        const v = e.currentTarget.value;
        e.currentTarget.value = current;
        if (v.trim()) void ctx.change(x, k, v);
      }}
    />
  {/if}
{/snippet}
<div class="flex w-fit flex-wrap gap-1 rounded-lg border bg-surface-muted p-0.5">
  {#each [`1. Inbox (${inbox.length})`, `2. Groom (${groom.length})`, '3. Commit (Ready → Up next)'] as label, i (i)}<Button
      size="sm"
      variant={step === i ? 'primary' : 'ghost'}
      aria-pressed={step === i}
      onclick={() => (step = i)}>{label}</Button
    >{/each}
</div>
{#if step !== 2}
  <section class={[panelClass, 'divide-y']}>
    <h2 class="bg-surface-muted/50 px-4 py-3 font-semibold uppercase">{step ? 'Backlog' : 'Inbox'}</h2>
    {#each step ? groom : inbox as x (x.id)}<BacklogCard {ctx} {x}>
        {#if !step}<span class="text-muted-foreground"
            >{x.author} · {formatDwellDuration(Math.max(0, (Date.now() - Date.parse(x.created)) / 3600000))} old</span
          >
          <BacklogAttach {ctx} {x} />
          <select class={select} aria-label={'Accept driver for ' + x.key} bind:value={drivers[x.id]}
            ><option value="Human">Human</option>{#if allowed(x, 'accept', 'Bot')}<option value="Bot">Bot</option
              >{/if}</select
          >
          <Button
            size="sm"
            variant="primary"
            disabled={ctx.busy}
            onclick={() => ctx.change(x, 'accept', drivers[x.id] || 'Human')}>Accept → Backlog</Button
          >
          <Button size="sm" disabled={ctx.busy} onclick={() => ctx.change(x, 'later')}>Later</Button><Button
            size="sm"
            disabled={ctx.busy}
            onclick={() => ctx.change(x, 'cancel')}>Cancel</Button
          >
        {:else}
          <div class="flex min-w-0 flex-wrap gap-2">
            {#each shaping as k (k)}{@render editor(x, k)}{/each}<BacklogAttach {ctx} {x} />
          </div>
          <Button
            size="sm"
            variant="primary"
            disabled={ctx.busy || !allowed(x, 'ready')}
            title="Requires priority, fix version and, for leaves, size and parent"
            onclick={() => ctx.change(x, 'ready')}>Mark Ready →</Button
          >
        {/if}</BacklogCard
      >
    {:else}<p class="p-4 text-muted-foreground">Nothing to process.</p>{/each}
  </section>
{:else}
  <div class="grid items-start gap-3 md:grid-cols-2">
    <section class={[panelClass, 'min-w-0 divide-y']}>
      <h2 class="flex items-center gap-2 bg-surface-muted/50 px-4 py-3 font-semibold uppercase">
        Shaped Pool <Chip tone="success">Ready · {pool.length}</Chip>
      </h2>
      <div class="grid grid-cols-2 gap-2 p-3 xl:grid-cols-4">
        {#each Object.entries(options) as [name, values] (name)}<select
            class={select}
            aria-label={'Filter by ' + name}
            bind:value={filters[name]}
            ><option value="">{name}</option>{#each values as v (v)}<option value={v}>{v}</option>{/each}</select
          >{/each}
      </div>
      {#each pool as x (x.id)}<BacklogCard {ctx} {x}>
          <Chip tone={ctx.tree.epic(x) ? 'neutral' : 'warning'}
            >{ctx.tree.epic(x) ? completion(x) + '% done' : 'No Epic'}</Chip
          >
          {#if bot(x)}{@render editor(x, 'Bot approvals')}{:else}
            <select
              aria-label={'Assign ' + x.key}
              class={select}
              disabled={ctx.busy}
              value={x.assignees[0] ?? ''}
              onchange={(e) => {
                const value = e.currentTarget.value;
                e.currentTarget.value = x.assignees[0] ?? '';
                if (value) void assign(x, value);
              }}
              ><option value="">Assign…</option>{#each ctx.handles as h (h)}<option value={h}>{ctx.name(h)}</option
                >{/each}</select
            >{/if}
          <Button size="sm" variant="primary" disabled={ctx.busy} onclick={() => ctx.change(x, 'commit')}
            >Commit →</Button
          >
        </BacklogCard>{:else}<p class="p-4 text-muted-foreground">No matching Ready issues.</p>{/each}
    </section>
    <section class={[panelClass, 'min-w-0 divide-y']}>
      <h2 class="bg-surface-muted/50 px-4 py-3 font-semibold uppercase">
        Committed <span class="ml-2 font-normal text-muted-foreground normal-case">Up next + active load</span>
      </h2>
      {#each loads as group (group.id)}{@const queued = group.cards.filter((x) => x.status === 'Up next').length}
        <div class={group.id === '@bots' ? 'bg-primary-soft/50' : ''}>
          <h3 class="flex flex-wrap items-center gap-2 px-4 py-3 font-semibold">
            {#if group.id === '@bots'}<Bot class="size-4" /> Bot Queue <Chip tone="primary"
                >{effort(ctx.work).wip}/2 WIP</Chip
              >{:else}{group.id ? ctx.name(group.id) : 'Unassigned'}
              <Chip>{group.cards.length - queued} active</Chip>{/if}{queued} up next
          </h3>
          {#each group.cards as x (x.id)}<div class="flex items-center gap-2 px-4 pb-3">
              <button class="min-w-0 flex-1 cursor-pointer text-left hover:text-primary" onclick={() => ctx.inspect(x)}
                ><span class="font-mono text-primary">#{x.ref.number}</span> {x.title}</button
              ><Chip>{x.status}</Chip>{#if allowed(x, 'return')}<Button
                  variant="ghost"
                  size="sm"
                  aria-label={'Return ' + x.key + ' to Ready'}
                  disabled={ctx.busy}
                  onclick={() => ctx.change(x, 'return')}><Undo2 class="size-4" /></Button
                >{/if}
            </div>{/each}
        </div>
      {/each}
    </section>
  </div>
{/if}
