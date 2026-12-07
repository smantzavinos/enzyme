<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- GitHub URLs are validated external links, not app routes. */
  import { onMount } from 'svelte';
  import { ExternalLink, GitCompareArrows, Link2, Loader2, Plus, RefreshCw, Unlink } from '@lucide/svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Chip from '$lib/components/ui/Chip.svelte';
  import Modal from '$lib/components/ui/Modal.svelte';
  import { inputClass, selectClass } from '$lib/components/ui/styles';
  import type { WbsCommand } from '$lib/commands';
  import {
    formatGitHubIssueRef,
    summarizePullRequests,
    type GitHubReconcileEntry,
    type GitHubReconcileResponse
  } from '$lib/github';
  import type { PlanApplication } from '$lib/plan-view';
  import { cn } from '$lib/utils';
  import type { VisibleItem, WbsProject } from '$lib/wbs';

  type BucketKey = 'tracked' | 'unscheduled' | 'drift' | 'unclassified';

  let {
    project,
    numberedItems,
    application,
    disabled,
    onCommand,
    onSelectItem,
    onGitHubMutated,
    onClose
  }: {
    project: WbsProject;
    numberedItems: VisibleItem[];
    application: PlanApplication;
    disabled: boolean;
    onCommand: (command: WbsCommand, selection?: string) => Promise<boolean>;
    onSelectItem: (itemId: string) => void;
    onGitHubMutated?: () => void;
    onClose: () => void;
  } = $props();

  let loading = $state(false);
  let error = $state('');
  let report = $state<Extract<GitHubReconcileResponse, { ok: true }> | undefined>();
  let activeBucket = $state<BucketKey>('unscheduled');
  let busyKey = $state<string | undefined>();
  let linkTargetByIssue = $state<Record<string, string>>({});
  let createParentByIssue = $state<Record<string, string>>({});
  let fixVersionDraftByIssue = $state<Record<string, string>>({});

  const itemById = $derived(new Map(numberedItems.map((entry) => [entry.item.id, entry])));

  const buckets = $derived.by(() => {
    if (!report) return [];
    return [
      { key: 'unscheduled' as const, label: 'Unscheduled', entries: report.buckets.unscheduled },
      { key: 'unclassified' as const, label: 'Unclassified', entries: report.buckets.unclassified },
      { key: 'drift' as const, label: 'Scope drift', entries: report.buckets.drift },
      { key: 'tracked' as const, label: 'Tracked & in-scope', entries: report.buckets.tracked }
    ];
  });
  const currentEntries = $derived(buckets.find((b) => b.key === activeBucket)?.entries ?? []);

  onMount(() => {
    void loadReconciliation();
  });

  async function loadReconciliation() {
    loading = true;
    error = '';
    try {
      const response = await application.reconcileGitHub();
      if (!response.ok) throw new Error(response.error.message);
      report = response;
      const drafts: Record<string, string> = {};
      for (const entry of [...response.buckets.unclassified, ...response.buckets.drift]) {
        drafts[entry.issue.key] = response.activeFixVersion;
      }
      fixVersionDraftByIssue = drafts;
    } catch (reason) {
      error = reason instanceof Error ? reason.message : 'Could not reconcile with GitHub.';
    } finally {
      loading = false;
    }
  }

  async function linkToExisting(entry: GitHubReconcileEntry) {
    const targetId = linkTargetByIssue[entry.issue.key] ?? numberedItems[0]?.item.id;
    if (!targetId) return;
    busyKey = entry.issue.key;
    error = '';
    const ok = await onCommand({
      type: 'add-github-issue-link',
      targetId,
      issue: formatGitHubIssueRef(entry.issue.ref)
    });
    busyKey = undefined;
    if (ok) await loadReconciliation();
  }

  async function createWbsAndLink(entry: GitHubReconcileEntry) {
    busyKey = entry.issue.key;
    error = '';
    const parentId = createParentByIssue[entry.issue.key] ?? '';
    let createdId: string | undefined;
    const beforeIds = new Set(numberedItems.map((n) => n.item.id));
    let createdOk: boolean;
    if (parentId) {
      createdOk = await onCommand({
        type: 'create-child',
        targetId: parentId,
        title: entry.issue.title,
        durationDays: 1
      });
    } else if (project.items.length === 0) {
      createdOk = await onCommand({ type: 'create-first', title: entry.issue.title, durationDays: 1 });
    } else {
      const lastTop = project.items[project.items.length - 1];
      createdOk = await onCommand({
        type: 'create-sibling',
        targetId: lastTop.id,
        title: entry.issue.title,
        durationDays: 1
      });
    }
    if (createdOk) {
      const findNew = (items: WbsProject['items']): string | undefined => {
        for (const item of items) {
          if (!beforeIds.has(item.id)) return item.id;
          const nested = findNew(item.children);
          if (nested) return nested;
        }
      };
      createdId = findNew(project.items);
      if (createdId) {
        await onCommand({
          type: 'add-github-issue-link',
          targetId: createdId,
          issue: formatGitHubIssueRef(entry.issue.ref)
        });
      }
      await loadReconciliation();
    }
    busyKey = undefined;
  }

  async function setFixVersion(entry: GitHubReconcileEntry, value: string | null) {
    busyKey = entry.issue.key;
    error = '';
    try {
      const response = await application.updateGitHubFixVersion({
        repo: entry.issue.ref.repo,
        number: entry.issue.ref.number,
        fixVersion: value
      });
      if (!response.ok) throw new Error(response.error.message);
      onGitHubMutated?.();
      await loadReconciliation();
    } catch (reason) {
      error = reason instanceof Error ? reason.message : 'Could not update Fix Version in GitHub.';
    } finally {
      busyKey = undefined;
    }
  }

  async function unlinkFromWbs(entry: GitHubReconcileEntry) {
    busyKey = entry.issue.key;
    error = '';
    for (const itemId of entry.linkedWbsItemIds) {
      await onCommand({
        type: 'remove-github-issue-link',
        targetId: itemId,
        repo: entry.issue.ref.repo,
        number: entry.issue.ref.number
      });
    }
    busyKey = undefined;
    await loadReconciliation();
  }
</script>

<Modal
  title="GitHub scope reconciliation"
  description="Compare WBS links against GitHub Project (v2) Fix Version scope and resolve unscheduled, drifted, or unclassified issues."
  size="lg"
  {onClose}
>
  {#snippet icon()}<GitCompareArrows class="size-4.5" aria-hidden="true" />{/snippet}

  <div class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      {#if report}
        <p class="text-xs text-muted-foreground">
          Active release Fix Version: <strong class="text-foreground">{report.activeFixVersion}</strong>
        </p>
      {:else}
        <span></span>
      {/if}
      <Button size="sm" variant="secondary" onclick={() => void loadReconciliation()} disabled={loading}>
        <RefreshCw class={loading ? 'size-3.5 animate-spin' : 'size-3.5'} aria-hidden="true" />Refresh
      </Button>
    </div>

    {#if error}
      <p role="alert" class="rounded-md bg-destructive-soft px-3 py-2 text-xs text-destructive">{error}</p>
    {/if}

    {#if loading && !report}
      <p class="flex items-center gap-2 py-6 text-sm text-muted-foreground">
        <Loader2 class="size-4 animate-spin" aria-hidden="true" />Reconciling plan against GitHub…
      </p>
    {:else if report}
      <div
        role="tablist"
        aria-label="Reconciliation buckets"
        class="flex flex-wrap gap-1.5 border-b border-border pb-2"
      >
        {#each buckets as bucket (bucket.key)}
          <button
            type="button"
            role="tab"
            aria-selected={activeBucket === bucket.key}
            onclick={() => (activeBucket = bucket.key)}
            class={cn(
              'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
              activeBucket === bucket.key
                ? 'bg-primary text-primary-foreground'
                : 'bg-surface-muted text-muted-foreground hover:text-foreground'
            )}
          >
            {bucket.label}
            <span class="rounded-full bg-background/20 px-1.5 py-0.5 text-[0.65rem] tabular-nums">
              {bucket.entries.length}
            </span>
          </button>
        {/each}
      </div>

      <div class="max-h-[55vh] space-y-2.5 overflow-y-auto pr-1">
        {#if currentEntries.length === 0}
          <p class="py-6 text-center text-sm text-muted-foreground">No items in this bucket.</p>
        {:else}
          {#each currentEntries as entry (entry.issue.key)}
            {@const busy = busyKey === entry.issue.key || disabled}
            <article class="rounded-lg border border-border bg-surface-muted/40 p-3">
              <div class="flex flex-wrap items-start justify-between gap-2">
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <a
                      class="inline-flex items-center gap-1 font-mono text-xs font-semibold text-primary hover:underline"
                      href={entry.issue.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {entry.issue.key}<ExternalLink class="size-3" aria-hidden="true" />
                    </a>
                    {#if entry.issue.status}<Chip tone="info">{entry.issue.status}</Chip>{/if}
                    {#if entry.issue.fixVersion}<Chip>{entry.issue.fixVersion}</Chip>{/if}
                    {#if !entry.inProject}<Chip tone="warning">Not in Project</Chip>{/if}
                  </div>
                  <p class="mt-1 text-sm font-medium">{entry.issue.title}</p>
                  <p class="mt-0.5 text-xs text-muted-foreground">
                    {summarizePullRequests(entry.issue.pullRequests)}
                    {#if entry.issue.assignees.length}
                      · {entry.issue.assignees.map((h) => `@${h}`).join(', ')}
                    {/if}
                  </p>
                </div>
              </div>

              {#if activeBucket === 'tracked'}
                <div class="mt-2 flex flex-wrap gap-1.5">
                  {#each entry.linkedWbsItemIds as wbsId (wbsId)}
                    {@const row = itemById.get(wbsId)}
                    {#if row}
                      <Button
                        size="sm"
                        variant="ghost"
                        onclick={() => {
                          onSelectItem(wbsId);
                          onClose();
                        }}
                      >
                        Jump to {row.number}
                        {row.item.title}
                      </Button>
                    {/if}
                  {/each}
                </div>
              {:else if activeBucket === 'unscheduled'}
                <div class="mt-2.5 flex flex-wrap items-center gap-2 border-t border-border/60 pt-2">
                  {#if numberedItems.length}
                    <select
                      aria-label="Link {entry.issue.key} to existing WBS item"
                      class="{selectClass} h-8 w-52 text-xs"
                      value={linkTargetByIssue[entry.issue.key] ?? numberedItems[0]?.item.id ?? ''}
                      onchange={(event) => {
                        linkTargetByIssue = { ...linkTargetByIssue, [entry.issue.key]: event.currentTarget.value };
                      }}
                      disabled={busy}
                    >
                      {#each numberedItems as row (row.item.id)}
                        <option value={row.item.id}>{row.number} {row.item.title}</option>
                      {/each}
                    </select>
                    <Button size="sm" variant="secondary" onclick={() => void linkToExisting(entry)} disabled={busy}>
                      <Link2 class="size-3.5" aria-hidden="true" />Link to WBS
                    </Button>
                  {/if}
                  <select
                    aria-label="Parent for new WBS item for {entry.issue.key}"
                    class="{selectClass} h-8 w-44 text-xs"
                    value={createParentByIssue[entry.issue.key] ?? ''}
                    onchange={(event) => {
                      createParentByIssue = { ...createParentByIssue, [entry.issue.key]: event.currentTarget.value };
                    }}
                    disabled={busy}
                  >
                    <option value="">Project root</option>
                    {#each numberedItems as row (row.item.id)}
                      <option value={row.item.id}>{row.number} {row.item.title}</option>
                    {/each}
                  </select>
                  <Button size="sm" variant="primary" onclick={() => void createWbsAndLink(entry)} disabled={busy}>
                    <Plus class="size-3.5" aria-hidden="true" />Create WBS item
                  </Button>
                </div>
              {:else if activeBucket === 'drift'}
                <div class="mt-2.5 flex flex-wrap items-center gap-2 border-t border-border/60 pt-2">
                  <Button
                    size="sm"
                    variant="primary"
                    onclick={() => void setFixVersion(entry, report?.activeFixVersion ?? null)}
                    disabled={busy}
                  >
                    Set Fix Version to {report.activeFixVersion}
                  </Button>
                  <Button size="sm" variant="ghost" onclick={() => void unlinkFromWbs(entry)} disabled={busy}>
                    <Unlink class="size-3.5" aria-hidden="true" />Unlink from WBS
                  </Button>
                </div>
              {:else if activeBucket === 'unclassified'}
                <div class="mt-2.5 flex flex-wrap items-center gap-2 border-t border-border/60 pt-2">
                  {#if report.fixVersionFieldType === 'single-select' && report.fixVersionOptions.length}
                    <select
                      aria-label="Fix Version for {entry.issue.key}"
                      class="{selectClass} h-8 w-40 text-xs"
                      value={fixVersionDraftByIssue[entry.issue.key] ?? report.activeFixVersion}
                      onchange={(event) => {
                        fixVersionDraftByIssue = {
                          ...fixVersionDraftByIssue,
                          [entry.issue.key]: event.currentTarget.value
                        };
                      }}
                      disabled={busy}
                    >
                      {#each report.fixVersionOptions as opt (opt.id)}
                        <option value={opt.name}>{opt.name}</option>
                      {/each}
                    </select>
                  {:else}
                    <input
                      aria-label="Fix Version for {entry.issue.key}"
                      class="{inputClass} h-8 w-40 text-xs"
                      value={fixVersionDraftByIssue[entry.issue.key] ?? report.activeFixVersion}
                      oninput={(event) => {
                        fixVersionDraftByIssue = {
                          ...fixVersionDraftByIssue,
                          [entry.issue.key]: event.currentTarget.value
                        };
                      }}
                      disabled={busy}
                    />
                  {/if}
                  <Button
                    size="sm"
                    variant="primary"
                    onclick={() =>
                      void setFixVersion(
                        entry,
                        fixVersionDraftByIssue[entry.issue.key] ?? report?.activeFixVersion ?? null
                      )}
                    disabled={busy}
                  >
                    {entry.inProject ? 'Set Fix Version' : 'Add to Project & classify'}
                  </Button>
                </div>
              {/if}
            </article>
          {/each}
        {/if}
      </div>
    {/if}
  </div>
</Modal>
