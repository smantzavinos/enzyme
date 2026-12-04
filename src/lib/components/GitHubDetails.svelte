<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- GitHub URLs are validated external links, not app routes. */
  import { ChevronDown, ChevronRight, ExternalLink, GitPullRequest, Plus, RefreshCw, Unlink } from '@lucide/svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Chip from '$lib/components/ui/Chip.svelte';
  import Field from '$lib/components/ui/Field.svelte';
  import { inputClass } from '$lib/components/ui/styles';
  import type { WbsCommand } from '$lib/commands';
  import {
    formatGitHubIssueRef,
    summarizePullRequests,
    type GitHubOverlayState,
    type GitHubReferenceResult
  } from '$lib/github';
  import type { WbsItem, WbsProject } from '$lib/wbs';

  let {
    item,
    project,
    overlay,
    disabled,
    onCommand,
    onRefresh,
    onCreateAndLink
  }: {
    item: WbsItem;
    project: WbsProject;
    overlay?: GitHubOverlayState;
    disabled: boolean;
    onCommand: (command: WbsCommand) => void;
    onRefresh: () => void;
    onCreateAndLink: (request: {
      itemId: string;
      title: string;
      body?: string;
      repo?: string;
      assignees?: string[];
    }) => Promise<boolean>;
  } = $props();

  let issueInput = $state('');
  let createOpen = $state(false);
  let createTitle = $state('');
  let createBody = $state('');
  let createRepo = $state('');
  let creating = $state(false);
  let expandedIssueKeys = $state(new Set<string>());

  const refs = $derived(item.githubIssues ?? []);
  const resultByKey = $derived.by(() => {
    const map = new Map<string, GitHubReferenceResult>();
    if (overlay?.state === 'ready') {
      for (const entry of overlay.results) {
        map.set(formatGitHubIssueRef(entry.ref), entry);
      }
    }
    return map;
  });

  function openCreateForm() {
    createTitle = item.title;
    createBody = item.notes ?? '';
    createRepo = project.github?.trackingRepo ?? '';
    createOpen = true;
  }

  function linkIssue(event: SubmitEvent) {
    event.preventDefault();
    const cleaned = issueInput.trim();
    if (!cleaned) return;
    onCommand({ type: 'add-github-issue-link', targetId: item.id, issue: cleaned });
    issueInput = '';
  }

  async function submitCreate(event: SubmitEvent) {
    event.preventDefault();
    if (!createTitle.trim() || creating) return;
    creating = true;
    const mappedAssignees = (item.assigneeIds ?? [])
      .map((id) => project.people?.find((p) => p.id === id)?.githubHandle)
      .filter((handle): handle is string => Boolean(handle));
    const ok = await onCreateAndLink({
      itemId: item.id,
      title: createTitle.trim(),
      ...(createBody.trim() ? { body: createBody.trim() } : {}),
      ...(createRepo.trim() ? { repo: createRepo.trim() } : {}),
      ...(mappedAssignees.length ? { assignees: mappedAssignees } : {})
    });
    creating = false;
    if (ok) createOpen = false;
  }

  function toggleExpanded(key: string) {
    const next = new Set(expandedIssueKeys);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    expandedIssueKeys = next;
  }
</script>

<section aria-labelledby="github-heading">
  <div class="flex items-center justify-between gap-2">
    <h3 id="github-heading" class="text-xs font-semibold tracking-wide text-muted-foreground uppercase">GitHub</h3>
    <div class="flex items-center gap-1">
      {#if project.github}
        <Button
          size="sm"
          variant="ghost"
          onclick={() => (createOpen ? (createOpen = false) : openCreateForm())}
          disabled={disabled || creating}
        >
          <Plus class="size-3.5" aria-hidden="true" />Create issue
        </Button>
      {/if}
      {#if refs.length}
        <Button size="sm" variant="ghost" onclick={onRefresh} disabled={disabled || overlay?.state === 'loading'}>
          <RefreshCw
            class={overlay?.state === 'loading' ? 'size-3.5 animate-spin' : 'size-3.5'}
            aria-hidden="true"
          />Refresh GitHub
        </Button>
      {/if}
    </div>
  </div>

  <form class="mt-2 flex items-end gap-2" onsubmit={linkIssue}>
    <Field
      label="Link GitHub issue"
      hint={project.github?.trackingRepo ? `owner/repo#123, URL, or #123` : 'owner/repo#123 or URL'}
      class="min-w-0 flex-1"
    >
      <input
        class={inputClass}
        bind:value={issueInput}
        placeholder={project.github?.trackingRepo ? '#42 or owner/repo#42' : 'owner/repo#42'}
        {disabled}
      />
    </Field>
    <Button type="submit" size="sm" disabled={disabled || !issueInput.trim()}>Link issue</Button>
  </form>

  {#if createOpen}
    <form class="mt-3 space-y-2 rounded-lg border border-border bg-surface-muted/45 p-3" onsubmit={submitCreate}>
      <p class="text-xs font-semibold">Create GitHub tracking issue & link</p>
      <Field label="Title">
        <input class={inputClass} bind:value={createTitle} required disabled={disabled || creating} />
      </Field>
      <Field label="Repository">
        <input class={inputClass} bind:value={createRepo} placeholder="owner/repo" disabled={disabled || creating} />
      </Field>
      <Field label="Description (optional)">
        <textarea class="{inputClass} min-h-16 py-1.5" bind:value={createBody} disabled={disabled || creating}
        ></textarea>
      </Field>
      <div class="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onclick={() => (createOpen = false)} disabled={creating}>
          Cancel
        </Button>
        <Button type="submit" size="sm" variant="primary" disabled={disabled || creating || !createTitle.trim()}>
          {creating ? 'Creating…' : 'Create & link'}
        </Button>
      </div>
    </form>
  {/if}

  {#if overlay?.state === 'error'}
    <p class="mt-2 text-xs text-destructive">{overlay.message}</p>
  {/if}

  {#if refs.length}
    <ul class="mt-3 space-y-2" aria-label="Linked GitHub issues">
      {#each refs as ref (`${ref.repo}#${ref.number}`)}
        {@const key = formatGitHubIssueRef(ref)}
        {@const entry = resultByKey.get(key)}
        {@const isOpen = expandedIssueKeys.has(key)}
        <li class="rounded-lg border border-border bg-surface-muted/45 p-3">
          <div class="flex items-center justify-between gap-2">
            {#if entry?.ok}
              <a
                class="inline-flex min-w-0 items-center gap-1 truncate text-sm font-semibold text-primary hover:underline"
                href={entry.issue.url}
                target="_blank"
                rel="noreferrer"
              >
                {key}<ExternalLink class="size-3 shrink-0" aria-hidden="true" />
              </a>
            {:else}
              <span class="truncate text-sm font-semibold">{key}</span>
            {/if}
            <Button
              size="sm"
              variant="ghost"
              aria-label="Unlink {key}"
              onclick={() =>
                onCommand({ type: 'remove-github-issue-link', targetId: item.id, repo: ref.repo, number: ref.number })}
              {disabled}
            >
              <Unlink class="size-3.5" aria-hidden="true" />
            </Button>
          </div>

          {#if overlay?.state === 'loading'}
            <p class="mt-1.5 text-xs text-muted-foreground">Loading GitHub…</p>
          {:else if entry && !entry.ok}
            <p class="mt-1.5 text-xs text-destructive">{entry.error.message}</p>
          {:else if entry?.ok}
            <p class="mt-1 text-sm">{entry.issue.title}</p>
            <div class="mt-2 flex flex-wrap items-center gap-1.5">
              {#if entry.issue.status}
                <Chip tone="info">{entry.issue.status}</Chip>
              {/if}
              {#if entry.issue.fixVersion}
                <Chip>{entry.issue.fixVersion}</Chip>
              {/if}
              {#if entry.issue.assignees.length}
                <Chip>{entry.issue.assignees.map((h) => `@${h}`).join(', ')}</Chip>
              {/if}
            </div>
            <div class="mt-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span class="inline-flex items-center gap-1">
                <GitPullRequest class="size-3.5" aria-hidden="true" />
                {summarizePullRequests(entry.issue.pullRequests)}
              </span>
              {#if entry.issue.pullRequests.length}
                <button
                  type="button"
                  class="inline-flex items-center gap-0.5 font-medium text-primary hover:underline"
                  onclick={() => toggleExpanded(key)}
                >
                  {#if isOpen}
                    <ChevronDown class="size-3.5" aria-hidden="true" />Hide PRs
                  {:else}
                    <ChevronRight class="size-3.5" aria-hidden="true" />Inspect PRs
                  {/if}
                </button>
              {/if}
            </div>

            {#if isOpen && entry.issue.pullRequests.length}
              <ul class="mt-2 space-y-1.5 border-t border-border/70 pt-2 text-xs" aria-label="Linked pull requests">
                {#each entry.issue.pullRequests as pr (`${pr.repo}#${pr.number}`)}
                  <li class="flex flex-col gap-0.5 rounded bg-surface px-2 py-1.5">
                    <div class="flex items-center justify-between gap-2">
                      <a
                        class="inline-flex min-w-0 items-center gap-1 truncate font-medium text-primary hover:underline"
                        href={pr.url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <span class="font-mono text-[0.7rem]">{pr.repo}#{pr.number}</span>
                        <span class="truncate">{pr.title}</span>
                        <ExternalLink class="size-3 shrink-0" aria-hidden="true" />
                      </a>
                      <Chip
                        tone={pr.state === 'merged'
                          ? 'success'
                          : pr.state === 'closed'
                            ? 'neutral'
                            : pr.state === 'draft'
                              ? 'neutral'
                              : 'info'}
                      >
                        {pr.state}
                      </Chip>
                    </div>
                    <div class="flex flex-wrap gap-2 text-[0.7rem] text-muted-foreground">
                      <span>@{pr.author}</span>
                      <span>CI: {pr.checkState}</span>
                      <span>Review: {pr.reviewState}</span>
                    </div>
                  </li>
                {/each}
              </ul>
            {/if}
          {:else}
            <p class="mt-1.5 text-xs text-muted-foreground">Not refreshed</p>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>
