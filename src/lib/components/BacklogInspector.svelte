<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- Links target external GitHub issues and PRs. */
  import { Dialog } from 'bits-ui';
  import { ExternalLink, X } from '@lucide/svelte';
  import PrChecks from './PrChecks.svelte';
  import PrState from './PrState.svelte';
  import {
    allowed,
    blocked,
    bot,
    container,
    devbotRestriction,
    fieldValue,
    prUrl,
    shaping,
    waiting,
    type BacklogContext,
    type Card
  } from '$lib/backlog';
  import { formatGitHubIssueRef, formatDwellDuration } from '$lib/github';
  import Button from './ui/Button.svelte';
  import Chip from './ui/Chip.svelte';
  import { textareaClass } from './ui/styles';
  import BacklogAttach from './BacklogAttach.svelte';
  import BacklogField from './BacklogField.svelte';
  let { ctx, x, close, error }: { ctx: BacklogContext; x: Card; close: () => void; error: string } = $props();
  let draft = $state('');
</script>

<Dialog.Root
  open
  onOpenChange={(open) => {
    if (!open) close();
  }}
  ><Dialog.Portal>
    <Dialog.Overlay class="animate-overlay-in fixed inset-0 z-40 bg-black/40 backdrop-blur-[1px]" />
    <Dialog.Content
      class="fixed inset-y-0 right-0 z-50 w-full max-w-xl divide-y overflow-y-auto border-l bg-surface text-xs shadow-xl outline-none motion-safe:animate-[slide-in_160ms_ease-out]"
    >
      <div class="sticky top-0 z-10 space-y-2 bg-surface px-5 py-4">
        <div class="flex flex-wrap items-center gap-2">
          <a
            href={`https://github.com/${x.ref.repo}/issues/${x.ref.number}`}
            target="_blank"
            rel="noreferrer"
            class="flex items-center gap-1 font-mono font-semibold text-primary hover:underline"
            >{x.key}<ExternalLink class="size-3" /></a
          ><Chip tone="info">{x.status || x.state}</Chip>{x.dwellApproximate ? '≈' : ''}{formatDwellDuration(
            x.dwellHours ?? 0
          )}<Dialog.Close aria-label="Close inspector" class="ml-auto cursor-pointer"><X class="size-4" /></Dialog.Close
          >
        </div>
        <Dialog.Title class="text-sm font-semibold">{x.title}</Dialog.Title>
        <Dialog.Description class="text-muted-foreground"
          >{ctx.tree
            .ancestors(x)
            .map((p) => p.title + ' › ')
            .join('')}{container(x) ? x.type || 'Container' : 'Leaf'} · {x.jira}</Dialog.Description
        >
        {#if error}<p role="alert" class="text-destructive">{error}</p>{/if}
      </div>
      <div class="grid grid-cols-[7rem_1fr] gap-2 px-5 py-4">
        <span class="text-muted-foreground">Assigned</span><span
          >{x.assignees.map(ctx.name).join(', ') || 'Unassigned'}</span
        >
        {#each shaping as field (field)}{#if field !== 'Bot approvals' || bot(x)}<span class="text-muted-foreground"
              >{field}</span
            >{#if field === 'Fix version'}<BacklogField {ctx} {x} {field} />{:else}<span
                >{fieldValue(x, field) || '—'}</span
              >{/if}{/if}{/each}
        {#if bot(x)}<span class="text-muted-foreground">Stage</span><span>{x.fields.Stage || '—'}</span>{/if}
        {#if waiting(x)}<span class="text-muted-foreground">Waiting for</span><span>{waiting(x)}</span>{/if}
        {#if x.labels.length}<span class="text-muted-foreground">Labels</span><span>{x.labels.join(' · ')}</span>{/if}
      </div>
      {#if container(x)}<div class="space-y-2 px-5 py-4">
          <h3 class="font-semibold uppercase">Sub-issues · {x.closedChildren}/{x.childCount}</h3>
          {#each ctx.tree.children(x) as c (c.id)}<button
              class="block cursor-pointer text-left hover:text-primary"
              onclick={() => ctx.inspect(c)}>#{c.ref.number} {c.title} · {c.status}</button
            >{/each}
        </div>{/if}
      <div class="space-y-3 px-5 py-4">
        <h3 class="font-semibold uppercase">Pull requests</h3>
        {#each x.pullRequests as p (p.url)}{@const key = formatGitHubIssueRef(p)}
          {@const restriction = devbotRestriction(x, key)}
          <article aria-label={key} class="space-y-2.5 rounded-lg border bg-surface-muted/40 p-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="min-w-0 wrap-anywhere text-muted-foreground"
                >{p.repo.split('/')[0]} / <span class="font-medium text-foreground">{p.repo.split('/')[1]}</span>
                <span class="ml-1 font-mono text-primary">#{p.number}</span></span
              >
              <PrState state={p.state} />
            </div>
            <a
              class="block text-sm leading-snug font-semibold wrap-anywhere hover:text-primary hover:underline"
              href={prUrl(p.repo, p.number)}
              target="_blank"
              rel="noreferrer"
              aria-label={`${key} ${p.title}`}
            >
              {p.title}
              <ExternalLink class="ml-0.5 inline size-3 text-muted-foreground" />
            </a>
            <div class="flex flex-wrap items-center gap-2">
              <PrChecks pr={p} />
              <span class="text-[11px] text-muted-foreground">
                {x.closingLinks.includes(key) ? 'Closes issue' : 'References issue'}
              </span>
              {#if p.reviewState !== 'none'}<Chip>{p.reviewState.replaceAll('-', ' ')}</Chip
                >{/if}{#if x.pausedPrs.includes(key)}<Chip tone="warning">fix-bot:paused</Chip>{/if}
            </div>
            {#if restriction}
              <p class="text-[11px] text-muted-foreground">Devbot unavailable · {restriction}</p>
            {:else}<div class="flex flex-wrap gap-2">
                {#each ['review', 'fix', 'pause'] as const as op (op)}<Button
                    size="sm"
                    disabled={ctx.busy}
                    onclick={() => ctx.change(x, op, key)}>{op === 'pause' ? 'Pause fix bot' : '/devbot ' + op}</Button
                  >{/each}
              </div>{/if}
          </article>
        {:else}<span class="text-muted-foreground">No linked pull requests.</span>{/each}
      </div>
      <div class="space-y-3 px-5 py-4">
        <h3 class="font-semibold uppercase">Latest comment</h3>
        <div class="rounded-lg border bg-surface-muted p-3">
          <b>{x.commenter}</b>
          <p class="mt-1 wrap-anywhere whitespace-pre-wrap">{x.comment || 'No comments yet.'}</p>
        </div>
        {#if allowed(x, 'reply', 'text')}<textarea
            class={textareaClass}
            aria-label="Bot reply"
            placeholder={waiting(x) === 'Approve' ? 'Request revisions…' : 'Reply to the bot…'}
            bind:value={draft}
          ></textarea>{/if}
        <div class="flex flex-wrap items-center gap-2">
          {#if allowed(x, 'approve')}<Button
              size="sm"
              variant="primary"
              disabled={ctx.busy}
              onclick={() => ctx.change(x, 'approve')}>Approve · /devbot approve</Button
            >{/if}
          {#if allowed(x, 'reply', 'text')}<Button
              size="sm"
              disabled={ctx.busy || !allowed(x, 'reply', draft.trim())}
              onclick={() => ctx.change(x, 'reply', draft)}
              >{waiting(x) === 'Approve' ? 'Request revisions' : 'Reply'}</Button
            >{/if}
          {#if allowed(x, 'start')}<Button size="sm" disabled={ctx.busy} onclick={() => ctx.change(x, 'start')}
              >Start →</Button
            >{/if}
          {#if allowed(x, 'block')}<Button size="sm" disabled={ctx.busy} onclick={() => ctx.change(x, 'block')}
              >{blocked(x) ? 'Unblock' : 'Blocked'}</Button
            >{/if}
          {#if allowed(x, 'commit')}<Button size="sm" disabled={ctx.busy} onclick={() => ctx.change(x, 'commit')}
              >Commit → Up next</Button
            >{/if}
          {#if allowed(x, 'take')}<Button size="sm" disabled={ctx.busy} onclick={() => ctx.change(x, 'take')}
              >Take over · Human + fix-bot:paused</Button
            >{/if}
          {#if allowed(x, 'close')}<Button size="sm" disabled={ctx.busy} onclick={() => ctx.change(x, 'close')}
              >Close Epic</Button
            >{/if}
          <BacklogAttach {ctx} {x} />
        </div>
      </div>
    </Dialog.Content></Dialog.Portal
  ></Dialog.Root
>

<style>
  @keyframes -global-slide-in {
    from {
      transform: translateX(30px);
      opacity: 0;
    }
  }
</style>
