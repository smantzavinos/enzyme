<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- Jira is a validated external URL, not an app route. */
  import { ExternalLink, RefreshCw, Unlink } from '@lucide/svelte';
  import JiraSubtasks from '$lib/components/JiraSubtasks.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Field from '$lib/components/ui/Field.svelte';
  import { inputClass } from '$lib/components/ui/styles';
  import type { WbsCommand } from '$lib/commands';
  import type { JiraOverlayState } from '$lib/jira';
  import type { WbsItem } from '$lib/wbs';

  let {
    item,
    overlay,
    disabled,
    onCommand,
    onRefresh
  }: {
    item: WbsItem;
    overlay?: JiraOverlayState;
    disabled: boolean;
    onCommand: (command: WbsCommand) => void;
    onRefresh: () => void;
  } = $props();

  let issueKey = $derived(item.jira?.issueKey ?? '');

  function link(event: SubmitEvent) {
    event.preventDefault();
    if (!issueKey.trim()) return;
    onCommand({ type: 'set-jira-link', targetId: item.id, issueKey });
  }
</script>

<section aria-labelledby="jira-heading">
  <div class="flex items-center justify-between gap-2">
    <h3 id="jira-heading" class="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Jira</h3>
    {#if item.jira}
      <Button size="sm" variant="ghost" onclick={onRefresh} disabled={disabled || overlay?.state === 'loading'}>
        <RefreshCw
          class={overlay?.state === 'loading' ? 'size-3.5 animate-spin' : 'size-3.5'}
          aria-hidden="true"
        />Refresh Jira
      </Button>
    {/if}
  </div>

  <form class="mt-2 flex items-end gap-2" onsubmit={link}>
    <Field label="Issue key or browse URL" class="min-w-0 flex-1">
      <input class={inputClass} bind:value={issueKey} placeholder="PROJ-123" {disabled} />
    </Field>
    <Button type="submit" size="sm" disabled={disabled || !issueKey.trim()}>{item.jira ? 'Change' : 'Link'}</Button>
  </form>

  {#if item.jira}
    <div class="mt-3 rounded-lg border border-border bg-surface-muted/45 p-3" aria-live="polite">
      <div class="flex items-center justify-between gap-2">
        {#if overlay?.state === 'ready'}
          <!-- External Jira URL is validated and constructed by the server. -->
          <a
            class="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline"
            href={overlay.issue.url}
            target="_blank"
            rel="noreferrer"
          >
            {item.jira.issueKey}<ExternalLink class="size-3" aria-hidden="true" />
          </a>
        {:else}
          <span class="text-sm font-semibold">{item.jira.issueKey}</span>
        {/if}
        <Button
          size="sm"
          variant="ghost"
          aria-label="Unlink {item.jira.issueKey}"
          onclick={() => onCommand({ type: 'clear-jira-link', targetId: item.id })}
          {disabled}
        >
          <Unlink class="size-3.5" aria-hidden="true" />Unlink
        </Button>
      </div>

      {#if overlay?.state === 'loading'}
        <p class="mt-2 text-xs text-muted-foreground">Loading Jira…</p>
      {:else if overlay?.state === 'error'}
        <p class="mt-2 text-xs text-destructive">{overlay.message}</p>
      {:else if overlay?.state === 'ready'}
        <p class="mt-1 text-sm">{overlay.issue.summary}</p>
        <dl class="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
          <dt class="text-muted-foreground">Type</dt>
          <dd>{overlay.issue.issueType}</dd>
          <dt class="text-muted-foreground">Status</dt>
          <dd class="font-semibold">{overlay.issue.status}</dd>
          {#if overlay.issue.details.kind === 'epic'}
            <dt class="text-muted-foreground">Stories</dt>
            <dd>{overlay.issue.details.stories}</dd>
            <dt class="text-muted-foreground">Tasks</dt>
            <dd>{overlay.issue.details.tasks}</dd>
            <dt class="text-muted-foreground">Bugs</dt>
            <dd>{overlay.issue.details.bugs}</dd>
            <dt class="text-muted-foreground">Story subtasks</dt>
            <dd>
              {overlay.issue.details.storySubtasks.complete} / {overlay.issue.details.storySubtasks.total} complete
            </dd>
          {:else if overlay.issue.details.kind === 'story' || overlay.issue.details.kind === 'improvement'}
            <dt class="text-muted-foreground">Subtasks</dt>
            <dd>{overlay.issue.details.subtasks.complete} / {overlay.issue.details.subtasks.total} complete</dd>
          {/if}
        </dl>
        {#if overlay.issue.details.kind === 'epic'}
          <JiraSubtasks subtasks={overlay.issue.details.storySubtasks} label="Story subtasks" />
        {:else if overlay.issue.details.kind === 'story' || overlay.issue.details.kind === 'improvement'}
          <JiraSubtasks subtasks={overlay.issue.details.subtasks} />
        {/if}
      {:else}
        <p class="mt-2 text-xs text-muted-foreground">Not refreshed</p>
      {/if}
    </div>
  {/if}
</section>
