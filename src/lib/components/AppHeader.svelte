<script lang="ts">
  import {
    AlertTriangle,
    Check,
    Command,
    Copy,
    Download,
    FolderPlus,
    GitBranch,
    Loader2,
    Moon,
    RefreshCw,
    Sun,
    Workflow
  } from '@lucide/svelte';
  import { backlogViews, type Workspace } from '$lib/backlog';
  import Button from '$lib/components/ui/Button.svelte';
  import { selectClass } from '$lib/components/ui/styles';
  import { theme } from '$lib/theme.svelte';
  import { cn } from '$lib/utils';

  let {
    projects,
    selectedProject,
    projectTitle,
    workspace,
    backlog = false,
    onSelectWorkspace,
    onOpenGitHubSettings,
    status,
    error,
    onSelectProject,
    onCreateProject,
    onCloneProject,
    onReload,
    onShowHelp,
    onExport,
    exporting,
    exportError
  }: {
    projects: string[];
    selectedProject: string;
    projectTitle?: string;
    workspace?: Workspace;
    backlog?: boolean;
    onSelectWorkspace?: (workspace: Workspace) => void;
    onOpenGitHubSettings?: () => void;
    status: 'saved' | 'saving' | 'error';
    error: string;
    onSelectProject: (file: string) => void;
    onCreateProject: () => void;
    onCloneProject: () => void;
    onReload: () => void;
    onShowHelp: () => void;
    onExport: () => void;
    exporting: boolean;
    exportError: string;
  } = $props();
</script>

<header
  class="sticky top-0 z-30 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-surface/85 px-4 py-3 backdrop-blur"
>
  <div class="flex min-w-0 items-center gap-2.5">
    <span class="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
      <Workflow class="size-4.5" aria-hidden="true" />
    </span>
    <div class="min-w-0">
      <h1 class="text-sm leading-tight font-semibold tracking-tight">Enzyme</h1>
      {#if projectTitle}
        <p class="truncate text-xs leading-tight text-muted-foreground">{projectTitle}</p>
      {/if}
    </div>
  </div>

  <label class="flex items-center gap-2 text-xs text-muted-foreground">
    <span class="sr-only">Project file</span>
    <select
      id="project-file"
      aria-label="Project file"
      value={selectedProject}
      onchange={(event) => onSelectProject(event.currentTarget.value)}
      disabled={status === 'saving'}
      class={cn(selectClass, 'h-8 w-44 text-xs')}
    >
      {#each projects as file (file)}<option value={file}>{file}</option>{/each}
    </select>
  </label>

  <div class="flex items-center gap-1">
    <Button size="sm" variant="ghost" onclick={onCreateProject} disabled={status === 'saving'}>
      <FolderPlus class="size-3.5" aria-hidden="true" />New
    </Button>
    <Button size="sm" variant="ghost" onclick={onCloneProject} disabled={status === 'saving' || !projectTitle}>
      <Copy class="size-3.5" aria-hidden="true" />Clone
    </Button>
  </div>

  {#if onSelectWorkspace && projectTitle}
    <nav aria-label="Workspace" class="inline-flex flex-wrap rounded-lg border border-border bg-surface-muted/60 p-0.5">
      <button
        type="button"
        aria-current={workspace === 'plan' ? 'page' : undefined}
        onclick={() => onSelectWorkspace('plan')}
        class={cn(
          'rounded-md px-3 py-1 text-xs font-medium transition-colors',
          workspace === 'plan' ? 'bg-surface text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
        )}
      >
        {backlog ? 'WBS' : 'Plan'}
      </button>
      {#if backlog}{#each backlogViews as view (view)}<button
            type="button"
            aria-current={workspace === view ? 'page' : undefined}
            onclick={() => onSelectWorkspace(view)}
            class={cn(
              'cursor-pointer rounded-md px-3 py-1 text-xs font-medium transition-colors',
              workspace === view
                ? 'bg-surface text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            )}>{view}</button
          >{/each}{/if}
      <button
        type="button"
        aria-current={workspace === 'execution' ? 'page' : undefined}
        onclick={() => onSelectWorkspace('execution')}
        class={cn(
          'rounded-md px-3 py-1 text-xs font-medium transition-colors',
          workspace === 'execution'
            ? 'bg-surface text-foreground shadow-xs'
            : 'text-muted-foreground hover:text-foreground'
        )}
      >
        {backlog ? 'Queue & People' : 'Execution'}
      </button>
    </nav>
  {/if}

  {#if onOpenGitHubSettings && projectTitle}
    <Button size="sm" variant="ghost" onclick={onOpenGitHubSettings} disabled={status === 'saving'}>
      <GitBranch class="size-3.5" aria-hidden="true" />GitHub
    </Button>
  {/if}

  <div class="ml-auto flex flex-wrap items-center gap-2">
    <Button
      size="sm"
      onclick={onExport}
      disabled={exporting || status === 'saving' || !projectTitle}
      title="Download the full authoritative plan, including all notes and people, as an offline read-only snapshot."
    >
      <Download class="size-3.5" aria-hidden="true" />{exporting ? 'Exporting…' : 'Export HTML'}
    </Button>
    {#if exportError}<p role="alert" class="text-xs text-destructive">Export failed: {exportError}</p>{/if}
    <p
      role="status"
      aria-live="polite"
      class={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium',
        status === 'saved' && 'border-transparent bg-success-soft text-success',
        status === 'saving' && 'border-transparent bg-info-soft text-info',
        status === 'error' && 'border-transparent bg-destructive-soft text-destructive'
      )}
    >
      {#if status === 'saved'}
        <Check class="size-3.5" aria-hidden="true" />Saved
      {:else if status === 'saving'}
        <Loader2 class="size-3.5 animate-spin" aria-hidden="true" />Applying…
      {:else}
        <AlertTriangle class="size-3.5" aria-hidden="true" />Command failed: {error}
      {/if}
    </p>

    {#if status === 'error'}
      <Button size="sm" variant="secondary" onclick={onReload}>
        <RefreshCw class="size-3.5" aria-hidden="true" />Reload project
      </Button>
    {/if}

    <Button size="icon" variant="ghost" aria-label="Keyboard commands" onclick={onShowHelp}>
      <Command class="size-4" aria-hidden="true" />
    </Button>
    <Button
      size="icon"
      variant="ghost"
      aria-label={theme.dark ? 'Switch to light theme' : 'Switch to dark theme'}
      onclick={() => theme.toggle()}
    >
      {#if theme.dark}<Sun class="size-4" aria-hidden="true" />{:else}<Moon class="size-4" aria-hidden="true" />{/if}
    </Button>
  </div>
</header>
