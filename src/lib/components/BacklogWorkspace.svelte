<script lang="ts">
  import { onMount } from 'svelte';
  import { AlertTriangle, CalendarDays, RefreshCw } from '@lucide/svelte';
  import {
    activeStages,
    effort,
    complete,
    hierarchy,
    hygiene,
    isEpic,
    type Action,
    type BacklogApplication,
    type BacklogContext,
    type BacklogView,
    type Board,
    type Card
  } from '$lib/backlog';
  import type { Person } from '$lib/wbs';
  import {
    collectAvailableFixVersions,
    filterMetadataByFixVersions,
    GITHUB_FIX_VERSION_ALL,
    GITHUB_FIX_VERSION_NONE
  } from '$lib/github';
  import ExecutionFixVersionFilter from './ExecutionFixVersionFilter.svelte';
  import { cn } from '$lib/utils';
  import { selectClass, panelClass } from './ui/styles';
  import Chip from './ui/Chip.svelte';
  import Button from './ui/Button.svelte';
  import BacklogDesk from './BacklogDesk.svelte';
  import BacklogExecution from './BacklogExecution.svelte';
  import BacklogPlan from './BacklogPlan.svelte';
  import BacklogRoadmap from './BacklogRoadmap.svelte';
  import BacklogInspector from './BacklogInspector.svelte';
  let {
    api,
    view,
    people,
    target,
    fixVersionFieldId,
    title,
    invalidate
  }: {
    api: BacklogApplication;
    view: BacklogView;
    people: Person[];
    target: string;
    fixVersionFieldId: string;
    title: string;
    invalidate: () => void;
  } = $props();
  let board = $state.raw<Board>(),
    busy = $state(false),
    error = $state(''),
    notice = $state(''),
    selected = $state(''),
    person = $state(''),
    selection = $state<string[]>(),
    popover = $state(false);
  const roster = $derived(
    new Map(people.flatMap((p) => (p.githubHandle ? [[p.githubHandle.toLowerCase(), p.name] as const] : [])))
  );
  const selectedVersions = $derived(selection ?? [view === 'Roadmap' ? target : GITHUB_FIX_VERSION_ALL]);
  const allVersions = $derived(selectedVersions.includes(GITHUB_FIX_VERSION_ALL));
  const release = $derived(
    allVersions
      ? 'All versions'
      : selectedVersions.length > 2
        ? `${selectedVersions.length} versions`
        : selectedVersions.map((v) => (v === GITHUB_FIX_VERSION_NONE ? 'Unscheduled' : v)).join(', ')
  );
  const fixVersionField = $derived(board?.fields.find((f) => f.id === fixVersionFieldId));
  const cards = $derived(board?.cards ?? []),
    scoped = $derived(filterMetadataByFixVersions(cards, selectedVersions)),
    open = $derived(scoped.filter((x) => !complete(x))),
    globalWip = $derived(effort(cards.filter((x) => !complete(x))).wip),
    tree = $derived(hierarchy(cards, scoped));
  const handles = $derived([
    ...new Set(
      [...roster.keys(), ...cards.filter((x) => !complete(x)).flatMap((x) => x.assignees), board?.viewer ?? ''].filter(
        Boolean
      )
    )
  ]);
  const versions = $derived(collectAvailableFixVersions(fixVersionField?.options ?? [], cards, target));
  const anomalies = $derived(open.filter(hygiene));
  const ctx = $derived<BacklogContext | undefined>(
    board
      ? {
          board,
          open,
          tree,
          work: open.filter((x) => activeStages.includes(x.status ?? '')),
          epics: cards.filter(isEpic),
          handles,
          scoped,
          globalWip,
          fixVersionField,
          busy,
          name: (h: string) => roster.get(h) ?? h,
          inspect: (x: Card) => {
            selected = x.id;
            popover = false;
          },
          change
        }
      : undefined
  );
  const inspected = $derived(tree.index.get(selected));
  const milestone = $derived(allVersions ? target : selectedVersions.length === 1 ? release : '');
  const due = $derived(Date.parse(board?.dates[milestone] ?? ''));
  const days = $derived(Math.ceil((due - Date.now()) / 86400000));
  async function run(save?: () => Promise<void>) {
    if (busy) return;
    busy = true;
    error = '';
    notice = '';
    let saved = false;
    try {
      if (save) {
        await save();
        saved = true;
        selected = '';
        notice = 'Sent to GitHub.';
      }
      const snapshot = await api.load();
      board = snapshot;
      if (!person) person = snapshot.viewer || handles[0] || '';
    } catch (e) {
      error =
        (saved ? 'Saved, but refresh failed. ' : '') + (e instanceof Error ? e.message : 'Could not load backlog.');
    } finally {
      if (save) invalidate();
      busy = false;
    }
  }
  function change(x: Card, action: Action, value = '') {
    const revision = board?.revision ?? '';
    return run(() => api.change({ action, value, id: x.id, stamp: x.stamp, revision }));
  }
  function assign(x: Card, handle: string) {
    return change(x, 'assign', handle);
  }
  onMount(() => {
    void run();
  });
</script>

<svelte:window
  onkeydown={(e: KeyboardEvent) => {
    if (e.key === 'Escape') popover = false;
  }}
/>
<main class="min-h-0 flex-1 overflow-y-auto p-4 text-xs" aria-label={view} aria-busy={busy}>
  <div class="flex flex-col gap-3">
    <div class="flex flex-wrap items-center gap-2">
      <h1 class="text-sm font-semibold tracking-tight">{view}</h1>
      <Chip tone="info">{title}</Chip>
      {#if view === 'My Desk' && board}<select
          class={cn(selectClass, 'h-7 w-auto max-w-56 px-2 text-xs')}
          aria-label="View desk for"
          bind:value={person}
          >{#each handles as h (h)}<option value={h}>{roster.get(h) ?? h}</option>{/each}</select
        >{/if}
      {#if board}<ExecutionFixVersionFilter
          activeFixVersion={target}
          availableFixVersions={versions}
          selectedFixVersions={selectedVersions}
          onChange={(next: string[]) => {
            selection = next;
          }}
        />{/if}
      {#if milestone && (allVersions || Number.isFinite(days))}<Chip tone="primary"
          ><CalendarDays class="size-3" />{allVersions ? `Target: ${milestone}` : ''}{Number.isFinite(days)
            ? `${allVersions ? ' · ' : ''}${Math.abs(days)}d ${days < 0 ? 'overdue' : 'left'}`
            : ''}</Chip
        >{/if}
      <div class="relative ml-auto">
        {#if ctx}<button class="cursor-pointer" aria-expanded={popover} onclick={() => (popover = !popover)}
            ><Chip tone={anomalies.length ? 'warning' : 'success'}
              ><AlertTriangle class="size-3" />{anomalies.length} hygiene</Chip
            ></button
          >
          {#if popover}<div
              class={[
                panelClass,
                'absolute right-0 z-20 mt-2 max-h-80 w-72 max-w-[70vw] divide-y overflow-y-auto shadow-xl'
              ]}
            >
              <h2 class="p-3 font-semibold">{release} hygiene</h2>
              {#each anomalies as x (x.id)}<button
                  class="block w-full cursor-pointer p-3 text-left hover:bg-accent"
                  onclick={() => ctx?.inspect(x)}
                  ><span class="font-semibold text-primary">#{x.ref.number}</span>
                  {x.title}<span class="block text-muted-foreground">{hygiene(x)}</span></button
                >{:else}<p class="p-3">No anomalies.</p>{/each}
            </div>{/if}{/if}
      </div>
      <Button size="sm" disabled={busy} onclick={() => run()}
        ><RefreshCw class={busy ? 'size-3.5 animate-spin' : 'size-3.5'} />{busy ? 'Syncing…' : 'Refresh'}</Button
      >
    </div>
    {#if error}<div role="alert" class="rounded-lg bg-destructive-soft p-3 text-destructive">
        {error}
      </div>{:else if notice}<span role="status" class="text-success">{notice}</span>{/if}
    {#if ctx}
      {#if view === 'My Desk'}<BacklogDesk {ctx} {person} />{:else if view === 'Execution'}<BacklogExecution
          {ctx}
        />{:else if view === 'Plan'}<BacklogPlan {ctx} {assign} />{:else}{#key selectedVersions}<BacklogRoadmap
            {ctx}
            {release}
          />{/key}{/if}
      {#if inspected}{#key inspected.id}<BacklogInspector
            {ctx}
            x={inspected}
            {error}
            close={() => (selected = '')}
          />{/key}{/if}
    {/if}
  </div>
</main>
