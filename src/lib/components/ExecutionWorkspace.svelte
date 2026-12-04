<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- GitHub URLs are validated external links, not app routes. */
  import {
    AlertTriangle,
    ArrowUpDown,
    Clock,
    ExternalLink,
    GitBranch,
    GitCompareArrows,
    GitPullRequest,
    History,
    Layers,
    Loader2,
    RefreshCw,
    Search,
    UserPlus,
    Users
  } from '@lucide/svelte';
  import ExecutionIssueInspector from '$lib/components/ExecutionIssueInspector.svelte';
  import PeopleActivityPanel from '$lib/components/PeopleActivityPanel.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Chip from '$lib/components/ui/Chip.svelte';
  import { inputClass, panelClass, selectClass } from '$lib/components/ui/styles';
  import {
    deriveActiveNativeTasks,
    formatDwellDuration,
    normalizeGitHubHandle,
    summarizePullRequests,
    type GitHubExecutionItem,
    type GitHubExecutionResponse,
    type GitHubIssueOverlay
  } from '$lib/github';
  import type { PlanApplication } from '$lib/plan-view';
  import { calculateSchedule } from '$lib/scheduling';
  import { cn } from '$lib/utils';
  import { projectLabels, type WbsProject } from '$lib/wbs';

  type ExecutionTab = 'queue' | 'people';
  type LinkFilter = 'all' | 'linked' | 'unlinked';

  let {
    project,
    application,
    today,
    onOpenGitHubSettings,
    onOpenReconcile,
    onJumpToPlanItem
  }: {
    project: WbsProject;
    application: PlanApplication;
    today: string;
    onOpenGitHubSettings: () => void;
    onOpenReconcile: () => void;
    onJumpToPlanItem: (itemId: string) => void;
  } = $props();

  let activeTab = $state<ExecutionTab>('queue');
  let status = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
  let errorMessage = $state('');
  let snapshot = $state<Extract<GitHubExecutionResponse, { ok: true }> | undefined>();

  // Filters
  let search = $state('');
  let personFilter = $state<string>('all');
  let stageFilter = $state<string>('all');
  let linkFilter = $state<LinkFilter>('all');
  let labelFilter = $state<string>('all');
  let stalledOnly = $state(false);
  let sortByDwell = $state(false);
  let includeNativeTasks = $state(false);

  // Per-issue mutation states (strictly non-optimistic)
  let mutatingKeys = $state<Record<string, boolean>>({});
  let mutationErrors = $state<Record<string, string>>({});
  let editingAssigneesKey = $state<string | undefined>();
  let draftAssignees = $state<string[]>([]);
  let manualHandleInput = $state('');

  // Issue details inspector
  let inspectedIssue = $state<GitHubIssueOverlay | undefined>();

  async function loadExecution(forceRefresh = false) {
    if (!project.github) {
      snapshot = undefined;
      status = 'idle';
      return;
    }
    status = 'loading';
    errorMessage = '';
    try {
      const response = await application.loadGitHubExecution(forceRefresh ? { forceRefresh: true } : undefined);
      if (!response.ok) {
        status = 'error';
        errorMessage = response.error.message;
        return;
      }
      snapshot = response;
      status = 'ready';
    } catch (err) {
      status = 'error';
      errorMessage = err instanceof Error ? err.message : 'Could not load Execution workspace.';
    }
  }

  $effect(() => {
    const projectKey = project.github
      ? `${project.github.org}:${project.github.projectId}:${project.github.activeFixVersion}`
      : '';
    if (projectKey) {
      void loadExecution();
    } else {
      snapshot = undefined;
      status = 'idle';
    }
  });

  const rosterPeople = $derived([...(project.people ?? [])].sort((a, b) => a.name.localeCompare(b.name)));
  const peopleById = $derived(new Map(rosterPeople.map((person) => [person.id, person])));
  const peopleByHandle = $derived(
    new Map(
      rosterPeople
        .filter((person) => Boolean(person.githubHandle))
        .map((person) => [person.githubHandle!.toLowerCase(), person])
    )
  );
  const allLabels = $derived(projectLabels(project));

  // Fallback native tasks even if GitHub is not yet configured
  const localNativeTasks = $derived.by(() => {
    if (snapshot) return snapshot.activeNativeTasks;
    return deriveActiveNativeTasks(project, calculateSchedule(project), today);
  });

  const filteredItems = $derived.by<GitHubExecutionItem[]>(() => {
    const items = snapshot?.items ?? [];
    const q = search.trim().toLowerCase();
    const filtered = items.filter((entry) => {
      const { issue, linkedWbsItems } = entry;
      if (q) {
        const matchesIssue =
          issue.key.toLowerCase().includes(q) ||
          issue.title.toLowerCase().includes(q) ||
          issue.assignees.some((a) => a.toLowerCase().includes(q));
        const matchesWbs = linkedWbsItems.some(
          (w) =>
            w.title.toLowerCase().includes(q) ||
            w.number.toLowerCase().includes(q) ||
            (w.parentTitle?.toLowerCase().includes(q) ?? false)
        );
        if (!matchesIssue && !matchesWbs) return false;
      }
      if (personFilter === '__unassigned__') {
        if (issue.assignees.length > 0) return false;
      } else if (personFilter !== 'all') {
        if (!issue.assignees.includes(personFilter.toLowerCase())) return false;
      }
      if (stageFilter !== 'all') {
        const issueStage = issue.status ?? '__none__';
        if (issueStage !== stageFilter) return false;
      }
      if (linkFilter === 'linked' && linkedWbsItems.length === 0) return false;
      if (linkFilter === 'unlinked' && linkedWbsItems.length > 0) return false;
      if (labelFilter !== 'all') {
        const hasLabel = linkedWbsItems.some((w) =>
          w.labels.some((l) => l.toLowerCase() === labelFilter.toLowerCase())
        );
        if (!hasLabel) return false;
      }
      if (stalledOnly && !issue.stalled) return false;
      return true;
    });
    if (!sortByDwell) return filtered;
    return [...filtered].sort((a, b) => (b.issue.dwellHours ?? -1) - (a.issue.dwellHours ?? -1));
  });

  const stageGroups = $derived.by(() => {
    const groups: { id: string; name: string; items: GitHubExecutionItem[] }[] = [];
    const byName = new Map<string, GitHubExecutionItem[]>();
    for (const option of snapshot?.statusOptions ?? []) {
      const bucket: GitHubExecutionItem[] = [];
      byName.set(option.name, bucket);
      groups.push({ id: option.id, name: option.name, items: bucket });
    }
    const noStatus: GitHubExecutionItem[] = [];
    const unknownBuckets = new Map<string, GitHubExecutionItem[]>();
    for (const item of filteredItems) {
      const stageName = item.issue.status;
      if (!stageName) {
        noStatus.push(item);
      } else if (byName.has(stageName)) {
        byName.get(stageName)!.push(item);
      } else {
        let extra = unknownBuckets.get(stageName);
        if (!extra) {
          extra = [];
          unknownBuckets.set(stageName, extra);
          groups.push({ id: `stage:${stageName}`, name: stageName, items: extra });
        }
        extra.push(item);
      }
    }
    if (noStatus.length > 0) {
      groups.push({ id: '__none__', name: 'No Status', items: noStatus });
    }
    return groups;
  });

  const filteredNativeTasks = $derived.by(() => {
    if (!includeNativeTasks) return [];
    const q = search.trim().toLowerCase();
    return localNativeTasks.filter((task) => {
      if (q && !task.title.toLowerCase().includes(q) && !task.number.toLowerCase().includes(q)) return false;
      if (personFilter === '__unassigned__') {
        if (task.assigneeIds.length > 0) return false;
      } else if (personFilter !== 'all') {
        const matchedPerson = peopleByHandle.get(personFilter.toLowerCase());
        if (!matchedPerson || !task.assigneeIds.includes(matchedPerson.id)) return false;
      }
      if (labelFilter !== 'all' && !task.labels.some((l) => l.toLowerCase() === labelFilter.toLowerCase())) {
        return false;
      }
      return true;
    });
  });

  const totalStalledCount = $derived((snapshot?.items ?? []).filter((entry) => entry.issue.stalled).length);

  function replaceIssueInSnapshot(updated: GitHubIssueOverlay) {
    if (!snapshot) return;
    snapshot = {
      ...snapshot,
      items: snapshot.items.map((entry) => (entry.issue.key === updated.key ? { ...entry, issue: updated } : entry))
    };
  }

  async function handleStatusChange(entry: GitHubExecutionItem, nextOptionId: string, selectEl: HTMLSelectElement) {
    const key = entry.issue.key;
    const previousOptionId = entry.issue.statusOptionId ?? '';
    if (!nextOptionId || nextOptionId === previousOptionId) return;

    // Non-optimistic: revert select visually until authoritative server response succeeds.
    selectEl.value = previousOptionId;
    mutatingKeys = { ...mutatingKeys, [key]: true };
    const nextErrors = { ...mutationErrors };
    delete nextErrors[key];
    mutationErrors = nextErrors;

    try {
      const response = await application.updateGitHubStatus({
        repo: entry.issue.ref.repo,
        number: entry.issue.ref.number,
        ...(entry.issue.projectItemId ? { projectItemId: entry.issue.projectItemId } : {}),
        statusOptionId: nextOptionId
      });
      if (!response.ok) {
        mutationErrors = { ...mutationErrors, [key]: response.error.message };
        return;
      }
      replaceIssueInSnapshot(response.issue);
    } catch (err) {
      mutationErrors = {
        ...mutationErrors,
        [key]: err instanceof Error ? err.message : 'Could not update stage in GitHub.'
      };
    } finally {
      const updatedMutating = { ...mutatingKeys };
      delete updatedMutating[key];
      mutatingKeys = updatedMutating;
    }
  }

  function openAssigneeEditor(entry: GitHubExecutionItem) {
    editingAssigneesKey = entry.issue.key;
    draftAssignees = [...entry.issue.assignees];
    manualHandleInput = '';
  }

  function toggleDraftAssignee(handle: string) {
    const normalized = handle.toLowerCase();
    draftAssignees = draftAssignees.includes(normalized)
      ? draftAssignees.filter((entry) => entry !== normalized)
      : [...draftAssignees, normalized];
  }

  function addManualHandle() {
    const normalized = normalizeGitHubHandle(manualHandleInput);
    if (!normalized) return;
    if (!draftAssignees.includes(normalized)) {
      draftAssignees = [...draftAssignees, normalized];
    }
    manualHandleInput = '';
  }

  async function saveAssignees(entry: GitHubExecutionItem) {
    const key = entry.issue.key;
    mutatingKeys = { ...mutatingKeys, [key]: true };
    const nextErrors = { ...mutationErrors };
    delete nextErrors[key];
    mutationErrors = nextErrors;

    try {
      const response = await application.updateGitHubAssignees({
        repo: entry.issue.ref.repo,
        number: entry.issue.ref.number,
        assignees: draftAssignees
      });
      if (!response.ok) {
        mutationErrors = { ...mutationErrors, [key]: response.error.message };
        return;
      }
      replaceIssueInSnapshot(response.issue);
      editingAssigneesKey = undefined;
    } catch (err) {
      mutationErrors = {
        ...mutationErrors,
        [key]: err instanceof Error ? err.message : 'Could not update assignees in GitHub.'
      };
    } finally {
      const updatedMutating = { ...mutatingKeys };
      delete updatedMutating[key];
      mutatingKeys = updatedMutating;
    }
  }

  function handleFilterFromPeople(handle: string) {
    personFilter = handle || 'all';
    activeTab = 'queue';
  }
</script>

<main class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
  <div class="flex flex-wrap items-center justify-between gap-3">
    <div class="flex flex-wrap items-center gap-2">
      <div
        class="inline-flex rounded-lg border border-border bg-surface p-0.5"
        role="tablist"
        aria-label="Execution views"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'queue'}
          onclick={() => (activeTab = 'queue')}
          class={cn(
            'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
            activeTab === 'queue'
              ? 'bg-primary text-primary-foreground shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          <Layers class="size-3.5" aria-hidden="true" />
          Queue &amp; Delivery
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'people'}
          onclick={() => (activeTab = 'people')}
          class={cn(
            'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
            activeTab === 'people'
              ? 'bg-primary text-primary-foreground shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          <Users class="size-3.5" aria-hidden="true" />
          People &amp; Activity
        </button>
      </div>

      {#if project.github}
        <div class="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <Chip tone="info"
            >{project.github.org} · {project.github.projectTitle ?? `Project #${project.github.projectNumber}`}</Chip
          >
          <Chip tone="neutral">Fix Version: {project.github.activeFixVersion}</Chip>
          {#if project.github.activeRepos?.length}
            <Chip tone="neutral">
              {project.github.activeRepos.length} active {project.github.activeRepos.length === 1 ? 'repo' : 'repos'}
            </Chip>
          {/if}
          {#if totalStalledCount > 0}
            <Chip tone="warning">
              <AlertTriangle class="size-3" aria-hidden="true" />
              {totalStalledCount} stalled
            </Chip>
          {/if}
        </div>
      {/if}
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="secondary" onclick={onOpenGitHubSettings}>
        <GitBranch class="size-3.5" aria-hidden="true" />
        GitHub Settings
      </Button>
      {#if project.github}
        <Button size="sm" variant="secondary" onclick={onOpenReconcile}>
          <GitCompareArrows class="size-3.5" aria-hidden="true" />
          Reconcile
        </Button>
        {#if activeTab === 'queue'}
          <Button
            size="sm"
            variant="secondary"
            onclick={() => void loadExecution(true)}
            disabled={status === 'loading'}
          >
            <RefreshCw class="size-3.5" aria-hidden="true" />
            Refresh
          </Button>
        {/if}
      {/if}
    </div>
  </div>

  {#if !project.github}
    <div class={cn(panelClass, 'flex flex-col items-start gap-3 p-6')}>
      <h2 class="text-base font-semibold text-foreground">Connect a GitHub Project to start Execution tracking</h2>
      <p class="max-w-xl text-xs text-muted-foreground">
        Configure your GitHub organization, Project (v2), tracking repository, and active Fix Version to inspect live
        workflow stages, multi-repo pull request delivery, stage dwell times, and team workload.
      </p>
      <div class="flex flex-wrap items-center gap-3">
        <Button onclick={onOpenGitHubSettings}>
          <GitBranch class="size-4" aria-hidden="true" />
          Configure GitHub Scope
        </Button>
        <label class="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" bind:checked={includeNativeTasks} class="rounded border-border" />
          Show active native Enzyme tasks ({localNativeTasks.length})
        </label>
      </div>
    </div>

    {#if includeNativeTasks}
      <section aria-label="Active native Enzyme tasks" class={cn(panelClass, 'p-4')}>
        <h3 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Active Native Tasks (Enzyme) — {filteredNativeTasks.length}
        </h3>
        {#if filteredNativeTasks.length === 0}
          <p class="mt-2 text-xs text-muted-foreground">No active native Enzyme tasks match the current filters.</p>
        {:else}
          <ul class="mt-2 divide-y divide-border">
            {#each filteredNativeTasks as task (task.itemId)}
              <li class="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                <div class="min-w-0">
                  <button
                    type="button"
                    class="font-medium text-primary hover:underline"
                    onclick={() => onJumpToPlanItem(task.itemId)}
                  >
                    {task.number}
                    {task.title}
                  </button>
                  <p class="text-[11px] text-muted-foreground">
                    {task.startDate} → {task.finishDate} · {task.percentComplete}% complete
                  </p>
                </div>
                <Chip tone={task.missedDeadline ? 'danger' : 'neutral'}>{task.percentComplete}%</Chip>
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    {/if}
  {:else if activeTab === 'people'}
    <PeopleActivityPanel
      {application}
      {includeNativeTasks}
      onToggleNativeTasks={(value: boolean) => (includeNativeTasks = value)}
      {onJumpToPlanItem}
      onFilterQueueByPerson={handleFilterFromPeople}
    />
  {:else}
    <!-- Queue & Delivery Filters -->
    <div class={cn(panelClass, 'flex flex-wrap items-center gap-2.5 p-3')}>
      <label class="relative flex min-w-52 flex-1 items-center">
        <Search class="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" aria-hidden="true" />
        <input
          type="search"
          aria-label="Filter execution items"
          placeholder="Search issues, handles, WBS…"
          bind:value={search}
          class={cn(inputClass, 'h-8 pl-8 text-xs')}
        />
      </label>

      <select aria-label="Filter by person" bind:value={personFilter} class={cn(selectClass, 'h-8 w-44 text-xs')}>
        <option value="all">All people</option>
        <option value="__unassigned__">Unassigned</option>
        {#each rosterPeople.filter((p) => Boolean(p.githubHandle)) as person (person.id)}
          <option value={person.githubHandle!.toLowerCase()}>
            {person.name} (@{person.githubHandle})
          </option>
        {/each}
      </select>

      <select aria-label="Filter by stage" bind:value={stageFilter} class={cn(selectClass, 'h-8 w-40 text-xs')}>
        <option value="all">All stages</option>
        {#each snapshot?.statusOptions ?? [] as opt (opt.id)}
          <option value={opt.name}>{opt.name}</option>
        {/each}
        <option value="__none__">No Status</option>
      </select>

      <select aria-label="Filter by WBS link" bind:value={linkFilter} class={cn(selectClass, 'h-8 w-36 text-xs')}>
        <option value="all">All items</option>
        <option value="linked">Linked to WBS</option>
        <option value="unlinked">Unlinked</option>
      </select>

      {#if allLabels.length > 0}
        <select aria-label="Filter by WBS label" bind:value={labelFilter} class={cn(selectClass, 'h-8 w-36 text-xs')}>
          <option value="all">All labels</option>
          {#each allLabels as label (label)}
            <option value={label}>{label}</option>
          {/each}
        </select>
      {/if}

      <label class="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
        <input type="checkbox" bind:checked={stalledOnly} class="rounded border-border" />
        Stalled only
      </label>

      <Button
        size="sm"
        variant={sortByDwell ? 'primary' : 'ghost'}
        onclick={() => (sortByDwell = !sortByDwell)}
        title="Sort items inside each stage by longest dwell time first"
      >
        <ArrowUpDown class="size-3.5" aria-hidden="true" />
        Longest dwell
      </Button>

      <label class="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
        <input type="checkbox" bind:checked={includeNativeTasks} class="rounded border-border" />
        Include active native tasks
      </label>
    </div>

    {#if status === 'loading' && !snapshot}
      <div class="flex items-center gap-2 py-8 text-xs text-muted-foreground">
        <Loader2 class="size-4 animate-spin" aria-hidden="true" />
        Loading GitHub Project v2 execution queue…
      </div>
    {:else if status === 'error'}
      <div
        role="alert"
        class="rounded-lg border border-destructive/40 bg-destructive-soft p-4 text-xs text-destructive"
      >
        <p class="font-medium">Could not load Execution workspace</p>
        <p class="mt-1">{errorMessage}</p>
        <Button size="sm" variant="secondary" class="mt-2" onclick={() => void loadExecution()}>Retry</Button>
      </div>
    {:else if snapshot}
      <div class="space-y-4">
        {#each stageGroups as group (group.id)}
          {@const groupStalled = group.items.filter((entry) => entry.issue.stalled).length}
          <section aria-label={`Stage ${group.name}`} class={cn(panelClass, 'overflow-hidden')}>
            <header
              class="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-muted/50 px-4 py-2.5"
            >
              <div class="flex items-center gap-2">
                <h2 class="text-xs font-semibold uppercase tracking-wide text-foreground">{group.name}</h2>
                <Chip tone="neutral">{group.items.length}</Chip>
                {#if groupStalled > 0}
                  <Chip tone="warning">{groupStalled} stalled</Chip>
                {/if}
              </div>
            </header>

            {#if group.items.length === 0}
              <p class="px-4 py-3 text-xs text-muted-foreground">No items in this stage match the current filters.</p>
            {:else}
              <ul class="divide-y divide-border">
                {#each group.items as entry (entry.issue.key)}
                  {@const issue = entry.issue}
                  {@const isSaving = Boolean(mutatingKeys[issue.key])}
                  {@const rowError = mutationErrors[issue.key]}
                  <li class="space-y-2 px-4 py-3">
                    <div class="flex flex-wrap items-start justify-between gap-3">
                      <div class="min-w-0 flex-1 space-y-1">
                        <div class="flex flex-wrap items-center gap-2">
                          <a
                            href={issue.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            class="inline-flex items-center gap-1 font-mono text-xs font-semibold text-primary hover:underline"
                          >
                            {issue.key}
                            <ExternalLink class="size-3" aria-hidden="true" />
                          </a>
                          <span class="text-sm font-medium text-foreground">{issue.title}</span>
                          {#if issue.dwellHours !== undefined}
                            <span
                              class={cn(
                                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
                                issue.stalled
                                  ? 'bg-warning-soft text-warning'
                                  : 'bg-surface-muted text-muted-foreground'
                              )}
                              title={issue.dwellApproximate
                                ? 'Approximate dwell time (using project addition or issue creation timestamp)'
                                : `In ${issue.status ?? 'stage'} since ${issue.dwellEnteredAt ?? ''}`}
                            >
                              <Clock class="size-3" aria-hidden="true" />
                              {issue.dwellApproximate ? '≈ ' : ''}{formatDwellDuration(issue.dwellHours)}
                              {#if issue.stalled}
                                · Stalled
                              {/if}
                            </span>
                          {/if}
                        </div>

                        <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          <span class="inline-flex items-center gap-1">
                            <GitPullRequest class="size-3.5" aria-hidden="true" />
                            {summarizePullRequests(issue.pullRequests)}
                          </span>

                          {#if entry.linkedWbsItems.length > 0}
                            {#each entry.linkedWbsItems as wbs (wbs.itemId)}
                              <button
                                type="button"
                                class="inline-flex items-center gap-1 rounded-md border border-border bg-surface-muted/60 px-2 py-0.5 text-[11px] font-medium text-foreground hover:border-primary hover:text-primary"
                                onclick={() => onJumpToPlanItem(wbs.itemId)}
                                title="Jump to this item in Plan workspace"
                              >
                                WBS {wbs.number}: {wbs.title}
                              </button>
                            {/each}
                          {:else}
                            <Chip tone="neutral">Unlinked</Chip>
                          {/if}
                        </div>
                      </div>

                      <div class="flex flex-wrap items-center gap-2">
                        <label class="flex items-center gap-1 text-xs">
                          <span class="sr-only">Stage for {issue.key}</span>
                          <select
                            aria-label={`Stage for ${issue.key}`}
                            value={issue.statusOptionId ?? ''}
                            disabled={isSaving}
                            onchange={(event) =>
                              void handleStatusChange(entry, event.currentTarget.value, event.currentTarget)}
                            class={cn(selectClass, 'h-8 w-36 text-xs')}
                          >
                            {#if !issue.statusOptionId}
                              <option value="">No Status</option>
                            {/if}
                            {#each snapshot.statusOptions as opt (opt.id)}
                              <option value={opt.id}>{opt.name}</option>
                            {/each}
                          </select>
                        </label>

                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={isSaving}
                          onclick={() =>
                            editingAssigneesKey === issue.key
                              ? (editingAssigneesKey = undefined)
                              : openAssigneeEditor(entry)}
                        >
                          <UserPlus class="size-3.5" aria-hidden="true" />
                          {issue.assignees.length ? issue.assignees.map((h) => `@${h}`).join(', ') : 'Assign'}
                        </Button>

                        <Button
                          size="sm"
                          variant="ghost"
                          onclick={() => (inspectedIssue = issue)}
                          aria-label={`Inspect history and PRs for ${issue.key}`}
                        >
                          <History class="size-3.5" aria-hidden="true" />
                          Details
                        </Button>
                      </div>
                    </div>

                    {#if isSaving}
                      <p class="inline-flex items-center gap-1.5 text-xs text-info">
                        <Loader2 class="size-3 animate-spin" aria-hidden="true" />
                        Updating GitHub…
                      </p>
                    {/if}

                    {#if rowError}
                      <div
                        role="alert"
                        class="flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive-soft px-3 py-1.5 text-xs text-destructive"
                      >
                        <span>GitHub update failed: {rowError}</span>
                        <button
                          type="button"
                          class="underline"
                          onclick={() => {
                            const next = { ...mutationErrors };
                            delete next[issue.key];
                            mutationErrors = next;
                          }}
                        >
                          Dismiss
                        </button>
                      </div>
                    {/if}

                    {#if editingAssigneesKey === issue.key}
                      <div class="rounded-lg border border-border bg-surface-muted/40 p-3 text-xs">
                        <p class="font-medium text-foreground">Assignees for {issue.key}</p>
                        <div class="mt-2 flex flex-wrap gap-2">
                          {#each rosterPeople.filter((p) => Boolean(p.githubHandle)) as person (person.id)}
                            {@const handle = person.githubHandle!.toLowerCase()}
                            <label
                              class="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-surface px-2 py-1"
                            >
                              <input
                                type="checkbox"
                                checked={draftAssignees.includes(handle)}
                                onchange={() => toggleDraftAssignee(handle)}
                              />
                              <span>{person.name}</span>
                              <span class="font-mono text-muted-foreground">@{handle}</span>
                            </label>
                          {/each}
                          {#each draftAssignees.filter((h) => !peopleByHandle.has(h)) as extraHandle (extraHandle)}
                            <label
                              class="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-surface px-2 py-1"
                            >
                              <input type="checkbox" checked={true} onchange={() => toggleDraftAssignee(extraHandle)} />
                              <span class="font-mono">@{extraHandle}</span>
                            </label>
                          {/each}
                        </div>

                        <div class="mt-2.5 flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            placeholder="Add @handle…"
                            bind:value={manualHandleInput}
                            onkeydown={(event) => {
                              if (event.key === 'Enter') {
                                event.preventDefault();
                                addManualHandle();
                              }
                            }}
                            class={cn(inputClass, 'h-8 w-44 text-xs')}
                          />
                          <Button size="sm" variant="secondary" onclick={addManualHandle}>Add handle</Button>
                          <div class="ml-auto flex items-center gap-2">
                            <Button
                              size="sm"
                              variant="ghost"
                              onclick={() => (editingAssigneesKey = undefined)}
                              disabled={isSaving}
                            >
                              Cancel
                            </Button>
                            <Button size="sm" onclick={() => void saveAssignees(entry)} disabled={isSaving}>
                              Save assignees
                            </Button>
                          </div>
                        </div>
                      </div>
                    {/if}
                  </li>
                {/each}
              </ul>
            {/if}
          </section>
        {/each}

        {#if includeNativeTasks}
          <section aria-label="Active native Enzyme tasks" class={cn(panelClass, 'overflow-hidden border-dashed')}>
            <header
              class="flex items-center justify-between gap-2 border-b border-border bg-surface-muted/40 px-4 py-2.5"
            >
              <div class="flex items-center gap-2">
                <h2 class="text-xs font-semibold uppercase tracking-wide text-foreground">
                  Active Native Tasks (Enzyme)
                </h2>
                <Chip tone="neutral">{filteredNativeTasks.length}</Chip>
              </div>
              <span class="text-[11px] text-muted-foreground">
                Unlinked leaf items in progress or scheduled on/before {today}
              </span>
            </header>
            {#if filteredNativeTasks.length === 0}
              <p class="px-4 py-3 text-xs text-muted-foreground">No active native tasks match the current filters.</p>
            {:else}
              <ul class="divide-y divide-border">
                {#each filteredNativeTasks as task (task.itemId)}
                  <li class="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
                    <div class="min-w-0 space-y-0.5">
                      <div class="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          class="font-medium text-primary hover:underline"
                          onclick={() => onJumpToPlanItem(task.itemId)}
                        >
                          WBS {task.number}: {task.title}
                        </button>
                        <Chip tone={task.missedDeadline ? 'danger' : 'info'}>{task.percentComplete}%</Chip>
                      </div>
                      <p class="text-[11px] text-muted-foreground">
                        {task.startDate} → {task.finishDate}
                        {#if task.assigneeIds.length}
                          · {task.assigneeIds.map((id) => peopleById.get(id)?.name ?? id).join(', ')}
                        {/if}
                      </p>
                    </div>
                    <Button size="sm" variant="ghost" onclick={() => onJumpToPlanItem(task.itemId)}>
                      Open in Plan
                    </Button>
                  </li>
                {/each}
              </ul>
            {/if}
          </section>
        {/if}
      </div>
    {/if}
  {/if}
</main>

{#if inspectedIssue}
  <ExecutionIssueInspector issue={inspectedIssue} {application} onClose={() => (inspectedIssue = undefined)} />
{/if}
