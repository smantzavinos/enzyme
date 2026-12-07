<script lang="ts">
  import { Loader2, Tag } from '@lucide/svelte';
  import { GITHUB_FIX_VERSION_ALL, GITHUB_FIX_VERSION_NONE } from '$lib/github';
  import { selectClass } from '$lib/components/ui/styles';
  import { cn } from '$lib/utils';

  let {
    activeFixVersion,
    availableFixVersions,
    selectedFixVersions,
    loading = false,
    onChange
  }: {
    activeFixVersion: string;
    availableFixVersions: readonly string[];
    selectedFixVersions: readonly string[];
    loading?: boolean;
    onChange: (next: string[]) => void;
  } = $props();

  let detailsEl = $state<HTMLDetailsElement | undefined>();

  const isAll = $derived(selectedFixVersions.includes(GITHUB_FIX_VERSION_ALL));
  const selectedLower = $derived(new Set(selectedFixVersions.map((entry) => entry.toLowerCase())));
  const isDefaultOnly = $derived(
    !isAll &&
      selectedFixVersions.length === 1 &&
      selectedFixVersions[0]?.toLowerCase() === activeFixVersion.toLowerCase()
  );

  const summaryText = $derived.by(() => {
    if (isAll) return 'Fix Version: All';
    if (selectedFixVersions.length === 0) return `Fix Version: ${activeFixVersion}`;
    const labels = selectedFixVersions.map((entry) => (entry === GITHUB_FIX_VERSION_NONE ? 'No Fix Version' : entry));
    if (labels.length === 1) return `Fix Version: ${labels[0]}`;
    if (labels.length === 2) {
      const compact = selectedFixVersions.map((entry) => (entry === GITHUB_FIX_VERSION_NONE ? 'None' : entry));
      return `Fix Version: ${compact.join(', ')}`;
    }
    return `Fix Version: ${labels.length} selected`;
  });

  function isChecked(value: string): boolean {
    if (isAll) return true;
    return selectedLower.has(value.toLowerCase());
  }

  function expandedAllValues(): string[] {
    return [...availableFixVersions, GITHUB_FIX_VERSION_NONE];
  }

  function toggleValue(value: string, checked: boolean) {
    const targetLower = value.toLowerCase();
    if (checked) {
      if (isAll || selectedLower.has(targetLower)) return;
      onChange([...selectedFixVersions, value]);
      return;
    }

    const base = isAll ? expandedAllValues() : [...selectedFixVersions];
    const next = base.filter((entry) => entry.toLowerCase() !== targetLower);
    if (next.length === 0) {
      onChange([GITHUB_FIX_VERSION_ALL]);
      return;
    }
    onChange(next);
  }

  function selectDefault() {
    onChange([activeFixVersion]);
    if (detailsEl) detailsEl.open = false;
  }

  function selectAll() {
    onChange([GITHUB_FIX_VERSION_ALL]);
    if (detailsEl) detailsEl.open = false;
  }

  function handleWindowPointerDown(event: PointerEvent) {
    if (!detailsEl?.open) return;
    if (event.target instanceof Node && !detailsEl.contains(event.target)) {
      detailsEl.open = false;
    }
  }

  function handleWindowKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape' && detailsEl?.open) {
      detailsEl.open = false;
    }
  }
</script>

<svelte:window onpointerdown={handleWindowPointerDown} onkeydown={handleWindowKeyDown} />

<details bind:this={detailsEl} class="relative z-40" aria-label="Filter by Fix Version">
  <summary
    class={cn(
      selectClass,
      'flex h-7 min-w-36 cursor-pointer list-none items-center gap-1.5 py-0.5 pr-7 pl-2.5 text-xs font-medium select-none',
      !isDefaultOnly && 'border-primary/50 bg-primary-soft/50 text-foreground'
    )}
  >
    {#if loading}
      <Loader2 class="size-3.5 shrink-0 animate-spin text-primary" aria-hidden="true" />
    {:else}
      <Tag class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
    {/if}
    <span class="truncate">{summaryText}</span>
  </summary>

  <fieldset
    class="absolute top-full left-0 z-50 mt-1 min-w-60 rounded-lg border border-border bg-surface p-2 shadow-md"
  >
    <legend class="sr-only">Filter by Fix Version</legend>

    <div class="mb-1.5 flex items-center gap-1 border-b border-border pb-1.5">
      <button
        type="button"
        onclick={selectDefault}
        class={cn(
          'flex-1 cursor-pointer rounded-md px-2 py-1 text-left text-[11px] font-medium transition-colors',
          isDefaultOnly
            ? 'bg-primary-soft text-accent-foreground'
            : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
        )}
      >
        Default ({activeFixVersion})
      </button>
      <button
        type="button"
        onclick={selectAll}
        class={cn(
          'cursor-pointer rounded-md px-2 py-1 text-[11px] font-medium transition-colors',
          isAll
            ? 'bg-primary-soft text-accent-foreground'
            : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
        )}
      >
        All
      </button>
    </div>

    <ul class="max-h-60 space-y-0.5 overflow-y-auto">
      {#each availableFixVersions as version (version)}
        <li>
          <label
            class="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-xs text-foreground hover:bg-accent"
          >
            <input
              type="checkbox"
              class="size-3.5 accent-primary"
              checked={isChecked(version)}
              onchange={(event) => toggleValue(version, event.currentTarget.checked)}
            />
            <span class="min-w-0 flex-1 truncate">{version}</span>
            {#if version.toLowerCase() === activeFixVersion.toLowerCase()}
              <span class="shrink-0 text-[10px] text-muted-foreground">default</span>
            {/if}
          </label>
        </li>
      {/each}

      <li class="mt-1 border-t border-border/70 pt-1">
        <label
          class="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-xs text-foreground hover:bg-accent"
        >
          <input
            type="checkbox"
            class="size-3.5 accent-primary"
            checked={isChecked(GITHUB_FIX_VERSION_NONE)}
            onchange={(event) => toggleValue(GITHUB_FIX_VERSION_NONE, event.currentTarget.checked)}
          />
          <span class="min-w-0 flex-1 truncate text-muted-foreground">No Fix Version</span>
        </label>
      </li>
    </ul>
  </fieldset>
</details>
