<script lang="ts">
  import { Bot, Activity, GitMerge } from '@lucide/svelte';
  import BacklogMerges from './BacklogMerges.svelte';
  import {
    activeStages,
    flow,
    allowed,
    effort,
    stale,
    blocked,
    bot,
    percent,
    type BacklogContext,
    type Card
  } from '$lib/backlog';
  import Button from './ui/Button.svelte';
  import Chip from './ui/Chip.svelte';
  import { panelClass } from './ui/styles';
  import BacklogCard from './BacklogCard.svelte';
  let {
    ctx,
    lens = $bindable(),
    mergeHours = $bindable()
  }: { ctx: BacklogContext; lens: string; mergeHours: number } = $props();
  const pipeline = $derived(effort(ctx.open));
  const bots = $derived(pipeline.bots.filter((x) => flow.includes(x.status ?? '')));
  const running = $derived(ctx.open.filter((x) => activeStages.includes(x.status ?? '') || x.status === 'Your turn'));
  const byEpic = $derived(lens === 'By Epic');
  const groups = $derived.by(() => {
    if (byEpic)
      return [...new Set(running.map((x) => ctx.tree.epic(x)?.id ?? ''))].map((id) => ({
        id,
        name: ctx.tree.index.get(id)?.title ?? 'No Epic',
        items: running.filter((x) => (ctx.tree.epic(x)?.id ?? '') === id)
      }));
    return [...ctx.handles, '', '@bots']
      .map((id) => ({
        id,
        name: id === '@bots' ? 'Bot Pipeline' : id ? ctx.name(id) : 'Unassigned',
        items: running.filter((x) => (bot(x) ? id === '@bots' : id ? x.assignees.includes(id) : !x.assignees.length))
      }))
      .filter((g) => g.items.length || g.id === '@bots');
  });
  function sweep(x: Card) {
    const n = x.fields['Review round'] || x.fields['PR sweep'] || x.comment.match(/(?:round|sweep)\s*#?(\d+)/i)?.[1];
    const fix = x.fields['Fix loop'] || x.comment.match(/fix (?:round|loop)\s*#?(\d+)/i)?.[1];
    return [n ? `Round ${n}/5` : '', fix ? `Fix ${fix}/2` : ''].filter(Boolean).join(' · ');
  }
  function heartbeat(x: Card) {
    const t = Date.parse(x.fields.Heartbeat ?? x.fields['Last heartbeat']);
    return Number.isFinite(t) ? `${Math.max(0, Math.floor((Date.now() - t) / 60000))}m ago` : 'Not reported';
  }
  const stats = $derived([
    ['Board bot WIP', `${ctx.globalWip}/2`],
    ['Up next', `${bots.filter((x) => x.status === 'Up next').length} queued`],
    ['Your turn', pipeline.waits],
    ['Ready pool', bots.filter((x) => x.status === 'Ready').length],
    [
      'pr-sweep',
      bots
        .filter((x) => x.status === 'In review')
        .map((x) => sweep(x) || 'Not reported')
        .join(', ') || 'Idle'
    ]
  ]);
</script>

<div class="flex flex-wrap items-center gap-2">
  <div class="inline-flex flex-wrap rounded-lg border bg-surface-muted p-0.5">
    {#each ['By Person', 'Bots', 'By Epic', 'Recently merged'] as title (title)}<Button
        size="sm"
        variant={lens === title ? 'primary' : 'ghost'}
        aria-pressed={lens === title}
        onclick={() => (lens = title)}
        >{#if title === 'Bots'}<Bot class="size-4" />{:else if title === 'Recently merged'}<GitMerge
            class="size-4"
          />{/if}{title}</Button
      >{/each}
  </div>
  {#if lens !== 'Recently merged'}<Chip tone="warning">{ctx.work.filter(stale).length} over 3d in review</Chip>{/if}
</div>
{#if lens === 'Recently merged'}
  <BacklogMerges {ctx} bind:hours={mergeHours} />
{:else if lens === 'Bots'}
  <div class={[panelClass, 'grid grid-cols-2 divide-x sm:grid-cols-5']}>
    {#each stats as stat (stat[0])}<div class="p-3">
        <p class="text-muted-foreground">{stat[0]}</p>
        <p class="text-base font-semibold tracking-tight">{stat[1]}</p>
      </div>{/each}
  </div>
  <div class="flex flex-wrap items-center gap-2 text-muted-foreground">
    <Activity class="size-4" />Bot leaves only · WIP counts In progress and In review across all versions.
    <span class="ml-auto">Take over → Human + fix-bot:paused</span>
  </div>
  <div class="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
    {#each flow as stage (stage)}{@const group = bots.filter((x) => x.status === stage)}
      <section
        class={[
          'min-w-0 space-y-2 rounded-lg border p-2',
          stage === 'Your turn' ? 'bg-warning-soft/60' : 'bg-surface-muted'
        ]}
      >
        <h3 class="flex items-center gap-2 font-semibold">{stage}<Chip>{group.length}</Chip></h3>
        {#each group as x (x.id)}<BacklogCard {ctx} {x} compact>
            <div class="grid w-full gap-2 text-muted-foreground">
              <p class="wrap-anywhere">{x.fields.Size || 'No Size'} · {x.fields['Bot approvals'] || 'gated'}</p>
              <p>{x.fields.Stage || stage} · {heartbeat(x)} {sweep(x)}</p>
              {#if allowed(x, 'commit')}<Button
                  size="sm"
                  disabled={ctx.busy}
                  variant="primary"
                  onclick={() => ctx.change(x, 'commit')}>Promote → Up next</Button
                >{/if}
              <Button size="sm" disabled={ctx.busy} onclick={() => ctx.change(x, 'take')}>Take over</Button>
            </div>
          </BacklogCard>{:else}<p class="p-3 text-center text-muted-foreground">Empty</p>{/each}
      </section>{/each}
  </div>
{:else}
  <div class={[panelClass, 'overflow-x-auto']}>
    <div class="min-w-[680px] divide-y">
      <div class="grid grid-cols-[minmax(9rem,0.7fr)_repeat(3,1fr)] divide-x bg-surface-muted font-semibold">
        <div class="p-3">{byEpic ? 'Initiative' : 'Assignee'}</div>
        {#each activeStages as s (s)}<div class="flex items-center gap-2 p-3">
            {s}
            <Chip>{ctx.work.filter((x) => x.status === s).length}</Chip>
          </div>{/each}
      </div>
      {#each groups as g (g.id)}{@const pipelineLane = g.id === '@bots'}{@const waiting = g.items.filter(
          (x) => x.status === 'Your turn'
        )}{@const blockers = g.items.filter(blocked).length}{@const late = g.items.filter(stale).length}{@const epic =
          ctx.tree.index.get(g.id)}
        <div
          class={[
            'grid grid-cols-[minmax(9rem,0.7fr)_repeat(3,1fr)] divide-x',
            pipelineLane ? 'bg-primary-soft/60' : 'bg-surface-muted/40'
          ]}
        >
          <div class="flex flex-col items-start gap-2 p-3">
            {#if pipelineLane}<Button size="sm" variant="link" class="px-0" onclick={() => (lens = 'Bots')}
                ><Bot class="size-4" />{g.name}</Button
              ><Chip tone="primary">Board WIP {ctx.globalWip}/2</Chip>{:else if byEpic && epic}<button
                class="cursor-pointer text-left font-semibold hover:text-primary"
                onclick={() => ctx.inspect(epic)}>{g.name}</button
              ><Chip tone={late || blockers || waiting.length === g.items.length ? 'warning' : 'success'}
                >{percent(ctx.tree.leaves(epic))}% · {late || blockers || waiting.length === g.items.length
                  ? 'Stalled'
                  : 'Moving'}</Chip
              >{:else}<b>{g.name}</b>{/if}
            <span class="text-muted-foreground">{g.items.length - waiting.length} active</span>
            {#if waiting.length}<button class="cursor-pointer" onclick={() => (lens = 'Bots')}
                ><Chip tone="warning">{waiting.length} Your turn</Chip></button
              >{/if}
            {#if blockers}<Chip tone="danger">{blockers} blocked</Chip>{/if}{#if late}<Chip tone="warning"
                >{late} stale review</Chip
              >{/if}
          </div>
          {#each activeStages as s (s)}<div class="min-w-0 space-y-2 p-2">
              {#each g.items.filter((x) => x.status === s) as x (x.id)}<BacklogCard {ctx} {x} compact />{:else}<div
                  class="p-2 text-center text-muted-foreground"
                >
                  —
                </div>{/each}
            </div>{/each}
        </div>{:else}<p class="p-4 text-muted-foreground">No active work.</p>{/each}
    </div>
  </div>
{/if}
