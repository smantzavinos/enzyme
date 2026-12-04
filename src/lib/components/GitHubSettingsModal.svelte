<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { AlertTriangle, Check, GitBranch, Loader2, Plus, RefreshCw, Trash2, Users, X } from '@lucide/svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Chip from '$lib/components/ui/Chip.svelte';
  import Field from '$lib/components/ui/Field.svelte';
  import Modal from '$lib/components/ui/Modal.svelte';
  import { inputClass, selectClass } from '$lib/components/ui/styles';
  import type { WbsCommand } from '$lib/commands';
  import {
    DEFAULT_DWELL_THRESHOLD_HOURS,
    inferDefaultStatusRoles,
    normalizeGitHubRepo,
    type GitHubProjectField,
    type GitHubProjectSummary,
    type GitHubSingleSelectOption
  } from '$lib/github';
  import type { PlanApplication } from '$lib/plan-view';
  import type { WbsProject } from '$lib/wbs';

  let {
    project,
    application,
    disabled,
    onCommand,
    onClose
  }: {
    project: WbsProject;
    application: PlanApplication;
    disabled: boolean;
    onCommand: (command: WbsCommand) => Promise<boolean>;
    onClose: () => void;
  } = $props();

  const initial = untrack(() => project.github);
  let tokenConfigured = $state<boolean | undefined>();
  let statusError = $state('');
  let org = $state(initial?.org ?? '');
  let orgProjects = $state<GitHubProjectSummary[]>([]);
  let orgRepos = $state<string[]>([]);
  let loadingOrg = $state(false);
  let selectedProjectId = $state(initial?.projectId ?? '');
  let selectedProjectNumber = $state(initial?.projectNumber ?? 0);
  let selectedProjectTitle = $state(initial?.projectTitle ?? '');
  let trackingRepo = $state(initial?.trackingRepo ?? '');
  let manualTrackingRepo = $state(false);
  let activeRepos = $state<string[]>(initial?.activeRepos ? [...initial.activeRepos] : []);
  let activeRepoDraft = $state('');
  let loadingSchema = $state(false);
  let statusOptions = $state<GitHubSingleSelectOption[]>([]);
  let schemaFields = $state<GitHubProjectField[]>([]);
  let fixVersionFieldId = $state(initial?.fixVersionFieldId ?? '');
  let fixVersionFieldName = $state(initial?.fixVersionFieldName ?? '');
  let fixVersionFieldType = $state<'single-select' | 'text'>(initial?.fixVersionFieldType ?? 'single-select');
  let activeFixVersion = $state(initial?.activeFixVersion ?? '');
  let activeStatusNames = $state<string[]>(initial?.activeStatusNames ? [...initial.activeStatusNames] : []);
  let doneStatusNames = $state<string[]>(initial?.doneStatusNames ? [...initial.doneStatusNames] : []);
  let dwellHoursInput = $state(String(initial?.defaultDwellThresholdHours ?? DEFAULT_DWELL_THRESHOLD_HOURS));
  let savingConfig = $state(false);
  let localError = $state('');
  let savedBanner = $state('');

  let handleDrafts = $state<Record<string, string>>(
    Object.fromEntries((untrack(() => project.people) ?? []).map((p) => [p.id, p.githubHandle ?? '']))
  );
  let savingPersonId = $state<string | undefined>();

  const fixVersionFields = $derived(
    schemaFields.filter((f) => f.name !== 'Status' && (f.dataType === 'single-select' || f.dataType === 'text'))
  );
  const selectedFixField = $derived(fixVersionFields.find((f) => f.id === fixVersionFieldId));
  const fixVersionOptions = $derived(selectedFixField?.options ?? []);
  const roster = $derived([...(project.people ?? [])].sort((a, b) => a.name.localeCompare(b.name)));
  const trackingRepoOptions = $derived(
    trackingRepo && !orgRepos.includes(trackingRepo) ? [trackingRepo, ...orgRepos] : orgRepos
  );

  function addActiveRepo(raw?: string) {
    const candidate = (raw ?? activeRepoDraft).trim();
    if (!candidate) return;
    const normalized = normalizeGitHubRepo(
      candidate.includes('/') || !org.trim() ? candidate : `${org.trim()}/${candidate}`
    );
    if (!normalized) {
      localError = 'Enter a valid repository as owner/repo.';
      return;
    }
    localError = '';
    if (!activeRepos.includes(normalized)) activeRepos = [...activeRepos, normalized];
    if (raw === undefined) activeRepoDraft = '';
  }

  function removeActiveRepo(repo: string) {
    activeRepos = activeRepos.filter((entry) => entry !== repo);
  }

  $effect(() => {
    const people = project.people ?? [];
    const current = untrack(() => handleDrafts);
    const next: Record<string, string> = {};
    for (const person of people) {
      next[person.id] = current[person.id] ?? person.githubHandle ?? '';
    }
    handleDrafts = next;
  });

  onMount(() => {
    void loadStatus();
  });

  async function loadStatus() {
    statusError = '';
    try {
      const response = await application.githubStatus();
      if (!response.ok) throw new Error(response.error.message);
      tokenConfigured = response.configured;
      if (response.configured && org.trim()) {
        await loadOrg(true);
      }
    } catch (reason) {
      tokenConfigured = false;
      statusError = reason instanceof Error ? reason.message : 'Could not check GitHub status.';
    }
  }

  async function loadOrg(preserveExisting = false) {
    const cleanOrg = org.trim();
    if (!cleanOrg) {
      localError = 'Enter a GitHub organization login.';
      return;
    }
    loadingOrg = true;
    localError = '';
    try {
      const response = await application.listOrgGitHubProjects(cleanOrg);
      if (!response.ok) throw new Error(response.error.message);
      orgProjects = response.projects;
      orgRepos = response.repos;
      if (!preserveExisting || !selectedProjectId) {
        const first = response.projects[0];
        if (first) {
          selectedProjectId = first.id;
          selectedProjectNumber = first.number;
          selectedProjectTitle = first.title;
        }
      }
      if (!trackingRepo && response.repos[0]) trackingRepo = response.repos[0];
      if (selectedProjectId) await loadSchema(selectedProjectId, preserveExisting);
    } catch (reason) {
      localError = reason instanceof Error ? reason.message : 'Could not load GitHub organization.';
    } finally {
      loadingOrg = false;
    }
  }

  async function loadSchema(projectId: string, preserveExisting = false) {
    if (!projectId) return;
    loadingSchema = true;
    localError = '';
    try {
      const response = await application.getGitHubProjectSchema(projectId);
      if (!response.ok) throw new Error(response.error.message);
      statusOptions = response.statusField?.options ?? [];
      schemaFields = response.fields;

      const candidateFields = response.fields.filter(
        (f) => f.name !== 'Status' && (f.dataType === 'single-select' || f.dataType === 'text')
      );
      if (!preserveExisting || !candidateFields.some((f) => f.id === fixVersionFieldId)) {
        const preferred = candidateFields.find((f) => /fix.?version|release/i.test(f.name)) ?? candidateFields[0];
        if (preferred) {
          fixVersionFieldId = preferred.id;
          fixVersionFieldName = preferred.name;
          fixVersionFieldType = preferred.dataType === 'text' ? 'text' : 'single-select';
          if (preferred.options?.[0] && (!preserveExisting || !activeFixVersion)) {
            activeFixVersion = preferred.options[0].name;
          }
        }
      }

      if (!preserveExisting || (!activeStatusNames.length && !doneStatusNames.length)) {
        const inferred = inferDefaultStatusRoles(statusOptions);
        activeStatusNames = inferred.activeStatusNames;
        doneStatusNames = inferred.doneStatusNames;
      }
    } catch (reason) {
      localError = reason instanceof Error ? reason.message : 'Could not load GitHub Project schema.';
    } finally {
      loadingSchema = false;
    }
  }

  function selectProject(id: string) {
    selectedProjectId = id;
    const found = orgProjects.find((p) => p.id === id);
    if (found) {
      selectedProjectNumber = found.number;
      selectedProjectTitle = found.title;
    }
    void loadSchema(id, false);
  }

  function selectFixField(fieldId: string) {
    fixVersionFieldId = fieldId;
    const found = fixVersionFields.find((f) => f.id === fieldId);
    if (found) {
      fixVersionFieldName = found.name;
      fixVersionFieldType = found.dataType === 'text' ? 'text' : 'single-select';
      if (found.options?.length && !found.options.some((o) => o.name === activeFixVersion)) {
        activeFixVersion = found.options[0].name;
      }
    }
  }

  function toggleStatusRole(list: 'active' | 'done', name: string) {
    if (list === 'active') {
      activeStatusNames = activeStatusNames.includes(name)
        ? activeStatusNames.filter((entry) => entry !== name)
        : [...activeStatusNames, name];
      doneStatusNames = doneStatusNames.filter((entry) => entry !== name);
    } else {
      doneStatusNames = doneStatusNames.includes(name)
        ? doneStatusNames.filter((entry) => entry !== name)
        : [...doneStatusNames, name];
      activeStatusNames = activeStatusNames.filter((entry) => entry !== name);
    }
  }

  async function saveConfig(event: SubmitEvent) {
    event.preventDefault();
    localError = '';
    savedBanner = '';
    const dwellHours = Number(dwellHoursInput);
    if (!org.trim() || !selectedProjectId || !trackingRepo.trim() || !fixVersionFieldId || !activeFixVersion.trim()) {
      localError = 'Complete organization, project, tracking repo, Fix Version field, and active release.';
      return;
    }
    if (!Number.isFinite(dwellHours) || dwellHours <= 0) {
      localError = 'Default dwell threshold must be a positive number of hours.';
      return;
    }
    savingConfig = true;
    const ok = await onCommand({
      type: 'set-github-config',
      org: org.trim(),
      projectId: selectedProjectId,
      projectNumber: Math.max(1, selectedProjectNumber || 1),
      ...(selectedProjectTitle.trim() ? { projectTitle: selectedProjectTitle.trim() } : {}),
      trackingRepo: trackingRepo.trim(),
      ...(activeRepos.length ? { activeRepos } : {}),
      fixVersionFieldId,
      ...(fixVersionFieldName.trim() ? { fixVersionFieldName: fixVersionFieldName.trim() } : {}),
      fixVersionFieldType,
      activeFixVersion: activeFixVersion.trim(),
      ...(activeStatusNames.length ? { activeStatusNames } : {}),
      ...(doneStatusNames.length ? { doneStatusNames } : {}),
      defaultDwellThresholdHours: dwellHours
    });
    savingConfig = false;
    if (ok) savedBanner = 'GitHub integration settings saved.';
  }

  async function clearConfig() {
    savingConfig = true;
    localError = '';
    savedBanner = '';
    const ok = await onCommand({ type: 'clear-github-config' });
    savingConfig = false;
    if (ok) {
      savedBanner = 'GitHub integration cleared from this project.';
    }
  }

  async function saveHandle(personId: string) {
    savingPersonId = personId;
    localError = '';
    savedBanner = '';
    const raw = (handleDrafts[personId] ?? '').trim();
    const ok = await onCommand({
      type: 'set-person-github-handle',
      personId,
      githubHandle: raw ? raw : null
    });
    savingPersonId = undefined;
    if (ok) savedBanner = 'Roster GitHub handle updated.';
  }
</script>

<Modal
  title="GitHub integration"
  description="Bind this project to a GitHub Project (v2), active Fix Version scope, and map project roster members to GitHub handles."
  size="lg"
  {onClose}
>
  {#snippet icon()}<GitBranch class="size-4.5" aria-hidden="true" />{/snippet}

  <div class="max-h-[72vh] space-y-5 overflow-y-auto pr-1">
    {#if tokenConfigured === undefined}
      <p class="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 class="size-3.5 animate-spin" aria-hidden="true" />Checking server GitHub token configuration…
      </p>
    {:else if !tokenConfigured}
      <div class="rounded-lg border border-warning/40 bg-warning-soft/50 p-3 text-xs text-warning">
        <p class="flex items-center gap-1.5 font-semibold">
          <AlertTriangle class="size-3.5" aria-hidden="true" />GitHub token is not configured on the server
        </p>
        <p class="mt-1">
          Set <code class="font-mono">ENZYME_GITHUB_TOKEN</code> in <code class="font-mono">.env.local</code> or your shell
          environment and restart the server. Local planning continues to work normally without GitHub.
        </p>
        {#if statusError}<p class="mt-1 text-destructive">{statusError}</p>{/if}
      </div>
    {:else}
      <p class="flex items-center gap-1.5 text-xs text-success">
        <Check class="size-3.5" aria-hidden="true" />Server GitHub token configured (kept strictly server-side).
      </p>
    {/if}

    {#if localError}
      <p role="alert" class="rounded-md bg-destructive-soft px-3 py-2 text-xs text-destructive">{localError}</p>
    {/if}
    {#if savedBanner}
      <p role="status" class="rounded-md bg-success-soft px-3 py-2 text-xs text-success">{savedBanner}</p>
    {/if}

    <form class="space-y-4" onsubmit={saveConfig}>
      <div class="flex items-end gap-2">
        <Field label="GitHub organization" class="flex-1">
          <input
            class={inputClass}
            bind:value={org}
            placeholder="acme"
            disabled={disabled || savingConfig || loadingOrg}
          />
        </Field>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onclick={() => void loadOrg(false)}
          disabled={!tokenConfigured || loadingOrg || !org.trim()}
        >
          {#if loadingOrg}
            <Loader2 class="size-3.5 animate-spin" aria-hidden="true" />Loading…
          {:else}
            <RefreshCw class="size-3.5" aria-hidden="true" />Discover projects
          {/if}
        </Button>
      </div>

      <div class="grid gap-3 sm:grid-cols-2">
        <Field label="GitHub Project (v2)">
          {#if orgProjects.length}
            <select
              aria-label="GitHub Project (v2)"
              class={selectClass}
              value={selectedProjectId}
              onchange={(event) => selectProject(event.currentTarget.value)}
              disabled={disabled || savingConfig || loadingSchema}
            >
              {#each orgProjects as proj (proj.id)}
                <option value={proj.id}>#{proj.number} — {proj.title}</option>
              {/each}
            </select>
          {:else}
            <input
              class={inputClass}
              bind:value={selectedProjectId}
              placeholder="PVT_…"
              disabled={disabled || savingConfig}
            />
          {/if}
        </Field>

        <Field label="Default tracking repository">
          <div class="space-y-1">
            {#if orgRepos.length && !manualTrackingRepo}
              <select
                aria-label="Default tracking repository"
                class={selectClass}
                bind:value={trackingRepo}
                disabled={disabled || savingConfig}
              >
                {#each trackingRepoOptions as repo (repo)}
                  <option value={repo}>{repo}</option>
                {/each}
              </select>
            {:else}
              <input
                aria-label="Default tracking repository"
                class={inputClass}
                bind:value={trackingRepo}
                placeholder="owner/repo"
                disabled={disabled || savingConfig}
              />
            {/if}
            {#if orgRepos.length}
              <button
                type="button"
                class="text-[11px] font-medium text-primary hover:underline"
                onclick={() => (manualTrackingRepo = !manualTrackingRepo)}
              >
                {manualTrackingRepo ? 'Pick from discovered repos' : 'Not listed? Type owner/repo manually'}
              </button>
            {/if}
          </div>
        </Field>
      </div>

      <div class="rounded-lg border border-border bg-surface-muted/30 p-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="text-xs font-semibold text-muted-foreground uppercase">Active team repositories (optional)</p>
          {#if trackingRepo.trim() && !activeRepos.includes(trackingRepo.trim().toLowerCase())}
            <button
              type="button"
              class="text-[11px] font-medium text-primary hover:underline"
              onclick={() => addActiveRepo(trackingRepo)}
              disabled={disabled || savingConfig}
            >
              + Include tracking repo ({trackingRepo.trim()})
            </button>
          {/if}
        </div>
        <p class="mt-0.5 text-xs text-muted-foreground">
          Limit PR review queues and commit activity to your team's repos. Queries each repo directly (avoids Search API
          limits and includes teammates' private-repo commits). Leave empty to query the whole org.
        </p>

        {#if activeRepos.length}
          <div class="mt-2 flex flex-wrap gap-1.5">
            {#each activeRepos as repo (repo)}
              <span
                class="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2 py-0.5 font-mono text-xs text-foreground"
              >
                {repo}
                <button
                  type="button"
                  aria-label="Remove {repo}"
                  class="rounded-full p-0.5 text-muted-foreground hover:bg-surface-muted hover:text-foreground"
                  onclick={() => removeActiveRepo(repo)}
                  disabled={disabled || savingConfig}
                >
                  <X class="size-3" aria-hidden="true" />
                </button>
              </span>
            {/each}
          </div>
        {/if}

        <div class="mt-2 flex items-center gap-2">
          <input
            aria-label="Add active team repository"
            list="github-active-repo-options"
            class={inputClass}
            bind:value={activeRepoDraft}
            placeholder={org.trim() ? `${org.trim()}/service-repo` : 'owner/repo'}
            onkeydown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                addActiveRepo();
              }
            }}
            disabled={disabled || savingConfig}
          />
          <datalist id="github-active-repo-options">
            {#each orgRepos as repo (repo)}
              <option value={repo}></option>
            {/each}
          </datalist>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onclick={() => addActiveRepo()}
            disabled={disabled || savingConfig || !activeRepoDraft.trim()}
          >
            <Plus class="size-3.5" aria-hidden="true" />Add repo
          </Button>
        </div>
      </div>

      <div class="grid gap-3 sm:grid-cols-2">
        <Field label="Fix Version field">
          {#if fixVersionFields.length}
            <select
              aria-label="Fix Version field"
              class={selectClass}
              value={fixVersionFieldId}
              onchange={(event) => selectFixField(event.currentTarget.value)}
              disabled={disabled || savingConfig || loadingSchema}
            >
              {#each fixVersionFields as field (field.id)}
                <option value={field.id}>{field.name} ({field.dataType})</option>
              {/each}
            </select>
          {:else}
            <input
              class={inputClass}
              bind:value={fixVersionFieldId}
              placeholder="PVTSSF_…"
              disabled={disabled || savingConfig}
            />
          {/if}
        </Field>

        <Field label="Active release Fix Version">
          {#if fixVersionFieldType === 'single-select' && fixVersionOptions.length}
            <select
              aria-label="Active release Fix Version"
              class={selectClass}
              bind:value={activeFixVersion}
              disabled={disabled || savingConfig}
            >
              {#each fixVersionOptions as opt (opt.id)}
                <option value={opt.name}>{opt.name}</option>
              {/each}
            </select>
          {:else}
            <input
              class={inputClass}
              bind:value={activeFixVersion}
              placeholder="v2.4"
              disabled={disabled || savingConfig}
            />
          {/if}
        </Field>
      </div>

      <Field label="Default stage dwell warning threshold (hours)">
        <input
          class={inputClass}
          type="number"
          min="1"
          step="1"
          bind:value={dwellHoursInput}
          disabled={disabled || savingConfig}
        />
      </Field>

      {#if statusOptions.length}
        <div class="rounded-lg border border-border bg-surface-muted/40 p-3">
          <p class="text-xs font-semibold text-muted-foreground uppercase">Dynamic Status stage roles</p>
          <p class="mt-0.5 text-xs text-muted-foreground">
            Discovered from GitHub Project (v2). Mark which stages count as Active WIP vs. Done (excluded from dwell
            warnings).
          </p>
          <div class="mt-2.5 space-y-1.5">
            {#each statusOptions as opt (opt.id)}
              <div class="flex items-center justify-between gap-2 text-xs">
                <span class="font-medium">{opt.name}</span>
                <div class="flex items-center gap-3">
                  <label class="inline-flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={activeStatusNames.includes(opt.name)}
                      onchange={() => toggleStatusRole('active', opt.name)}
                    />
                    Active WIP
                  </label>
                  <label class="inline-flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={doneStatusNames.includes(opt.name)}
                      onchange={() => toggleStatusRole('done', opt.name)}
                    />
                    Done
                  </label>
                </div>
              </div>
            {/each}
          </div>
        </div>
      {/if}

      <div class="flex items-center justify-between gap-2 pt-1">
        {#if project.github}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onclick={() => void clearConfig()}
            disabled={disabled || savingConfig}
          >
            <Trash2 class="size-3.5" aria-hidden="true" />Clear GitHub config
          </Button>
        {:else}
          <span></span>
        {/if}
        <Button type="submit" size="sm" variant="primary" disabled={disabled || savingConfig}>
          {savingConfig ? 'Saving…' : 'Save GitHub settings'}
        </Button>
      </div>
    </form>

    <section class="border-t border-border pt-4" aria-labelledby="github-roster-heading">
      <div class="flex items-center gap-1.5">
        <Users class="size-4 text-muted-foreground" aria-hidden="true" />
        <h3 id="github-roster-heading" class="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Team GitHub handle mapping
        </h3>
      </div>
      <p class="mt-1 text-xs text-muted-foreground">
        Map Enzyme roster members to GitHub handles so Execution workload, review queues, and org-wide activity unify
        under one person.
      </p>

      {#if roster.length}
        <div class="mt-3 space-y-2">
          <div
            class="grid grid-cols-[minmax(8rem,1fr)_13rem_auto] items-center gap-2 px-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase"
          >
            <span>Enzyme person</span>
            <span>GitHub handle</span>
            <span class="sr-only">Action</span>
          </div>
          <ul class="space-y-2">
            {#each roster as person (person.id)}
              <li
                class="grid grid-cols-[minmax(8rem,1fr)_13rem_auto] items-center gap-2 rounded-lg border border-border/70 bg-surface-muted/30 px-2.5 py-2"
              >
                <div class="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span class="truncate text-sm font-medium text-foreground">{person.name}</span>
                  {#if person.githubHandle}
                    <Chip tone="info">@{person.githubHandle}</Chip>
                  {:else}
                    <Chip>Unmapped</Chip>
                  {/if}
                </div>
                <input
                  aria-label="GitHub handle for {person.name}"
                  class={inputClass}
                  value={handleDrafts[person.id] ?? ''}
                  placeholder="octocat"
                  oninput={(event) => {
                    handleDrafts = { ...handleDrafts, [person.id]: event.currentTarget.value };
                  }}
                  disabled={disabled || savingPersonId === person.id}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onclick={() => void saveHandle(person.id)}
                  disabled={disabled || savingPersonId === person.id}
                >
                  {savingPersonId === person.id ? 'Saving…' : 'Save'}
                </Button>
              </li>
            {/each}
          </ul>
        </div>
      {:else}
        <p class="mt-2 text-xs text-muted-foreground">
          Add people to this project's roster (press <kbd class="font-mono">a</kbd> on an item) to map GitHub handles.
        </p>
      {/if}
    </section>
  </div>
</Modal>
