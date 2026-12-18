<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import {
    CalendarDays,
    CircleCheck,
    CornerDownRight,
    FileWarning,
    Funnel,
    GitCompareArrows,
    ListTree,
    PanelRight,
    PanelRightClose,
    Plus,
    RefreshCw,
    Search,
    Sparkles,
    Trash2,
    ZoomIn,
    ZoomOut
  } from '@lucide/svelte';
  import type { PlanApplication, PlanViewData } from '$lib/plan-view';
  import type { ExportMetadata } from '$lib/export-snapshot';
  import type { WbsCommand } from '$lib/commands';
  import type { CreateProjectRequest } from '$lib/project-management';
  import { readPreference, writePreference } from '$lib/preferences';
  import ReadOnlyHeader from '$lib/components/ReadOnlyHeader.svelte';
  import BacklogWorkspace from './BacklogWorkspace.svelte';
  import { spineBoard, type Workspace } from '$lib/backlog';
  import AppHeader from '$lib/components/AppHeader.svelte';
  import BulkLabelControls from '$lib/components/BulkLabelControls.svelte';
  import DeleteSubtreeDialog from '$lib/components/DeleteSubtreeDialog.svelte';
  import DependencyPicker from '$lib/components/DependencyPicker.svelte';
  import ExecutionWorkspace from '$lib/components/ExecutionWorkspace.svelte';
  import GitHubReconcileModal from '$lib/components/GitHubReconcileModal.svelte';
  import GitHubSettingsModal from '$lib/components/GitHubSettingsModal.svelte';
  import AssigneePicker from '$lib/components/AssigneePicker.svelte';
  import MovePicker, { type MoveParentCandidate } from '$lib/components/MovePicker.svelte';
  import NotesEditor from '$lib/components/NotesEditor.svelte';
  import OutlineColumns from '$lib/components/OutlineColumns.svelte';
  import PersonFilter from '$lib/components/PersonFilter.svelte';
  import SprintFilter from '$lib/components/SprintFilter.svelte';
  import UnlinkedJiraIssues from '$lib/components/UnlinkedJiraIssues.svelte';
  import GanttTimeline from '$lib/components/GanttTimeline.svelte';
  import ItemPlanningPanel from '$lib/components/ItemPlanningPanel.svelte';
  import KeyboardHelpDialog from '$lib/components/KeyboardHelpDialog.svelte';
  import ProjectCalendar from '$lib/components/ProjectCalendar.svelte';
  import ProjectCreator from '$lib/components/ProjectCreator.svelte';
  import ScheduleDiagnostics from '$lib/components/ScheduleDiagnostics.svelte';
  import WbsTree from '$lib/components/WbsTree.svelte';
  import WorkItemEditor from '$lib/components/WorkItemEditor.svelte';
  import WhichKeyMenu from '$lib/components/WhichKeyMenu.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Chip from '$lib/components/ui/Chip.svelte';
  import PaneDivider from '$lib/components/ui/PaneDivider.svelte';
  import { inputClass, panelClass, selectClass } from '$lib/components/ui/styles';
  import { GANTT_ZOOMS, GANTT_ZOOM_LEVELS, isGanttZoomLevel, stepGanttZoom, type GanttZoomLevel } from '$lib/gantt';
  import { formatGitHubIssueRef, type GitHubOverlayState } from '$lib/github';
  import { createExecutionClientCache } from '$lib/execution-client-cache';
  import { BacklogSession } from '$lib/backlog-session.svelte';
  import {
    filterUnlinkedJiraIssues,
    type JiraIssueTypeFilter,
    type JiraOverlayState,
    type JiraSprint,
    type JiraSprintIssue
  } from '$lib/jira';
  import { calculateSchedule } from '$lib/scheduling';
  import {
    collapseDescendantTree,
    expandAncestorPath,
    expandDescendantTree,
    expansionStorageKey,
    parseStoredExpanded,
    reconcileExpanded
  } from '$lib/tree-expansion';
  import {
    DEFAULT_OUTLINE_COLUMNS,
    LEGACY_SHOW_JIRA_STATUS_KEY,
    OUTLINE_COLUMNS_STORAGE_KEY,
    moveOutlineColumn,
    parseOutlineLayout,
    serializeOutlineLayout,
    setOutlineColumnWidth,
    toggleOutlineColumn,
    type OutlineColumnId,
    type OutlineColumnWidths
  } from '$lib/outline-columns';
  import { cn } from '$lib/utils';
  import {
    allItems,
    descendantIds,
    filterVisibleItems,
    findItem,
    findParent,
    isItemCompleted,
    labelKey,
    projectLabels,
    visibleItems,
    type BulkLabelAction,
    type DependencyType,
    type WbsProject
  } from '$lib/wbs';

  /** Shared by the outline and the chart so their rows line up exactly. */
  const ROW_HEIGHT = 36;
  const DIVIDER_WIDTH = 6;
  const OUTLINE_WIDTH_KEY = 'enzyme-outline-width';
  const GANTT_ZOOM_KEY = 'enzyme-gantt-zoom';
  const DETAILS_COLLAPSED_KEY = 'enzyme-details-collapsed';
  const HIDE_COMPLETED_KEY = 'enzyme-hide-completed';

  const today = new Date().toISOString().slice(0, 10);

  let {
    data,
    application,
    metadata
  }: { data: PlanViewData; application?: PlanApplication; metadata?: ExportMetadata } = $props();
  const readOnly = $derived(application === undefined);
  const initialData = untrack(() => data);
  let project = $state<WbsProject | undefined>(initialData.ok ? initialData.project : undefined);
  let selectedId = $state<string | undefined>(initialData.ok ? initialData.project.items[0]?.id : undefined);
  let expanded = $state(new Set<string>());
  let labelFilter = $state<string | undefined>();
  let personFilterIds = $state<string[]>([]);
  let sprints = $state<JiraSprint[]>([]);
  let sprintsStatus = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
  let sprintsError = $state('');
  let selectedSprintId = $state<number | undefined>();
  let sprintIssues = $state<JiraSprintIssue[] | undefined>();
  let sprintIssuesStatus = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
  let sprintIssuesError = $state('');
  let unlinkedIssueTypes = $state<JiraIssueTypeFilter[]>([]);
  let searchQuery = $state('');
  let includeCollapsedMatches = $state(false);
  let checkedMatchIds = $state(new Set<string>());
  let searchInput = $state<HTMLInputElement>();
  let status = $state<'saved' | 'saving' | 'error'>('saved');
  let error = $state('');
  let revision = $state(initialData.ok ? initialData.revision : '');
  let inFlight = $state(false);
  let exporting = $state(false);
  let exportError = $state('');
  let editor = $state<{ mode: 'edit' | 'sibling' | 'child' | 'first'; target?: string } | undefined>();
  let confirmDelete = $state<string | undefined>();
  let help = $state(false);
  let calendarOpen = $state(false);
  let dependencyPickerOpen = $state(false);
  let movePickerOpen = $state(false);
  let notesEditorOpen = $state(false);
  let assigneePickerOpen = $state(false);
  let githubSettingsOpen = $state(false);
  let githubReconcileOpen = $state(false);
  const hasBacklog = $derived(!!application?.backlog && spineBoard(project?.github));
  let workspace = $state<Workspace>(untrack(() => (hasBacklog ? 'My Desk' : 'plan')));
  let projectCreator = $state<'create' | 'clone' | undefined>();
  let keyPrefix = $state<'project' | undefined>();
  /** Outline width in pixels, remembered locally so long titles stay readable. */
  let outlineWidth = $state(420);
  /** Timeline zoom stop, a local view preference rather than project data. */
  let zoom = $state<GanttZoomLevel>('day');
  /** Details sidebar visibility, another local view preference. */
  let detailsCollapsed = $state(false);
  /** Hide 100%-completed items from the Plan outline and Gantt timeline. */
  let hideCompleted = $state(false);
  /** Optional outline fields and their order, a local view preference. */
  let outlineColumns = $state<OutlineColumnId[]>([...DEFAULT_OUTLINE_COLUMNS]);
  let outlineColumnWidths = $state<OutlineColumnWidths>({});
  let jiraByItemId = $state<Record<string, JiraOverlayState>>({});
  const jiraRequestVersions = new Map<string, number>();
  const jiraRequests = new Set<AbortController>();
  let githubByItemId = $state<Record<string, GitHubOverlayState>>({});
  const githubRequestVersions = new Map<string, number>();
  const githubRequests = new Set<AbortController>();
  const executionCache = createExecutionClientCache();
  let backlogSession = $state.raw(new BacklogSession());
  function invalidateBacklog(resetFilters = false) {
    // Retire pending reads along with the old revision. They can only update their original session.
    backlogSession = resetFilters ? new BacklogSession() : backlogSession.withoutSnapshot();
  }
  let executionCacheVersion = $state(0);

  function invalidateExecutionCache(projectId: string | undefined = project?.projectId) {
    if (projectId) executionCache.invalidateSnapshots(projectId);
    executionCacheVersion += 1;
  }
  /** Measured so the outline can never crowd out the timeline on a small window. */
  let boardWidth = $state(0);
  let boardHeight = $state(0);
  let boardElement = $state<HTMLElement>();
  const usedOutlineWidth = $derived(boardWidth ? Math.min(outlineWidth, boardWidth * 0.7) : outlineWidth);

  const labels = $derived(project ? projectLabels(project) : []);
  const people = $derived(project?.people ?? []);
  const sprintIssueKeys = $derived(
    selectedSprintId !== undefined && sprintIssuesStatus === 'ready' && sprintIssues
      ? sprintIssues.map((issue) => issue.key)
      : undefined
  );
  const selectedSprint = $derived(sprints.find((sprint) => sprint.id === selectedSprintId));
  const linkedJiraKeys = $derived(
    new Set(
      project
        ? allItems(project)
            .map((item) => item.jira?.issueKey)
            .filter((key): key is string => Boolean(key))
        : []
    )
  );
  const unlinkedSprintIssues = $derived(
    sprintIssues ? filterUnlinkedJiraIssues(sprintIssues, linkedJiraKeys, unlinkedIssueTypes) : []
  );
  const filtered = $derived(
    project
      ? filterVisibleItems(
          project,
          expanded,
          searchQuery,
          includeCollapsedMatches,
          labelFilter,
          personFilterIds,
          sprintIssueKeys,
          hideCompleted
        )
      : { rows: [], matchingIds: new Set<string>() }
  );
  const visible = $derived(filtered.rows);
  const hiddenCompletedCount = $derived.by(() => {
    if (!project || !hideCompleted) return 0;
    const totalWithoutHidingCompleted = filterVisibleItems(
      project,
      expanded,
      searchQuery,
      includeCollapsedMatches,
      labelFilter,
      personFilterIds,
      sprintIssueKeys,
      false
    ).rows.length;
    return Math.max(0, totalWithoutHidingCompleted - visible.length);
  });
  const matchingIds = $derived(filtered.matchingIds);
  const filtering = $derived(
    Boolean(labelFilter || personFilterIds.length || searchQuery.trim() || sprintIssueKeys !== undefined)
  );
  const displayExpanded = $derived(
    filtering
      ? new Set(visible.map((entry) => entry.parentId).filter((id): id is string => id !== undefined))
      : expanded
  );
  const allMatchesChecked = $derived(matchingIds.size > 0 && checkedMatchIds.size === matchingIds.size);
  const selected = $derived(visible.find((entry) => entry.item.id === selectedId));
  const schedule = $derived(project ? calculateSchedule(project) : undefined);
  const selectedSchedule = $derived(selectedId && schedule ? schedule.items[selectedId] : undefined);
  const errorCount = $derived(schedule?.diagnostics.filter((entry) => entry.severity === 'error').length ?? 0);
  const jiraLinkedItemIds = $derived(
    project
      ? allItems(project)
          .filter((item) => item.jira)
          .map((item) => item.id)
      : []
  );
  const jiraRefreshing = $derived(Object.values(jiraByItemId).some((entry) => entry.state === 'loading'));
  const githubLinkedItemIds = $derived(
    project
      ? allItems(project)
          .filter((item) => (item.githubIssues?.length ?? 0) > 0)
          .map((item) => item.id)
      : []
  );
  const githubRefreshing = $derived(Object.values(githubByItemId).some((entry) => entry.state === 'loading'));

  $effect(() => {
    const valid = new Set([...checkedMatchIds].filter((id) => matchingIds.has(id)));
    if (valid.size !== checkedMatchIds.size) checkedMatchIds = valid;
  });

  /** Every item, numbered, so predecessor options read like the outline. */
  const numberedItems = $derived(
    project ? visibleItems(project, new Set(allItems(project).map((item) => item.id))) : []
  );
  const dependencyCandidates = $derived.by(() => {
    if (!project || !selectedId) return [];
    const target = findItem(project, selectedId);
    if (!target) return [];
    const excluded = descendantIds(target);
    target.dependencies.forEach((dependency) => excluded.add(dependency.predecessorId));
    let ancestor = findParent(project, selectedId);
    while (ancestor) {
      excluded.add(ancestor.id);
      ancestor = findParent(project, ancestor.id);
    }
    return numberedItems.filter((entry) => !excluded.has(entry.item.id));
  });
  const moveParentCandidates = $derived.by((): MoveParentCandidate[] => {
    if (!project || !selectedId) return [];
    const target = findItem(project, selectedId);
    if (!target) return [];
    const excluded = descendantIds(target);
    const parents: MoveParentCandidate[] = [{ parentId: null, number: '', title: 'Project root' }];
    numberedItems.forEach((entry) => {
      if (!excluded.has(entry.item.id)) {
        parents.push({ parentId: entry.item.id, number: entry.number, title: entry.item.title });
      }
    });
    return parents;
  });

  $effect(() => {
    const stored = Number(readPreference(OUTLINE_WIDTH_KEY));
    if (Number.isFinite(stored) && stored > 0) outlineWidth = stored;
  });
  $effect(() => {
    const stored = readPreference(GANTT_ZOOM_KEY);
    if (isGanttZoomLevel(stored)) zoom = stored;
  });
  $effect(() => {
    if (readPreference(DETAILS_COLLAPSED_KEY) === 'true') detailsCollapsed = true;
  });
  $effect(() => {
    if (readPreference(HIDE_COMPLETED_KEY) === 'true') hideCompleted = true;
  });
  const showJiraStatus = $derived(outlineColumns.includes('jira'));
  const showGitHubStatus = $derived(outlineColumns.includes('github'));
  function persistOutlineLayout(columns: OutlineColumnId[], widths: OutlineColumnWidths) {
    outlineColumns = columns;
    outlineColumnWidths = widths;
    writePreference(OUTLINE_COLUMNS_STORAGE_KEY, serializeOutlineLayout({ columns, widths }));
  }
  function setOutlineColumnVisible(id: OutlineColumnId, visible: boolean) {
    persistOutlineLayout(toggleOutlineColumn(outlineColumns, id, visible), outlineColumnWidths);
  }
  function setOutlineColumnOrder(id: OutlineColumnId, direction: -1 | 1) {
    persistOutlineLayout(moveOutlineColumn(outlineColumns, id, direction), outlineColumnWidths);
  }
  function resizeOutlineColumn(id: OutlineColumnId, width: number) {
    persistOutlineLayout(outlineColumns, setOutlineColumnWidth(outlineColumnWidths, id, width));
  }
  function toggleDetails() {
    detailsCollapsed = !detailsCollapsed;
    writePreference(DETAILS_COLLAPSED_KEY, String(detailsCollapsed));
  }
  function setZoom(level: GanttZoomLevel) {
    zoom = level;
    writePreference(GANTT_ZOOM_KEY, level);
  }
  /** Positive steps zoom in towards day columns; negative steps zoom out. */
  function zoomBy(steps: number) {
    setZoom(stepGanttZoom(zoom, steps));
  }
  function resizeOutline(width: number) {
    outlineWidth = width;
    writePreference(OUTLINE_WIDTH_KEY, String(width));
  }
  let focusRequest: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => {
    if (focusRequest !== undefined) clearTimeout(focusRequest);
    jiraRequests.forEach((request) => request.abort());
    githubRequests.forEach((request) => request.abort());
  });
  onMount(() => {
    const layout = parseOutlineLayout(
      readPreference(OUTLINE_COLUMNS_STORAGE_KEY),
      readPreference(LEGACY_SHOW_JIRA_STATUS_KEY) === 'true'
    );
    outlineColumns = layout.columns;
    outlineColumnWidths = layout.widths;
    if (project) {
      try {
        setExpanded(parseStoredExpanded(project, readPreference(expansionStorageKey(project.projectId))));
      } catch {
        // Browsers may deny storage access; the tree remains usable and collapsed.
      }
    }
    // Put keyboard users directly on the initial roving-tabindex item.
    select(selectedId);
  });
  function select(id: string | undefined, restoreFocus = true, preventScroll = false) {
    selectedId = id;
    if (focusRequest !== undefined) {
      clearTimeout(focusRequest);
      focusRequest = undefined;
    }
    // Native focus already moved when a user clicks or tabs to a tree row.
    // Scheduling another focus from that event creates competing callbacks
    // when selection changes quickly, which can make rows oscillate forever.
    if (!id || !restoreFocus) return;
    focusRequest = setTimeout(() => {
      focusRequest = undefined;
      const item = document.getElementById(`item-${id}`);
      if (item && document.activeElement !== item) item.focus({ preventScroll });
    });
  }
  function setExpanded(next: Set<string>, persist = true) {
    expanded = next;
    if (!persist || !project) return;
    try {
      writePreference(expansionStorageKey(project.projectId), JSON.stringify([...next].sort()));
    } catch {
      // Storage is optional; expansion still works for the current page lifetime.
    }
  }
  function expandItem(id: string, persist = true) {
    setExpanded(new Set(expanded).add(id), persist);
  }
  function toggleExpanded(id: string) {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpanded(next);
  }
  /**
   * Predecessor links always lead somewhere visible: active title/label/people filters
   * are cleared, then only the missing ancestor path is added to the saved tree
   * preference before focus moves to the selected outline row.
   */
  function selectPredecessor(id: string) {
    if (!project) return;
    const target = findItem(project, id);
    if (!target) return;
    if (filtering) {
      labelFilter = undefined;
      personFilterIds = [];
      selectedSprintId = undefined;
      sprintIssues = undefined;
      sprintIssuesStatus = 'idle';
      sprintIssuesError = '';
      searchQuery = '';
    }
    if (hideCompleted && isItemCompleted(target)) {
      hideCompleted = false;
      writePreference(HIDE_COMPLETED_KEY, 'false');
    }
    setExpanded(expandAncestorPath(project, expanded, id));
    select(id);
  }
  async function setHideCompleted(next: boolean) {
    hideCompleted = next;
    writePreference(HIDE_COMPLETED_KEY, String(next));
    await reconcileFilteredSelection();
  }
  async function reconcileFilteredSelection(restoreFocus = false) {
    await tick();
    const nextId = visible.some((entry) => entry.item.id === selectedId) ? selectedId : visible[0]?.item.id;
    select(nextId, restoreFocus);
  }
  async function setLabelFilter(value: string) {
    labelFilter = value || undefined;
    await reconcileFilteredSelection();
  }
  async function setPersonFilter(ids: string[]) {
    personFilterIds = ids;
    await reconcileFilteredSelection();
  }
  async function loadSprints() {
    if (sprintsStatus === 'loading' || sprintsStatus === 'ready') return;
    sprintsStatus = 'loading';
    sprintsError = '';
    try {
      if (!application) return;
      const body = await application.loadSprints();
      if (!body.ok) throw new Error(body.error.message);
      sprints = body.sprints;
      sprintsStatus = 'ready';
    } catch (reason) {
      sprints = [];
      sprintsStatus = 'error';
      sprintsError = reason instanceof Error ? reason.message : 'Could not load Jira sprints.';
    }
  }
  async function loadSprintIssues(sprintId: number) {
    sprintIssuesStatus = 'loading';
    sprintIssuesError = '';
    sprintIssues = undefined;
    try {
      if (!application) return;
      const body = await application.loadSprintIssues(sprintId);
      if (!body.ok) throw new Error(body.error.message);
      if (selectedSprintId !== sprintId) return;
      sprintIssues = body.issues;
      sprintIssuesStatus = 'ready';
      await reconcileFilteredSelection();
    } catch (reason) {
      if (selectedSprintId !== sprintId) return;
      sprintIssues = undefined;
      sprintIssuesStatus = 'error';
      sprintIssuesError = reason instanceof Error ? reason.message : 'Could not load sprint issues.';
    }
  }
  async function setSprintFilter(id: number | undefined) {
    selectedSprintId = id;
    if (id === undefined) {
      sprintIssues = undefined;
      sprintIssuesStatus = 'idle';
      sprintIssuesError = '';
      await reconcileFilteredSelection();
      return;
    }
    await loadSprintIssues(id);
  }
  async function setSearchQuery(value: string) {
    searchQuery = value;
    await reconcileFilteredSelection();
  }
  async function clearSearch() {
    searchQuery = '';
    await reconcileFilteredSelection(true);
  }
  function toggleCheckedMatch(id: string, checked?: boolean) {
    if (!matchingIds.has(id)) return;
    const next = new Set(checkedMatchIds);
    const shouldCheck = checked ?? !next.has(id);
    if (shouldCheck) next.add(id);
    else next.delete(id);
    checkedMatchIds = next;
  }
  function selectAllMatches(checked: boolean) {
    checkedMatchIds = checked ? new Set(matchingIds) : new Set<string>();
  }
  function applyBulkLabels(action: BulkLabelAction, label?: string) {
    if (!checkedMatchIds.size) return;
    void execute({ type: 'bulk-update-labels', targetIds: [...checkedMatchIds], action, ...(label ? { label } : {}) });
  }
  async function execute(
    command: WbsCommand,
    selection?: string,
    restoreTreeFocus = true,
    onApplied?: (affectedItemId?: string) => void
  ): Promise<boolean> {
    if (!application || inFlight) return false;
    inFlight = true;
    status = 'saving';
    try {
      const body = await application.execute(command, revision);
      if (!body.ok) throw new Error(body.error.message);
      project = body.project;
      setExpanded(reconcileExpanded(body.project, expanded));
      const authoritativeItems = new Map(allItems(body.project).map((item) => [item.id, item]));
      const remainingJira: Record<string, JiraOverlayState> = {};
      Object.entries(jiraByItemId).forEach(([itemId, overlay]) => {
        if (authoritativeItems.get(itemId)?.jira?.issueKey === overlay.issueKey) remainingJira[itemId] = overlay;
      });
      if (command.type === 'set-jira-link' || command.type === 'clear-jira-link') {
        jiraRequestVersions.set(command.targetId, (jiraRequestVersions.get(command.targetId) ?? 0) + 1);
        delete remainingJira[command.targetId];
      }
      jiraByItemId = remainingJira;
      const remainingGitHub: Record<string, GitHubOverlayState> = {};
      Object.entries(githubByItemId).forEach(([itemId, overlay]) => {
        if (authoritativeItems.get(itemId)?.githubIssues?.length) remainingGitHub[itemId] = overlay;
      });
      if (command.type === 'add-github-issue-link' || command.type === 'remove-github-issue-link') {
        githubRequestVersions.set(command.targetId, (githubRequestVersions.get(command.targetId) ?? 0) + 1);
        delete remainingGitHub[command.targetId];
      }
      if (command.type === 'set-github-config' || command.type === 'clear-github-config') {
        githubByItemId = {};
        invalidateExecutionCache(body.project.projectId);
      } else {
        githubByItemId = remainingGitHub;
        if (
          command.type === 'add-github-issue-link' ||
          command.type === 'remove-github-issue-link' ||
          command.type === 'create-person' ||
          command.type === 'edit-person' ||
          command.type === 'delete-person' ||
          command.type === 'set-person-github-handle'
        ) {
          invalidateExecutionCache(body.project.projectId);
        }
      }
      let nextSelection = selection ?? body.affectedItemId ?? selectedId;
      if (labelFilter) {
        const filterKey = labelKey(labelFilter);
        labelFilter = projectLabels(body.project).find((label) => labelKey(label) === filterKey);
      }
      const rosterIds = new Set((body.project.people ?? []).map((person) => person.id));
      personFilterIds = personFilterIds.filter((id) => rosterIds.has(id));
      const nextRows = filterVisibleItems(
        body.project,
        expanded,
        searchQuery,
        includeCollapsedMatches,
        labelFilter,
        personFilterIds,
        sprintIssueKeys,
        hideCompleted
      ).rows;
      if (!nextRows.some((entry) => entry.item.id === nextSelection)) {
        nextSelection = nextRows.find((entry) => entry.item.id === selectedId)?.item.id ?? nextRows[0]?.item.id;
      }
      selectedId = nextSelection;
      revision = body.revision;
      invalidateBacklog(command.type === 'set-github-config' || command.type === 'clear-github-config');
      status = 'saved';
      error = '';
      if (onApplied) onApplied(nextSelection);
      else if (restoreTreeFocus) select(nextSelection);
      return true;
    } catch (reason) {
      status = 'error';
      error = reason instanceof Error ? reason.message : 'Command failed.';
      return false;
    } finally {
      inFlight = false;
    }
  }
  function executeCommand(command: WbsCommand) {
    void execute(command);
  }
  async function refreshJira(itemIds: string[]) {
    if (!application || !project || !itemIds.length) return;
    if (itemIds.length > 100) {
      for (let start = 0; start < itemIds.length; start += 100) await refreshJira(itemIds.slice(start, start + 100));
      return;
    }
    const requestedProject = project;
    const requestedProjectId = requestedProject.projectId;
    const issueKeys = new Map<string, string>();
    const requestVersions = new Map<string, number>();
    itemIds.forEach((itemId) => {
      const issueKey = findItem(requestedProject, itemId)?.jira?.issueKey;
      if (issueKey) {
        issueKeys.set(itemId, issueKey);
        const version = (jiraRequestVersions.get(itemId) ?? 0) + 1;
        jiraRequestVersions.set(itemId, version);
        requestVersions.set(itemId, version);
      }
    });
    jiraByItemId = {
      ...jiraByItemId,
      ...Object.fromEntries([...issueKeys].map(([itemId, issueKey]) => [itemId, { state: 'loading', issueKey }]))
    };
    const request = new AbortController();
    jiraRequests.add(request);
    try {
      const body = await application.refreshJira(itemIds, request.signal);
      if (!body.ok) throw new Error(body.error.message);
      const activeProject = project;
      if (!activeProject || activeProject.projectId !== requestedProjectId || body.projectId !== requestedProjectId)
        return;
      const next = { ...jiraByItemId };
      Object.entries(body.results).forEach(([itemId, result]) => {
        const currentIssueKey = findItem(activeProject, itemId)?.jira?.issueKey;
        if (
          !currentIssueKey ||
          result.issueKey !== currentIssueKey ||
          jiraRequestVersions.get(itemId) !== requestVersions.get(itemId)
        )
          return;
        next[itemId] = result.ok
          ? { state: 'ready', issueKey: result.issueKey, issue: result.issue }
          : { state: 'error', issueKey: result.issueKey, message: result.error.message };
      });
      jiraByItemId = next;
    } catch (reason) {
      if (request.signal.aborted) return;
      const message = reason instanceof Error ? reason.message : 'Jira refresh failed.';
      const activeProject = project;
      if (!activeProject || activeProject.projectId !== requestedProjectId) return;
      const next = { ...jiraByItemId };
      issueKeys.forEach((issueKey, itemId) => {
        if (
          findItem(activeProject, itemId)?.jira?.issueKey === issueKey &&
          jiraRequestVersions.get(itemId) === requestVersions.get(itemId)
        )
          next[itemId] = { state: 'error', issueKey, message };
      });
      jiraByItemId = next;
    } finally {
      jiraRequests.delete(request);
    }
  }
  async function refreshGitHub(itemIds: string[]) {
    const requestedProject = project;
    if (!application || !requestedProject || !itemIds.length) return;
    const requestedProjectId = requestedProject.projectId;
    const targetIds: string[] = [];
    const requestVersions = new Map<string, number>();
    itemIds.forEach((itemId) => {
      if (findItem(requestedProject, itemId)?.githubIssues?.length) {
        targetIds.push(itemId);
        const version = (githubRequestVersions.get(itemId) ?? 0) + 1;
        githubRequestVersions.set(itemId, version);
        requestVersions.set(itemId, version);
      }
    });
    if (!targetIds.length) return;
    githubByItemId = {
      ...githubByItemId,
      ...Object.fromEntries(targetIds.map((itemId) => [itemId, { state: 'loading' as const }]))
    };
    const request = new AbortController();
    githubRequests.add(request);
    try {
      const body = await application.refreshGitHub(targetIds, request.signal);
      if (!body.ok) throw new Error(body.error.message);
      const activeProject = project;
      if (!activeProject || activeProject.projectId !== requestedProjectId || body.projectId !== requestedProjectId)
        return;
      const next = { ...githubByItemId };
      Object.entries(body.results).forEach(([itemId, results]) => {
        if (githubRequestVersions.get(itemId) !== requestVersions.get(itemId)) return;
        next[itemId] = { state: 'ready', results };
      });
      githubByItemId = next;
    } catch (reason) {
      if (request.signal.aborted) return;
      const message = reason instanceof Error ? reason.message : 'GitHub refresh failed.';
      const activeProject = project;
      if (!activeProject || activeProject.projectId !== requestedProjectId) return;
      const next = { ...githubByItemId };
      targetIds.forEach((itemId) => {
        if (githubRequestVersions.get(itemId) === requestVersions.get(itemId))
          next[itemId] = { state: 'error', message };
      });
      githubByItemId = next;
    } finally {
      githubRequests.delete(request);
    }
  }
  async function createAndLinkGitHubIssue(request: {
    itemId: string;
    title: string;
    body?: string;
    repo?: string;
    assignees?: string[];
  }): Promise<boolean> {
    if (!application || inFlight) return false;
    inFlight = true;
    status = 'saving';
    try {
      const response = await application.createAndLinkGitHubIssue({
        expectedRevision: revision,
        ...request
      });
      if (!response.ok) throw new Error(response.error.message);
      project = response.project;
      revision = response.revision;
      const existing = githubByItemId[request.itemId];
      const previousResults = existing?.state === 'ready' ? existing.results : [];
      const refKey = formatGitHubIssueRef(response.issue.ref);
      githubByItemId = {
        ...githubByItemId,
        [request.itemId]: {
          state: 'ready',
          results: [
            ...previousResults.filter((entry) => formatGitHubIssueRef(entry.ref) !== refKey),
            { ref: response.issue.ref, ok: true, issue: response.issue }
          ]
        }
      };
      invalidateExecutionCache(response.project.projectId);
      invalidateBacklog();
      status = 'saved';
      error = '';
      return true;
    } catch (reason) {
      status = 'error';
      error = reason instanceof Error ? reason.message : 'Could not create GitHub issue.';
      return false;
    } finally {
      inFlight = false;
    }
  }
  function closeGitHubSettings() {
    githubSettingsOpen = false;
    select(selectedId);
  }
  function closeGitHubReconcile() {
    githubReconcileOpen = false;
    select(selectedId);
  }
  function executeEditorCommand(command: WbsCommand) {
    void execute(command, undefined, false);
  }
  function saveProjectSchedule(projectSchedule: WbsProject['schedule']) {
    void execute({ type: 'set-project-schedule', ...projectSchedule });
  }
  function closeCalendar() {
    calendarOpen = false;
    select(selectedId);
  }
  function closeDependencyPicker() {
    dependencyPickerOpen = false;
    select(selectedId);
  }
  function closeMovePicker() {
    movePickerOpen = false;
    select(selectedId);
  }
  function closeNotesEditor() {
    notesEditorOpen = false;
    select(selectedId);
  }
  function closeAssigneePicker() {
    assigneePickerOpen = false;
    select(selectedId);
  }
  async function saveNotesFromEditor(notes: string) {
    if (!selectedId) return false;
    return notes
      ? execute({ type: 'set-item-notes', targetId: selectedId, notes })
      : execute({ type: 'clear-item-notes', targetId: selectedId });
  }
  async function saveAssigneesFromPicker(assigneeIds: string[]) {
    if (!selectedId) return false;
    return execute({ type: 'set-item-assignees', targetId: selectedId, assigneeIds });
  }
  async function createPersonFromPicker(name: string) {
    if (!project) return undefined;
    const existing = new Set((project.people ?? []).map((person) => person.id));
    const applied = await execute({ type: 'create-person', name }, selectedId, false);
    if (!applied || !project) return undefined;
    return (project.people ?? []).find((person) => !existing.has(person.id))?.id;
  }
  async function addDependencyFromPicker(predecessorId: string, dependencyType: DependencyType, lagDays: number) {
    if (!selectedId) return false;
    return execute({ type: 'add-dependency', targetId: selectedId, predecessorId, dependencyType, lagDays });
  }
  async function moveSelectedToParent(parentId: string | null) {
    if (!selectedId) return false;
    if (parentId) expandItem(parentId);
    return execute({ type: 'move-item', targetId: selectedId, parentId });
  }
  function reportCommandError(message: string) {
    error = message;
    status = 'error';
  }
  async function exportPlan() {
    if (!application || !project || inFlight || exporting) return;
    exporting = true;
    exportError = '';
    try {
      await application.exportHtml(revision);
    } catch (reason) {
      exportError = reason instanceof Error ? reason.message : 'Could not export this plan.';
    } finally {
      exporting = false;
    }
  }
  function retry() {
    application?.reload();
  }
  function switchProject(name: string) {
    application?.switchProject(name);
  }
  function focusProjectPicker() {
    document.getElementById('project-file')?.focus();
  }
  function runProjectKey(key: string) {
    keyPrefix = undefined;
    if (readOnly) {
      if (key === 'c') calendarOpen = true;
      else if (key === '?') help = true;
      return;
    }
    if (key === 'n') projectCreator = 'create';
    else if (key === 'd') projectCreator = 'clone';
    else if (key === 'c') calendarOpen = true;
    else if (key === 's') focusProjectPicker();
    else if (key === 'r') retry();
    else if (key === '?') help = true;
  }
  async function createProject(title: string, filename: string): Promise<string | undefined> {
    if (!application || inFlight || !projectCreator) return 'Another operation is still running.';
    inFlight = true;
    status = 'saving';
    const request: CreateProjectRequest =
      projectCreator === 'clone'
        ? { operation: 'clone', filename, title, sourceProject: data.selectedProject }
        : { operation: 'create', filename, title };
    try {
      const body = await application.createProject(request);
      if (!body.ok) {
        status = 'saved';
        return body.error.message;
      }
      switchProject(body.project);
      return undefined;
    } catch (reason) {
      status = 'saved';
      return reason instanceof Error ? reason.message : 'Could not create the project.';
    } finally {
      inFlight = false;
    }
  }
  function openEditor(mode: 'edit' | 'sibling' | 'child' | 'first', target = selectedId) {
    if (readOnly || !project || (mode !== 'first' && !target)) return;
    editor = { mode, target };
  }
  function commitEditor(draft: { title: string; durationDays: number }) {
    if (!project || !editor || inFlight) return;
    const currentEditor = editor;
    const { title, durationDays } = draft;
    let command: WbsCommand;
    if (currentEditor.mode === 'edit')
      command = { type: 'edit-item', targetId: currentEditor.target!, title, durationDays };
    else if (currentEditor.mode === 'first') command = { type: 'create-first', title, durationDays };
    else
      command = {
        type: currentEditor.mode === 'sibling' ? 'create-sibling' : 'create-child',
        targetId: currentEditor.target!,
        title,
        durationDays
      };
    if (currentEditor.mode === 'child' && currentEditor.target) expandItem(currentEditor.target, false);
    void execute(command, undefined, false, (affectedItemId) => {
      editor = undefined;
      // Wait until the modal's focus scope has been destroyed and restored its
      // trigger before focusing the authoritative selection. Otherwise dialog
      // restoration and row selection can repeatedly steal focus from each other.
      void tick().then(() => select(affectedItemId ?? currentEditor.target ?? selectedId));
    });
  }
  function cancelEditor() {
    editor = undefined;
    select(selectedId);
  }
  function deleteSelected() {
    if (readOnly || !project || !selectedId || !selected) return;
    confirmDelete = selectedId;
  }
  function doDelete(id: string) {
    if (!project) return;
    const parent = findParent(project, id);
    const siblings = parent ? parent.children : project.items;
    const index = siblings.findIndex((item) => item.id === id);
    const fallback =
      siblings[index + 1]?.id ??
      siblings[index - 1]?.id ??
      parent?.id ??
      project.items.find((item) => item.id !== id)?.id;
    confirmDelete = undefined;
    void execute({ type: 'delete-subtree', targetId: id }, fallback);
  }
  function keydown(event: KeyboardEvent) {
    if (
      !project ||
      editor ||
      confirmDelete ||
      help ||
      calendarOpen ||
      dependencyPickerOpen ||
      movePickerOpen ||
      notesEditorOpen ||
      assigneePickerOpen ||
      projectCreator ||
      inFlight
    )
      return;
    const target = event.target as HTMLElement;
    if (target.matches('input,textarea,select,[contenteditable=true]')) return;
    const key = event.key;
    // Ctrl+e/Ctrl+y and Ctrl+d/Ctrl+u are viewport commands handled once at the window level.
    // Let them bubble instead of interpreting Ctrl+e as edit or Ctrl+d as dependency editing.
    if (event.ctrlKey && !event.metaKey && !event.altKey && ['d', 'e', 'u', 'y'].includes(key.toLowerCase())) return;
    if (key === 'Escape' && searchQuery) {
      void clearSearch();
      event.preventDefault();
      return;
    }
    if (keyPrefix) {
      keyPrefix = undefined;
      if (key !== 'Escape') runProjectKey(key);
      event.preventDefault();
      return;
    }
    if (key === 'p' && !event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey) {
      keyPrefix = 'project';
      event.preventDefault();
      return;
    }
    if (
      readOnly &&
      !event.ctrlKey &&
      (event.altKey || ['e', 'Enter', 'd', 'm', 'n', 'a', 'o', 'O', 'x', ' '].includes(key))
    )
      return;
    const row = selected,
      index = visible.findIndex((entry) => entry.item.id === selectedId);
    const altOnly = event.altKey && !event.ctrlKey && !event.metaKey;
    const shiftOnly = event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;
    const unmodified = !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;
    let handled = true;
    if (altOnly && !event.repeat && selectedId && (event.code === 'KeyJ' || event.code === 'ArrowDown'))
      void execute({ type: 'move-down', targetId: selectedId });
    else if (altOnly && !event.repeat && selectedId && (event.code === 'KeyK' || event.code === 'ArrowUp'))
      void execute({ type: 'move-up', targetId: selectedId });
    else if (altOnly && !event.repeat && selectedId && (event.code === 'KeyL' || event.code === 'ArrowRight')) {
      const parent = findParent(project, selectedId);
      const siblings = parent ? parent.children : project.items;
      const siblingIndex = siblings.findIndex((item) => item.id === selectedId);
      const newParent = siblings[siblingIndex - 1];
      if (newParent) expandItem(newParent.id, false);
      void execute({ type: 'indent', targetId: selectedId });
    } else if (altOnly && !event.repeat && selectedId && (event.code === 'KeyH' || event.code === 'ArrowLeft'))
      void execute({ type: 'outdent', targetId: selectedId });
    else if (shiftOnly && !event.repeat && selectedId && event.code === 'KeyL')
      setExpanded(expandDescendantTree(project, expanded, selectedId));
    else if (shiftOnly && !event.repeat && selectedId && event.code === 'KeyH')
      setExpanded(collapseDescendantTree(project, expanded, selectedId));
    else if (unmodified && (key === 'j' || key === 'ArrowDown') && visible[index + 1])
      select(visible[index + 1].item.id);
    else if (unmodified && (key === 'k' || key === 'ArrowUp') && visible[index - 1]) select(visible[index - 1].item.id);
    else if (unmodified && (key === 'h' || key === 'ArrowLeft') && row) {
      if (filtering) {
        const ancestor = visible.slice(0, index).findLast((entry) => entry.depth < row.depth);
        if (ancestor) select(ancestor.item.id);
      } else if (expanded.has(row.item.id)) toggleExpanded(row.item.id);
      else select(row.parentId);
    } else if (unmodified && (key === 'l' || key === 'ArrowRight') && row) {
      const firstVisibleChild = visible[index + 1]?.depth > row.depth ? visible[index + 1] : undefined;
      if (filtering) {
        if (firstVisibleChild) select(firstVisibleChild.item.id);
      } else if (row.item.children.length && !expanded.has(row.item.id)) toggleExpanded(row.item.id);
      else if (firstVisibleChild) select(firstVisibleChild.item.id);
    } else if (unmodified && key === ' ' && searchQuery.trim() && selectedId && matchingIds.has(selectedId))
      toggleCheckedMatch(selectedId);
    else if (unmodified && (key === 'e' || key === 'Enter') && selectedId) openEditor('edit');
    else if (unmodified && key === 'd' && !event.repeat && selectedId) dependencyPickerOpen = true;
    else if (unmodified && key === 'm' && !event.repeat && selectedId) movePickerOpen = true;
    else if (unmodified && key === 'n' && !event.repeat && selectedId) notesEditorOpen = true;
    else if (unmodified && key === 'a' && !event.repeat && selectedId) assigneePickerOpen = true;
    else if (unmodified && key === 'o' && !event.repeat) openEditor('sibling');
    else if (shiftOnly && key === 'O' && !event.repeat) openEditor('child');
    else if (unmodified && key === 'x' && !event.repeat) deleteSelected();
    else if (key === '?') help = true;
    else handled = false;
    if (handled) event.preventDefault();
  }
  function moveHalfPage(direction: -1 | 1) {
    if (!boardElement || !visible.length) return;
    const currentIndex = Math.max(
      0,
      visible.findIndex((entry) => entry.item.id === selectedId)
    );
    const rowCount = Math.max(1, Math.floor(boardElement.clientHeight / ROW_HEIGHT / 2));
    const targetIndex = Math.max(0, Math.min(visible.length - 1, currentIndex + direction * rowCount));
    const target = visible[targetIndex];
    boardElement.scrollBy({ top: direction * Math.floor(boardElement.clientHeight * 0.5) });
    if (target) select(target.item.id, true, true);
  }
  /**
   * View keys are handled at the window rather than on the tree, so they keep
   * working after clicking a chart or toolbar control. The tree handler
   * deliberately ignores these keys, so a focused tree cannot trigger twice.
   */
  function jumpToPlanItem(itemId: string) {
    workspace = 'plan';
    if (!project) return;
    const target = findItem(project, itemId);
    labelFilter = undefined;
    personFilterIds = [];
    selectedSprintId = undefined;
    searchQuery = '';
    if (hideCompleted && target && isItemCompleted(target)) {
      hideCompleted = false;
      writePreference(HIDE_COMPLETED_KEY, 'false');
    }
    setExpanded(expandAncestorPath(project, expanded, itemId));
    select(itemId);
  }
  function viewKeydown(event: KeyboardEvent) {
    if (workspace !== 'plan') return;
    if (
      editor ||
      confirmDelete ||
      help ||
      calendarOpen ||
      dependencyPickerOpen ||
      movePickerOpen ||
      notesEditorOpen ||
      assigneePickerOpen ||
      githubSettingsOpen ||
      githubReconcileOpen ||
      projectCreator
    )
      return;
    const target = event.target as HTMLElement | null;
    if (event.key === 'Escape' && searchQuery) {
      void clearSearch();
      event.preventDefault();
      return;
    }
    if (target?.matches('input,textarea,select,[contenteditable=true]')) return;
    const key = event.key.toLowerCase();
    if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey) {
      searchInput?.focus();
      keyPrefix = undefined;
      event.preventDefault();
      return;
    }
    if (event.ctrlKey && !event.metaKey && !event.altKey && ['d', 'e', 'u', 'y'].includes(key)) {
      if (key === 'd' || key === 'u') moveHalfPage(key === 'd' ? 1 : -1);
      else boardElement?.scrollBy({ top: key === 'e' ? ROW_HEIGHT : -ROW_HEIGHT });
      keyPrefix = undefined;
      event.preventDefault();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === '+' || event.key === '=') zoomBy(1);
    else if (event.key === '-' || event.key === '_') zoomBy(-1);
    else if (event.key === '\\') toggleDetails();
    else return;
    event.preventDefault();
  }
</script>

<svelte:window onclick={() => (keyPrefix = undefined)} onkeydown={viewKeydown} />

<div class="relative flex h-dvh flex-col overflow-hidden">
  {#if readOnly}
    <ReadOnlyHeader
      projectTitle={project?.title ?? 'Project unavailable'}
      {metadata}
      onShowHelp={() => (help = true)}
    />
  {:else}
    <AppHeader
      projects={data.projects}
      selectedProject={data.selectedProject}
      projectTitle={project?.title}
      {workspace}
      backlog={hasBacklog}
      onSelectWorkspace={(next: Workspace) => (workspace = next)}
      onOpenGitHubSettings={() => (githubSettingsOpen = true)}
      {status}
      {error}
      onSelectProject={switchProject}
      onCreateProject={() => (projectCreator = 'create')}
      onCloneProject={() => (projectCreator = 'clone')}
      onReload={retry}
      onShowHelp={() => (help = true)}
      onExport={() => void exportPlan()}
      {exporting}
      {exportError}
    />
  {/if}

  {#if !project}
    <main class="mx-auto w-full max-w-2xl p-6">
      <section role="alert" class={cn(panelClass, 'p-6')}>
        <div class="flex items-center gap-2.5">
          <span class="flex size-9 items-center justify-center rounded-lg bg-destructive-soft text-destructive">
            <FileWarning class="size-4.5" aria-hidden="true" />
          </span>
          <h2 class="text-base font-semibold tracking-tight">Project unavailable</h2>
        </div>
        {#if !data.ok}
          <p class="mt-3 text-sm">{data.error.message}</p>
          <p class="mt-2 text-xs text-muted-foreground">
            Runtime file: <code class="rounded bg-surface-muted px-1.5 py-0.5 font-mono">{data.error?.path}</code>
          </p>
          {#each data.error?.details ?? [] as detail, index (index)}
            <p class="mt-1 text-xs text-muted-foreground">{detail}</p>
          {/each}
        {/if}
        <p class="mt-4 rounded-lg bg-surface-muted px-3 py-2 text-xs text-muted-foreground">
          Correct the file and restart. Enzyme will not overwrite invalid data.
        </p>
      </section>
    </main>
  {:else if !readOnly && hasBacklog && application?.backlog && project.github && workspace !== 'plan' && workspace !== 'execution'}
    {#key backlogSession}
      <BacklogWorkspace
        api={application.backlog}
        session={backlogSession}
        view={workspace}
        people={project.people ?? []}
        target={project.github.activeFixVersion}
        fixVersionFieldId={project.github.fixVersionFieldId}
        title={project.github.projectTitle ?? `Project #${project.github.projectNumber}`}
        invalidate={() => invalidateExecutionCache()}
      />
    {/key}
  {:else if !readOnly && workspace === 'execution' && application}
    <ExecutionWorkspace
      {project}
      {application}
      {today}
      cache={executionCache}
      cacheVersion={executionCacheVersion}
      onBoardChanged={() => invalidateBacklog()}
      onOpenGitHubSettings={() => (githubSettingsOpen = true)}
      onOpenReconcile={() => (githubReconcileOpen = true)}
      onJumpToPlanItem={jumpToPlanItem}
    />
  {:else}
    <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 xl:flex-row xl:overflow-hidden">
      <!-- Below xl the page scrolls, so panes keep their natural height; at xl
           the board owns the viewport and each column scrolls independently. -->
      <main class="flex min-w-0 shrink-0 flex-col gap-3 xl:min-h-0 xl:flex-1 xl:shrink xl:overflow-hidden">
        <!-- Board toolbar -->
        <div class="relative z-50 flex flex-wrap items-center gap-2">
          <div class="flex items-center gap-2 text-sm font-semibold tracking-tight">
            <ListTree class="size-4 text-muted-foreground" aria-hidden="true" />Plan
          </div>
          <Chip>{visible.length} visible</Chip>
          {#if hiddenCompletedCount > 0}<Chip>{hiddenCompletedCount} completed hidden</Chip>{/if}
          {#if schedule?.projectFinish}<Chip tone="success">Finish {schedule.projectFinish}</Chip>{/if}
          {#if errorCount}<Chip tone="danger">{errorCount} scheduling error(s)</Chip>{/if}

          <div class="ml-auto flex items-center gap-1.5">
            {#if labels.length}
              <label class="relative">
                <span class="sr-only">Filter by label</span>
                <Funnel
                  class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <select
                  class={cn(selectClass, 'h-8 min-w-32 py-1 pr-8 pl-8 text-xs')}
                  value={labelFilter ?? ''}
                  onchange={(event) => void setLabelFilter(event.currentTarget.value)}
                  aria-label="Filter by label"
                >
                  <option value="">All labels</option>
                  {#each labels as label (label)}
                    <option value={label}>{label}</option>
                  {/each}
                </select>
              </label>
            {/if}
            {#if people.length}
              <PersonFilter
                {people}
                selectedIds={personFilterIds}
                onChange={(ids: string[]) => void setPersonFilter(ids)}
              />
            {/if}
            {#if !readOnly}
              <SprintFilter
                {sprints}
                selectedId={selectedSprintId}
                status={sprintsStatus}
                error={sprintsError}
                onOpen={() => void loadSprints()}
                onChange={(id: number | undefined) => void setSprintFilter(id)}
              />
            {/if}
            <OutlineColumns
              columns={outlineColumns}
              onToggle={setOutlineColumnVisible}
              onMove={setOutlineColumnOrder}
            />
            {#if !readOnly && showJiraStatus && jiraLinkedItemIds.length}
              <Button
                size="sm"
                variant="ghost"
                onclick={() => void refreshJira(jiraLinkedItemIds)}
                disabled={jiraRefreshing}
              >
                <RefreshCw class={jiraRefreshing ? 'size-3.5 animate-spin' : 'size-3.5'} aria-hidden="true" />Refresh
                Jira
              </Button>
            {/if}
            {#if !readOnly && showGitHubStatus && githubLinkedItemIds.length}
              <Button
                size="sm"
                variant="ghost"
                onclick={() => void refreshGitHub(githubLinkedItemIds)}
                disabled={githubRefreshing}
              >
                <RefreshCw class={githubRefreshing ? 'size-3.5 animate-spin' : 'size-3.5'} aria-hidden="true" />Refresh
                GitHub
              </Button>
            {/if}
            {#if !readOnly && project.github}
              <Button size="sm" variant="ghost" onclick={() => (githubReconcileOpen = true)}>
                <GitCompareArrows class="size-3.5" aria-hidden="true" />Reconcile
              </Button>
            {/if}
            <div
              class="flex items-center gap-1 rounded-lg border border-border p-0.5"
              role="group"
              aria-label="Timeline zoom"
            >
              <Button
                size="sm"
                variant="ghost"
                aria-label="Zoom out timeline"
                onclick={() => zoomBy(-1)}
                disabled={zoom === GANTT_ZOOM_LEVELS[0]}
              >
                <ZoomOut class="size-3.5" aria-hidden="true" />
              </Button>
              <!-- Announced as the group's status so the level is never icon-only. -->
              <span class="min-w-14 text-center text-xs font-medium" aria-live="polite">{GANTT_ZOOMS[zoom].label}</span>
              <Button
                size="sm"
                variant="ghost"
                aria-label="Zoom in timeline"
                onclick={() => zoomBy(1)}
                disabled={zoom === GANTT_ZOOM_LEVELS.at(-1)}
              >
                <ZoomIn class="size-3.5" aria-hidden="true" />
              </Button>
            </div>
            <Button size="sm" onclick={() => (calendarOpen = true)}>
              <CalendarDays class="size-3.5" aria-hidden="true" />Calendar
            </Button>
            {#if !readOnly}
              <Button size="sm" onclick={() => openEditor('sibling')} disabled={!selectedId || inFlight}>
                <Plus class="size-3.5" aria-hidden="true" />Sibling
              </Button>
              <Button size="sm" onclick={() => openEditor('child')} disabled={!selectedId || inFlight}>
                <CornerDownRight class="size-3.5" aria-hidden="true" />Child
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label="Delete selected subtree"
                onclick={deleteSelected}
                disabled={!selectedId || inFlight}
              >
                <Trash2 class="size-3.5" aria-hidden="true" />
              </Button>
            {/if}
            <Button
              size="sm"
              variant="ghost"
              aria-label={detailsCollapsed ? 'Show details sidebar' : 'Hide details sidebar'}
              aria-expanded={!detailsCollapsed}
              aria-controls="details-sidebar"
              onclick={toggleDetails}
            >
              {#if detailsCollapsed}
                <PanelRight class="size-3.5" aria-hidden="true" />
              {:else}
                <PanelRightClose class="size-3.5" aria-hidden="true" />
              {/if}
            </Button>
          </div>
        </div>

        {#if selectedSprintId !== undefined}
          <UnlinkedJiraIssues
            sprintName={selectedSprint?.name ?? 'sprint'}
            issues={unlinkedSprintIssues}
            selectedTypes={unlinkedIssueTypes}
            loading={sprintIssuesStatus === 'loading'}
            error={sprintIssuesError}
            onChangeTypes={(types: JiraIssueTypeFilter[]) => (unlinkedIssueTypes = types)}
          />
        {/if}

        <div class="flex flex-wrap items-center gap-2">
          <label class="relative min-w-56 flex-1 sm:max-w-sm">
            <span class="sr-only">Search work items</span>
            <Search
              class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              bind:this={searchInput}
              class={cn(inputClass, 'h-8 py-1 pr-14 pl-8 text-xs')}
              type="search"
              value={searchQuery}
              placeholder="Search titles…  /"
              aria-label="Search work items"
              oninput={(event) => void setSearchQuery(event.currentTarget.value)}
            />
          </label>
          <label class="flex items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={includeCollapsedMatches}
              disabled={!searchQuery.trim()}
              onchange={(event) => {
                includeCollapsedMatches = event.currentTarget.checked;
                void reconcileFilteredSelection();
              }}
              class="size-3.5 accent-primary"
            />
            Include collapsed rows
          </label>
          <label class="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={hideCompleted}
              onchange={(event) => void setHideCompleted(event.currentTarget.checked)}
              class="size-3.5 accent-primary"
            />
            Hide completed
          </label>
          {#if searchQuery}
            <Button size="sm" variant="ghost" onclick={() => void clearSearch()}>Clear search</Button>
          {/if}
        </div>

        {#if !readOnly && searchQuery.trim()}
          <BulkLabelControls
            selectedCount={checkedMatchIds.size}
            matchCount={matchingIds.size}
            allSelected={allMatchesChecked}
            disabled={inFlight}
            onSelectAll={selectAllMatches}
            onApply={applyBulkLabels}
          />
        {/if}

        {#if visible.length && schedule}
          <!--
            One scroll container for both panes: rows cannot drift out of
            alignment because the outline and the chart scroll as one surface.
            The outline sticks to the left while the chart scrolls sideways.
          -->
          <section
            class={cn(panelClass, 'flex h-[65vh] shrink-0 overflow-auto xl:h-auto xl:min-h-0 xl:flex-1')}
            bind:this={boardElement}
            bind:clientWidth={boardWidth}
            bind:clientHeight={boardHeight}
          >
            <div class="sticky left-0 z-30 flex min-h-full shrink-0 self-start bg-surface">
              <div class="flex flex-col" style="width: {usedOutlineWidth}px">
                <WbsTree
                  rows={visible}
                  {schedule}
                  {selectedId}
                  expanded={displayExpanded}
                  {filtering}
                  matchingIds={readOnly ? new Set<string>() : matchingIds}
                  checkedIds={checkedMatchIds}
                  onCheck={toggleCheckedMatch}
                  {jiraByItemId}
                  {githubByItemId}
                  columns={outlineColumns}
                  columnWidths={outlineColumnWidths}
                  onResizeColumn={(id: OutlineColumnId, width: number) => resizeOutlineColumn(id, width)}
                  people={project.people ?? []}
                  rowHeight={ROW_HEIGHT}
                  onSelect={(id: string) => select(id, false)}
                  onToggle={(id: string) => {
                    if (!filtering) toggleExpanded(id);
                  }}
                  onKeydown={keydown}
                />
              </div>
              <PaneDivider
                value={outlineWidth}
                min={260}
                max={900}
                label="Resize the outline pane"
                onResize={resizeOutline}
              />
            </div>
            <GanttTimeline
              rows={visible}
              {project}
              {schedule}
              rowHeight={ROW_HEIGHT}
              {today}
              {zoom}
              {selectedId}
              availableWidth={Math.max(0, boardWidth - usedOutlineWidth - DIVIDER_WIDTH)}
              availableHeight={boardHeight}
              onSelect={select}
            />
          </section>
        {:else if hideCompleted && !filtering && project.items.length}
          <section class={cn(panelClass, 'flex flex-col items-center justify-center gap-3 px-6 py-16 text-center')}>
            <CircleCheck class="size-5 text-muted-foreground" aria-hidden="true" />
            <div>
              <h2 class="text-base font-semibold tracking-tight">All work items are completed</h2>
              <p class="mt-1 text-sm text-muted-foreground">
                Completed items are currently hidden from the outline and Gantt timeline.
              </p>
            </div>
            <Button size="sm" onclick={() => void setHideCompleted(false)}>Show completed items</Button>
          </section>
        {:else if filtering && project.items.length}
          <section class={cn(panelClass, 'flex flex-col items-center justify-center gap-2 px-6 py-16 text-center')}>
            <Search class="size-5 text-muted-foreground" aria-hidden="true" />
            <h2 class="text-base font-semibold tracking-tight">No matching work items</h2>
            <p class="text-sm text-muted-foreground">
              Try another title, label, include collapsed rows{hideCompleted ? ', or show completed items' : ''}.
            </p>
            {#if hideCompleted}
              <Button size="sm" variant="ghost" onclick={() => void setHideCompleted(false)}
                >Show completed items</Button
              >
            {/if}
          </section>
        {:else if readOnly}
          <section class={cn(panelClass, 'px-6 py-16 text-center')}>
            <h2 class="text-base font-semibold">This plan has no work items</h2>
          </section>
        {:else}
          <section class={cn(panelClass, 'flex flex-col items-center justify-center gap-3 px-6 py-16 text-center')}>
            <span class="flex size-11 items-center justify-center rounded-xl bg-primary-soft text-accent-foreground">
              <Sparkles class="size-5" aria-hidden="true" />
            </span>
            <div>
              <h2 class="text-base font-semibold tracking-tight">Start your work breakdown</h2>
              <p class="mt-1 text-sm text-muted-foreground">
                Create the first item, then press <span class="kbd">o</span> for siblings and
                <span class="kbd">O</span> for children.
              </p>
            </div>
            <Button variant="primary" onclick={() => openEditor('first', undefined)}>
              <Plus class="size-4" aria-hidden="true" />Create first item
            </Button>
          </section>
        {/if}

        <p class="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-muted-foreground">
          <span><span class="kbd">?</span> keyboard commands</span>
          <span><span class="kbd">p</span> project menu</span>
          {#if !readOnly}
            <span><span class="kbd">d</span> dependency</span>
            <span><span class="kbd">m</span> move</span>
            <span><span class="kbd">o</span> sibling</span>
            <span><span class="kbd">O</span> child</span>
            <span><span class="kbd">e</span> edit</span>
          {/if}
          <span><span class="kbd">j</span><span class="kbd">k</span> navigate</span>
          <span><span class="kbd">/</span> search</span>
          {#if !readOnly}<span><span class="kbd">Space</span> select match</span>{/if}
          <span><span class="kbd">+</span><span class="kbd">-</span> zoom</span>
          <span><span class="kbd">\</span> details</span>
          {#if !readOnly && data.ok}<span class="ml-auto font-mono">{data.path}</span>{/if}
        </p>
      </main>

      <aside
        id="details-sidebar"
        aria-label="Item details"
        hidden={detailsCollapsed}
        class="flex w-full shrink-0 flex-col gap-3 xl:min-h-0 xl:w-[23rem] xl:overflow-y-auto xl:pr-1"
      >
        {#if selected && selectedSchedule}
          {#key selected.item.id}
            <ItemPlanningPanel
              item={selected.item}
              number={selected.number}
              scheduled={selectedSchedule}
              {project}
              {dependencyCandidates}
              jiraOverlay={jiraByItemId[selected.item.id]}
              githubOverlay={githubByItemId[selected.item.id]}
              disabled={inFlight}
              {readOnly}
              onCommand={executeCommand}
              onSelectPredecessor={selectPredecessor}
              onRefreshJira={() => void refreshJira([selected.item.id])}
              onRefreshGitHub={() => void refreshGitHub([selected.item.id])}
              onCreateAndLinkGitHubIssue={createAndLinkGitHubIssue}
              onError={reportCommandError}
            />
          {/key}
        {/if}
        {#if schedule?.diagnostics.length}
          <ScheduleDiagnostics diagnostics={schedule.diagnostics} />
        {/if}
      </aside>
    </div>
  {/if}
</div>

{#if keyPrefix === 'project'}
  <WhichKeyMenu
    prefix="p"
    title="Project"
    commands={readOnly
      ? [
          { key: 'c', label: 'Calendar' },
          { key: '?', label: 'Keyboard help' }
        ]
      : [
          { key: 'n', label: 'New project' },
          { key: 'd', label: 'Duplicate current project' },
          { key: 'c', label: 'Calendar' },
          { key: 's', label: 'Select project' },
          { key: 'r', label: 'Reload project' },
          { key: '?', label: 'Keyboard help' }
        ]}
  />
{/if}

{#if projectCreator && (project || projectCreator === 'create')}
  <ProjectCreator
    mode={projectCreator}
    currentTitle={project?.title ?? ''}
    disabled={inFlight}
    onCreate={createProject}
    onCancel={() => {
      projectCreator = undefined;
      select(selectedId);
    }}
  />
{/if}

{#if dependencyPickerOpen && selected}
  <DependencyPicker
    targetTitle={selected.item.title}
    candidates={dependencyCandidates}
    disabled={inFlight}
    onAdd={addDependencyFromPicker}
    onClose={closeDependencyPicker}
  />
{/if}

{#if movePickerOpen && selected}
  <MovePicker
    targetTitle={selected.item.title}
    candidates={moveParentCandidates}
    disabled={inFlight}
    onMove={moveSelectedToParent}
    onClose={closeMovePicker}
  />
{/if}

{#if notesEditorOpen && selected}
  <NotesEditor
    targetTitle={selected.item.title}
    initialNotes={selected.item.notes ?? ''}
    disabled={inFlight}
    onSave={saveNotesFromEditor}
    onClose={closeNotesEditor}
  />
{/if}

{#if assigneePickerOpen && selected}
  <AssigneePicker
    targetTitle={selected.item.title}
    people={project?.people ?? []}
    initialAssigneeIds={selected.item.assigneeIds ?? []}
    disabled={inFlight}
    onSave={saveAssigneesFromPicker}
    onCreate={createPersonFromPicker}
    onClose={closeAssigneePicker}
  />
{/if}

{#if editor && project}
  {@const editedItem = editor.target ? findItem(project, editor.target) : undefined}
  <WorkItemEditor
    mode={editor.mode}
    parentTitle={editedItem?.title}
    initialTitle={editor.mode === 'edit' ? (editedItem?.title ?? '') : ''}
    initialDuration={editor.mode === 'edit' ? (editedItem?.durationDays.toString() ?? '') : ''}
    item={editor.mode === 'edit' ? editedItem : undefined}
    {project}
    {dependencyCandidates}
    disabled={inFlight}
    onSave={commitEditor}
    onCommand={executeEditorCommand}
    onError={reportCommandError}
    onCancel={cancelEditor}
  />
{/if}

{#if confirmDelete && project}
  {@const target = findItem(project, confirmDelete)}
  <DeleteSubtreeDialog
    title={target?.title ?? 'This item'}
    descendantCount={target ? descendantIds(target).size - 1 : 0}
    onConfirm={() => confirmDelete && doDelete(confirmDelete)}
    onCancel={() => {
      confirmDelete = undefined;
      select(selectedId);
    }}
  />
{/if}

{#if calendarOpen && project}
  <ProjectCalendar
    schedule={project.schedule}
    projectFinish={schedule?.projectFinish}
    disabled={inFlight}
    {readOnly}
    onSave={saveProjectSchedule}
    onClose={closeCalendar}
  />
{/if}

{#if githubSettingsOpen && project && application}
  <GitHubSettingsModal
    {project}
    {application}
    disabled={inFlight}
    onCommand={(command: WbsCommand) => execute(command, selectedId, false)}
    onClose={closeGitHubSettings}
  />
{/if}

{#if githubReconcileOpen && project && application}
  <GitHubReconcileModal
    {project}
    {numberedItems}
    {application}
    disabled={inFlight}
    onCommand={(command: WbsCommand, selection?: string) => execute(command, selection ?? selectedId, false)}
    onSelectItem={selectPredecessor}
    onGitHubMutated={() => {
      invalidateExecutionCache();
      invalidateBacklog();
    }}
    onClose={closeGitHubReconcile}
  />
{/if}

{#if help}
  <KeyboardHelpDialog
    {readOnly}
    onClose={() => {
      help = false;
      select(selectedId);
    }}
  />
{/if}
