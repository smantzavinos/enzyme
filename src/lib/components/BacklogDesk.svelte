<script lang="ts">
  import { ChevronRight, Layers, Ban } from '@lucide/svelte';
  import { actionQueue, allowed, bot, waiting, blocked, type BacklogContext } from '$lib/backlog';
  import BacklogCard from './BacklogCard.svelte';
  import Chip from './ui/Chip.svelte';
  import Button from './ui/Button.svelte';
  import { panelClass } from './ui/styles';
  let { ctx, person }: { ctx: BacklogContext; person: string } = $props();
  const band =
    'flex flex-wrap items-center gap-2 rounded-t-xl border-b bg-surface-muted/50 px-4 py-2.5 text-xs font-semibold tracking-wide uppercase';
  const empty = 'px-4 py-3 text-xs text-muted-foreground';
  let collapsed = $state(false),
    only = $state(false);
  const mine = $derived(ctx.open.filter((x) => x.assignees.includes(person)));
  const queue = $derived(actionQueue(mine));
  const work = $derived(ctx.work.filter((x) => !bot(x) && x.assignees.includes(person)));
</script>

<section class={panelClass}>
  <div class={band}>
    <button
      class="flex cursor-pointer items-center gap-2"
      aria-expanded={!collapsed}
      onclick={() => {
        collapsed = !collapsed;
        if (collapsed) only = false;
      }}
      ><ChevronRight class={collapsed ? 'size-4' : 'size-4 rotate-90'} /> <span>Needs My Action</span>
      <Chip tone="warning">{queue.length}</Chip></button
    ><label class="ml-auto flex items-center gap-2 font-medium text-muted-foreground normal-case"
      ><input type="checkbox" class="accent-primary" bind:checked={only} onchange={() => (collapsed = false)} />Actions
      only</label
    >
  </div>
  {#if !collapsed}<div class="divide-y">
      {#each queue as x (x.id)}
        {@const reason = waiting(x)}
        <BacklogCard {ctx} {x} {reason}>
          {#if blocked(x)}<Button size="sm" disabled={ctx.busy} onclick={() => ctx.change(x, 'block')}>Unblock</Button>
          {:else if reason.endsWith('PR')}<Button size="sm" onclick={() => ctx.inspect(x)}>Open PR</Button>
          {:else}<Button
              size="sm"
              variant={reason === 'Approve' ? 'primary' : 'secondary'}
              onclick={() => ctx.inspect(x)}>{reason === 'Approve' ? 'Approve' : 'Reply'}</Button
            >{/if}
        </BacklogCard>
      {:else}<p class={empty}>No actions waiting for {ctx.name(person)}.</p>{/each}
    </div>{/if}
</section>
{#if !only}
  <h2 class="mt-1 flex items-center gap-2 text-sm font-semibold tracking-tight">
    <Layers class="size-4" /> My Active Work <Chip>{work.length}</Chip>
  </h2>
  {#each ['In progress', 'In review', 'Up next'] as stage (stage)}
    {@const issues = work.filter((x) => x.status === stage)}
    <section class={panelClass}>
      <div class={band}>
        <span
          class={[
            'size-2 rounded-full',
            stage === 'In progress' ? 'bg-info' : stage === 'In review' ? 'bg-primary' : 'bg-warning'
          ]}
        ></span>{stage}<Chip>{issues.length}</Chip>
      </div>
      <div class="divide-y">
        {#each issues as x (x.id)}
          <BacklogCard {ctx} {x}>
            {#if allowed(x, 'start')}<Button
                size="sm"
                variant="primary"
                disabled={ctx.busy}
                onclick={() => ctx.change(x, 'start')}>Start →</Button
              >
            {:else if allowed(x, 'block')}<Button size="sm" disabled={ctx.busy} onclick={() => ctx.change(x, 'block')}
                ><Ban class="size-3" />{blocked(x) ? 'Unblock' : 'Blocked'}</Button
              >
            {:else}<Button size="sm" onclick={() => ctx.inspect(x)}
                >{x.pullRequests.length ? 'Open PR' : 'Inspect'}</Button
              >{/if}
          </BacklogCard>
        {:else}<p class={empty}>No work in this stage.</p>{/each}
      </div>
    </section>
  {/each}
{/if}
