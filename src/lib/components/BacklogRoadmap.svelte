<script lang="ts">
  import { ChevronRight, AlertTriangle } from '@lucide/svelte';
  import {
    blocked,
    bot,
    canClose,
    complete,
    container,
    isEpic,
    percent,
    version,
    type BacklogContext,
    type Card
  } from '$lib/backlog';
  import Button from './ui/Button.svelte';
  import Chip from './ui/Chip.svelte';
  import { panelClass } from './ui/styles';
  import BacklogAttach from './BacklogAttach.svelte';
  import BacklogCard from './BacklogCard.svelte';
  let { ctx, release }: { ctx: BacklogContext; release: string } = $props();
  let expanded = $state<string[]>([]),
    audit = $state(false),
    filter = $state('');
  const leaves = $derived(
    ctx.board.cards.filter(
      (x) => !container(x) && version(x) === release && !['Later', 'Canceled'].includes(x.status ?? '')
    )
  );
  const orphans = $derived(leaves.filter((x) => !x.parent && !complete(x)));
  const rows = $derived.by(() => {
    const groups = new Map<string, Card[]>();
    for (const leaf of leaves) {
      for (const parent of ctx.tree.ancestors(leaf)) {
        const list = groups.get(parent.id) ?? [];
        list.push(leaf);
        groups.set(parent.id, list);
      }
    }
    return groups;
  });
  const roots = $derived(ctx.epics.filter((e) => rows.has(e.id) || version(e) === release));
  const bars = [
    ['Done', 'bg-success'],
    ['In review', 'bg-primary'],
    ['In progress', 'bg-info'],
    ['Up next', 'bg-warning'],
    ['Ready & Backlog', 'bg-border-strong'],
    ['Your turn', 'bg-destructive']
  ];
  function bucket(x: Card) {
    if (complete(x)) return 0;
    const i = bars.findIndex(([name]) => name === x.status);
    return i < 0 ? 4 : i;
  }
  function match(x: Card) {
    if (!filter) return true;
    if (filter === 'close') return canClose(x);
    return blocked(x) || rows.get(x.id)?.some(blocked);
  }
</script>

{#snippet bar(cards: Card[], large = false)}
  <div class={['flex w-full gap-0.5 overflow-hidden rounded-full bg-surface-muted', large ? 'h-3' : 'h-2']}>
    {#each bars as [stage, color], i (stage)}{@const n = cards.filter((x) => bucket(x) === i).length}{#if n}<div
          class={color}
          style:flex={n}
          title={`${stage} · ${n}`}
        ></div>{/if}{/each}
  </div>
{/snippet}
{#snippet entry(x: Card, path: string[])}
  {@const items = rows.get(x.id) ?? []}{@const group = container(x)}{@const open = expanded.includes(
    x.id
  )}{@const bots = items.filter(bot).length}
  <div
    class={[
      'grid grid-cols-[1fr_auto] items-center gap-2 px-4 py-2.5 hover:bg-accent/40 md:grid-cols-[minmax(0,2fr)_1fr_6rem_7rem]',
      group ? 'bg-surface-muted/60' : ''
    ]}
  >
    <div class="col-span-2 flex min-w-0 items-center gap-2 md:col-span-1" style:padding-left={`${path.length * 16}px`}>
      {#if group}<button
          aria-label={'Toggle ' + x.key}
          aria-expanded={open}
          class="cursor-pointer"
          onclick={() => (expanded = open ? expanded.filter((k) => k !== x.id) : [...expanded, x.id])}
          ><ChevronRight class={open ? 'size-4 rotate-90' : 'size-4'} /></button
        ><Chip tone={isEpic(x) ? 'primary' : 'info'}>{isEpic(x) ? 'Epic' : 'Story'}</Chip>{/if}
      <button
        class={['min-w-0 cursor-pointer text-left wrap-anywhere hover:text-primary', group ? 'font-semibold' : '']}
        onclick={() => ctx.inspect(x)}
        ><span class="font-mono text-primary">#{x.ref.number}</span>
        {x.title}<span class="block font-normal text-muted-foreground">{x.jira}</span></button
      >
      {#if canClose(x)}<Chip tone="success">Ready to close</Chip>{/if}{#if blocked(x)}<Chip tone="danger">Blocked</Chip
        >{/if}
    </div>
    {#if group}<div class="space-y-1">
        {@render bar(items)}
        <div class="text-muted-foreground">{items.filter(complete).length}/{items.length} · {percent(items)}%</div>
      </div>
      <span>{items.length - bots}H · {bots}B</span>
    {:else}<span class="text-muted-foreground">{x.assignees.map(ctx.name).join(', ') || 'Unassigned'}</span><span
        >{bot(x) ? 'Bot' : 'Human'}</span
      >{/if}
    <div>
      <Chip
        tone={complete(x)
          ? 'success'
          : x.status === 'In review'
            ? 'primary'
            : x.status === 'Your turn'
              ? 'warning'
              : 'info'}>{x.status || x.state}</Chip
      >
    </div>
  </div>
  {#if group && open}
    {#each ctx.tree
      .children(x)
      .filter((c) => !path.includes(c.id) && (items.includes(c) || rows.has(c.id))) as child (child.id)}{@render entry(
        child,
        [...path, x.id]
      )}{/each}
  {/if}
{/snippet}
<section class={[panelClass, 'space-y-3 p-4']}>
  <h2 class="flex flex-wrap items-center gap-2 text-sm font-semibold">
    {release} · Release Health
    <span class="ml-auto text-xs font-normal text-muted-foreground"
      >{leaves.filter(complete).length} / {leaves.length} done</span
    ><span class="text-lg">{percent(leaves)}%</span>
  </h2>
  {@render bar(leaves, true)}
  <div class="flex flex-wrap gap-3 text-muted-foreground">
    {#each bars as [label, color], i (label)}<span class="flex items-center gap-1"
        ><span class={['size-2 rounded-full', color]}></span>{label}
        {leaves.filter((x) => bucket(x) === i).length}</span
      >{/each}
  </div>
  <div class="flex flex-wrap items-center gap-2">
    <button class="cursor-pointer" onclick={() => (filter = filter === 'close' ? '' : 'close')}
      ><Chip tone="success">{roots.filter(canClose).length} Ready to close</Chip></button
    ><button
      class="cursor-pointer"
      onclick={() => {
        filter = filter === 'blocked' ? '' : 'blocked';
        if (filter) {
          audit = true;
          expanded = [...rows.keys()];
        }
      }}><Chip tone="danger">{leaves.filter(blocked).length} Blocked</Chip></button
    ><button class="cursor-pointer" onclick={() => (audit = !audit)}
      ><Chip tone="warning"><AlertTriangle class="size-3" />{orphans.length} Orphans</Chip></button
    >{#if filter}<Button size="sm" variant="link" onclick={() => (filter = '')}>Clear filter ×</Button>{/if}
  </div>
</section>
<section class={[panelClass, 'divide-y']}>
  <button
    aria-expanded={audit}
    class="flex w-full cursor-pointer items-center gap-2 px-4 py-3 text-left"
    onclick={() => (audit = !audit)}
    ><b>ORPHAN AUDIT</b>
    {orphans.length} open leaves without an Epic <span class="ml-auto">{audit ? 'Hide' : 'Review'}</span></button
  >
  {#if audit}{#each orphans as x (x.id)}<BacklogCard {ctx} {x}><BacklogAttach {ctx} {x} /></BacklogCard>{:else}<p
        class="p-3"
      >
        No open orphans.
      </p>{/each}{/if}
</section>
<section class={[panelClass, 'divide-y']}>
  <div class="flex items-center gap-2 px-4 py-2">
    <h2 class="mr-auto font-semibold uppercase">Epic tree</h2>
    <Button size="sm" variant="ghost" onclick={() => (expanded = [...rows.keys()])}>Expand all</Button><Button
      size="sm"
      variant="ghost"
      onclick={() => (expanded = [])}>Collapse all</Button
    >
  </div>
  {#each roots.filter(match) as root (root.id)}{@render entry(root, [])}{:else}<p class="p-4 text-muted-foreground">
      No matching Epics in this release.
    </p>{/each}
</section>
