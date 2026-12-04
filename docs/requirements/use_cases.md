# Enzyme GitHub Planning & Execution Requirements

This document defines the product objectives (**Use Cases**), links each objective to its interactive user workflow (**Sequence Diagrams**), and specifies the **Functional Requirements** required to evolve Enzyme into a two-workspace (**Plan** and **Execution**) local planning and delivery tool integrated with GitHub Issues, Pull Requests, and GitHub Projects (v2).

## Scope & Architectural Boundaries

### In Scope

- **Host application:** Enzyme (single-project scope per active view).
- **Two workspaces:**
  - **Plan Workspace:** WBS hierarchy, forward scheduling, deadlines, GitHub issue linking/creation, and GitHub release-scope reconciliation.
  - **Execution Workspace:** Stage-based execution queue (backed by GitHub Projects v2 custom fields), multi-repo PR delivery visibility, stage dwell times, optional active native Enzyme tasks, and per-person workload + org-wide activity feeds.
- **GitHub mutations:** Server-mediated updates to GitHub Projects (v2) `Status` and `Fix Version` fields, GitHub issue assignees, adding issues to a Project (v2), and creating new tracking issues from WBS items.
- **Feature-to-GitHub mapping:** One Enzyme WBS item may reference one or more GitHub issues (primary case: one tracking issue in a top-level repository with linked PRs across container repositories).
- **Definition of Done:** Design approval is tracked via GitHub Project (v2) workflow stages; code completion is represented by linked PRs merging (with verification tests included in PRs).

### Explicitly Out of Scope (Deferred)

- **Cross-project team views:** Execution operates within the currently selected Enzyme project (the roster model stays clean to allow cross-project expansion later).
- **Improvement workspace:** Systemic post-incident / guardrail tracking is deferred to a follow-up effort.
- **Separate post-merge "Verified" gate:** Nightly E2E runs are not tracked as a separate completion gate beyond merged PRs.
- **PR review/merge mutations:** Approving, commenting on, or merging PRs happens in GitHub via deep links; Enzyme provides read-only PR inspection.
- **Dedicated agent GitHub identities:** Agents currently act under human GitHub accounts; the roster and activity model remain handle-based so dedicated bot/agent accounts can be mapped later without redesign.

### Alignment with Enzyme Invariants

- **Server-authoritative persistence:** All changes to `data/*.json` execute through validated `WbsCommand` / project-configuration operations with `expectedRevision` conflict checks.
- **Server-side credentials only:** GitHub tokens live strictly in server environment configuration (e.g., `.env.local`) and never enter project JSON, client bundles, or read-only HTML exports.
- **Read-through external state:** GitHub issue statuses, PRs, dwell times, and activity events are fetched on demand through the Enzyme server and remain transient in memory; only stable identifiers and project-level bindings are persisted in `data/*.json`.
- **No optimistic durable writes:** Neither local WBS mutations nor GitHub mutations are faked optimistically; the UI reflects authoritative server responses.

## Traceability Matrix

| Use Case                                                                 | Workspace       | Objective                                                                           | Workflow Sequence                                         | Functional Requirements |
| :----------------------------------------------------------------------- | :-------------- | :---------------------------------------------------------------------------------- | :-------------------------------------------------------- | :---------------------- |
| [UC-1](#uc-1-configure-github-project-scope-and-team-mapping)            | Plan / Settings | Bind project to GitHub Project (v2), release scope, and team handles                | [SEQ-1](sequences/seq-1-configure-github-scope.md)        | `FR-1.1` – `FR-1.5`     |
| [UC-2](#uc-2-link-wbs-items-to-github-issues-and-view-multi-repo-rollup) | Plan            | Link/create GitHub tracking issues on WBS items and inspect linked PRs              | [SEQ-2](sequences/seq-2-link-and-create-github-issues.md) | `FR-2.1` – `FR-2.6`     |
| [UC-3](#uc-3-reconcile-plan-scope-against-github-release)                | Plan            | Detect unscheduled, drifted, and unclassified GitHub issues and reconcile           | [SEQ-3](sequences/seq-3-reconcile-plan-scope.md)          | `FR-3.1` – `FR-3.5`     |
| [UC-4](#uc-4-manage-execution-queue-and-advance-work)                    | Execution       | View stage-grouped work (+ optional active native tasks) and mutate stage/assignees | [SEQ-4](sequences/seq-4-manage-execution-queue.md)        | `FR-4.1` – `FR-4.7`     |
| [UC-5](#uc-5-monitor-multi-repo-feature-delivery-and-stage-dwell-times)  | Execution       | Track stage dwell times, stalled work, and cross-repo PR progress per feature       | [SEQ-5](sequences/seq-5-monitor-delivery-and-dwell.md)    | `FR-5.1` – `FR-5.5`     |
| [UC-6](#uc-6-view-per-person-workload-review-load-and-activity-feed)     | Execution       | Inspect per-person WIP, review queue, and org-wide activity over a time range       | [SEQ-6](sequences/seq-6-person-workload-and-activity.md)  | `FR-6.1` – `FR-6.5`     |

---

## UC-1: Configure GitHub Project Scope and Team Mapping

- **Workspace:** Plan / Project Settings
- **Actors:** Project Lead / Planner
- **Objective:** Connect an Enzyme project to its GitHub organization, GitHub Project (v2), `Status` and `Fix Version` custom fields, default tracking repository, and Person-to-GitHub handle mappings so all planning reconciliation, execution tracking, and activity feeds operate against a single authoritative GitHub configuration.
- **Workflow:** [SEQ-1: Configure GitHub Project Scope and Team Mapping](sequences/seq-1-configure-github-scope.md)

### Functional Requirements

- **FR-1.1 (Server-side GitHub authentication):** Enzyme shall read GitHub API credentials strictly from server environment configuration (supporting `.env.local` and shell variables). Credentials shall never be written to `data/*.json`, returned to the browser, or embedded in read-only HTML exports. When credentials are absent, Enzyme shall remain fully usable for local planning and clearly report that GitHub features are unconfigured.
- **FR-1.2 (Persisted project GitHub binding):** Enzyme shall persist an optional GitHub integration configuration per project via server-authoritative commands, including:
  - GitHub organization login (`org`)
  - GitHub Project (v2) identifier (project number and/or node ID)
  - Default tracking repository (`owner/repo`) used for issue creation and optional unadded-issue discovery
  - `Fix Version` custom field identifier and the active release `Fix Version` value for this project
  - Optional lightweight `Status` option role mapping (identifying which dynamically discovered Project v2 `Status` options represent _Active/WIP_ and _Done_, with sensible defaults when unconfigured)
  - Default stage dwell-time warning threshold (e.g., in hours or days) with optional per-stage overrides
- **FR-1.3 (Dynamic Project v2 schema discovery):** Given a configured GitHub organization and Project (v2), the Enzyme server shall query GitHub to discover available Project (v2) fields and options—specifically the built-in `Status` field options (in their GitHub-defined order) and `Fix Version` field options/type—so workflow stage names are never hardcoded in Enzyme.
- **FR-1.4 (Person-to-GitHub handle mapping):** Enzyme shall allow each person in a project's `people` roster to store an optional normalized GitHub username (`githubHandle`), validated against GitHub username syntax and unique within the project. The roster representation shall remain cleanly decoupled from GitHub-specific identity assumptions so future bot/agent accounts or shared rosters can be mapped without schema redesign.
- **FR-1.5 (Validation and revision safety):** All updates to project GitHub configuration and person handle mappings shall be runtime-validated on the server and require `expectedRevision`, rejecting stale writes with HTTP `409`. Projects with no GitHub configuration shall continue to validate and operate identically to standalone Enzyme projects.

---

## UC-2: Link WBS Items to GitHub Issues and View Multi-Repo Rollup

- **Workspace:** Plan
- **Actors:** Project Lead / Planner
- **Objective:** Associate WBS items with one or more GitHub tracking issues—or create a new GitHub tracking issue directly from a WBS item—and inspect live issue status and linked multi-repo PR progress directly within the Plan workspace.
- **Workflow:** [SEQ-2: Link and Create GitHub Issues from the Plan](sequences/seq-2-link-and-create-github-issues.md)

### Functional Requirements

- **FR-2.1 (One-to-many GitHub issue references):** Enzyme shall allow any WBS item to persist zero, one, or multiple normalized GitHub issue references (`owner/repo#number`) via server-authoritative WBS commands. Inputs shall accept either shorthand (`owner/repo#123`, or `#123` resolved against the project's default tracking repository) or full GitHub issue URLs, and shall reject duplicate references on the same WBS item.
- **FR-2.2 (Create and link GitHub tracking issue):** From any WBS item in the Plan workspace, Enzyme shall allow the user to create a new GitHub issue in the configured default tracking repository (or another repository in the configured org) pre-populated from the WBS item's title/notes. On creation, the Enzyme server shall:
  1. Create the issue in GitHub,
  2. Add the issue to the configured GitHub Project (v2),
  3. Set the Project item's `Fix Version` to the project's active release value (and optionally set initial `Status` and mapped assignees), and
  4. Persist the new issue reference onto the WBS item through an `expectedRevision`-checked WBS mutation, returning both the updated authoritative project and live GitHub overlay.
- **FR-2.3 (Non-blocking read-through refresh):** Loading a project (`GET /api/project`) shall never block on or initiate GitHub network requests. Live GitHub issue and PR overlays shall be fetched through a dedicated server read-through endpoint triggered explicitly or when opening GitHub-backed views, kept strictly in transient browser memory, and excluded from `data/*.json` and read-only HTML exports (which retain only persisted issue references).
- **FR-2.4 (Inline Plan workspace rollup):** When the optional GitHub outline column is enabled (and in the selected item's details sidebar), Enzyme shall display live state for each linked GitHub issue: reference key, title, current GitHub Project (v2) `Status`, assignees, `Fix Version`, and a concise linked-PR rollup (e.g., merged vs. total linked PRs across container repositories).
- **FR-2.5 (Multi-repo PR inspection in Plan):** From the selected WBS item's details sidebar, Enzyme shall allow expanding each linked GitHub issue to inspect its linked pull requests across container repositories—showing repository, PR number/title, state (draft/open/merged/closed), CI check summary, review state, and a direct link to GitHub.
- **FR-2.6 (Partial-failure resilience):** If one or more linked GitHub issues fail to resolve (e.g., deleted, missing permissions, or transient API error), the refresh endpoint shall return successful overlays for all other items alongside per-reference error details rather than failing the entire project refresh.

---

## UC-3: Reconcile Plan Scope Against GitHub Release

- **Workspace:** Plan
- **Actors:** Project Lead / Planner
- **Objective:** Guarantee completeness between the Enzyme WBS plan and GitHub by reconciling all linked WBS items against the project's configured GitHub Project (v2) `Fix Version` scope—exposing unscheduled work, scope drift, and unclassified issues—and allowing the user to resolve discrepancies directly from Enzyme.
- **Workflow:** [SEQ-3: Reconcile Plan Scope Against GitHub Release](sequences/seq-3-reconcile-plan-scope.md)

### Functional Requirements

- **FR-3.1 (Release scope and unclassified query):** On demand, the Enzyme server shall query the configured GitHub Project (v2) to retrieve:
  1. All items whose `Fix Version` field matches the project's active release `Fix Version`,
  2. All items in the Project (v2) whose `Fix Version` field is empty/unset, and
  3. Open issues in the project's configured default tracking repository that are not yet added to the GitHub Project (v2).
- **FR-3.2 (Deterministic reconciliation buckets):** Enzyme shall compare the queried GitHub set against all GitHub issue references persisted in the active WBS project and present four clear buckets with item counts:
  - **Tracked & In-Scope:** Linked to at least one WBS item and matching the project's active `Fix Version`.
  - **Unscheduled (In-Scope, Unlinked):** Matching the project's active `Fix Version` in GitHub but not linked to any WBS item.
  - **Scope Drift (Linked, Out-of-Scope):** Linked to a WBS item, but currently assigned a different `Fix Version`, empty `Fix Version`, or missing from the configured GitHub Project (v2).
  - **Unclassified Queue:** Items in the GitHub Project (v2) with no `Fix Version`, plus open issues in the default tracking repository not yet added to the Project (v2).
- **FR-3.3 (Plan-side reconciliation actions):** For any **Unscheduled** issue, Enzyme shall allow the user to either:
  - Link the issue to an existing WBS item via a searchable destination picker, or
  - Create a new WBS item under a chosen parent (or project root) with the GitHub issue reference attached atomically.
- **FR-3.4 (GitHub-side reconciliation mutations):** For items in the **Unclassified Queue** or **Scope Drift** buckets, Enzyme shall allow the user to mutate GitHub directly via the Enzyme server:
  - Set or change the item's `Fix Version` field in GitHub Project (v2) (adding the issue to the Project first if it came from the default tracking repository), or
  - Unlink a drifted issue from its WBS item in Enzyme when the work has intentionally moved out of the release.
- **FR-3.5 (Authoritative re-bucketing):** Following any WBS or GitHub reconciliation action, Enzyme shall update the displayed reconciliation state from the authoritative server response so resolved items immediately move to their new bucket and counts stay accurate.

---

## UC-4: Manage Execution Queue and Advance Work

- **Workspace:** Execution
- **Actors:** Engineering Lead, Developer
- **Objective:** Provide a dedicated Execution workspace for the active project where the team views all in-scope GitHub work grouped by Project (v2) workflow stage (including design approval, Ready, Up Next, In Progress, In Review, Done), optionally includes active native Enzyme tasks, authorizes work to start, assigns owners, and advances stages directly.
- **Workflow:** [SEQ-4: Manage Execution Queue and Advance Work](sequences/seq-4-manage-execution-queue.md)

### Functional Requirements

- **FR-4.1 (Plan and Execution workspace navigation):** Enzyme shall provide top-level navigation to switch between the **Plan** workspace and the **Execution** workspace for the currently selected project while preserving the active project selection and local view preferences.
- **FR-4.2 (Dynamic stage-grouped execution view):** The Execution workspace shall display all in-scope GitHub Project (v2) items (matching the project's active `Fix Version`) grouped by the Project's dynamically discovered `Status` options in GitHub's configured order. For each item, Enzyme shall show issue reference, title, assignees, current stage dwell time, linked-PR summary, and—when linked to the WBS—its WBS number/parent group and any missed-deadline warning.
- **FR-4.3 (Mutate GitHub workflow stage):** Enzyme shall allow the user to transition any displayed GitHub issue to another valid GitHub Project (v2) `Status` option (e.g., approving design, promoting Ready → Up Next, moving to In Progress or Done). The Enzyme server shall execute the Project (v2) field mutation against GitHub and return the authoritative updated item state.
- **FR-4.4 (Mutate GitHub issue assignees):** Enzyme shall allow adding or removing assignees on a GitHub issue directly from the Execution workspace, offering mapped project roster members (and showing any external GitHub assignees already present) and persisting the assignee update to GitHub through the Enzyme server.
- **FR-4.5 (Optional active native Enzyme tasks):** Enzyme shall provide a user toggle in the Execution workspace to optionally include **active native Enzyme tasks**—defined as unlinked (no GitHub issue reference) leaf WBS items where `percentComplete < 100` AND (`percentComplete > 0` OR derived `scheduledStart <= today`). Native tasks shall not be forced into GitHub software workflow stages; instead they shall appear in a clearly labeled native-tasks section showing WBS number, title, assignees, percent complete, scheduled dates/deadline warning, and a quick jump to the item in the Plan workspace.
- **FR-4.6 (Transient execution filtering):** Enzyme shall allow filtering the Execution workspace locally by person, workflow stage, text search, WBS parent group/label, and link status (linked to WBS vs. unscheduled) without mutating persisted project or GitHub state.
- **FR-4.7 (Authoritative mutation feedback):** All GitHub mutations triggered from the Execution workspace shall show in-flight state, never fake success optimistically, surface clear error diagnostics when GitHub rejects a write (e.g., missing token scope, permission error, rate limit), and retain the last authoritative state on failure.

---

## UC-5: Monitor Multi-Repo Feature Delivery and Stage Dwell Times

- **Workspace:** Execution
- **Actors:** Engineering Lead, Developer
- **Objective:** Surface how long each item has been sitting in its current workflow stage, highlight stalled items (such as work waiting on design approval or PR review), and give an immediate multi-repo breakdown of every pull request contributing to a feature.
- **Workflow:** [SEQ-5: Monitor Multi-Repo Delivery and Stage Dwell Times](sequences/seq-5-monitor-delivery-and-dwell.md)

### Functional Requirements

- **FR-5.1 (Stage dwell time derivation):** For each in-scope GitHub issue, the Enzyme server shall derive current stage dwell time from the timestamp of the most recent GitHub issue timeline `ProjectV2ItemStatusChangedEvent` matching the configured Project (v2). When no status-change event exists, Enzyme shall fall back to `AddedToProjectV2Event` or item creation timestamp and explicitly indicate that the dwell time is approximate/fallback-derived.
- **FR-5.2 (Stalled-work highlighting and sorting):** Enzyme shall compare each non-`Done` item's current stage dwell time against the project's configured threshold (using per-stage overrides when configured, otherwise the project default), visually flag items exceeding the threshold, and allow sorting or filtering the Execution workspace by dwell time descending.
- **FR-5.3 (Stage transition history):** When a user inspects an item in the Execution workspace, Enzyme shall display its available stage transition history from GitHub timeline events (previous stages, transition timestamps, and time spent per stage) so bottlenecks between stages are visible.
- **FR-5.4 (Cross-repo PR discovery and detail):** For every tracking issue (and aggregated across all issues linked to a multi-issue WBS item), the Enzyme server shall discover linked/closing/cross-referenced pull requests across repositories in the configured GitHub organization and expose per-PR metadata: repository name, PR number and title, author, draft/open/merged/closed state, combined CI/check status, requested reviewers and review decisions, and GitHub URL.
- **FR-5.5 (Feature delivery rollup cue):** Enzyme shall present a compact delivery rollup on each feature/issue card (e.g., `4/5 PRs merged · 1 awaiting review · checks failing`) so the user can tell at a glance which repository PR is holding up completion, with direct links to open each PR in GitHub for review or merge.

---

## UC-6: View Per-Person Workload, Review Load, and Activity Feed

- **Workspace:** Execution
- **Actors:** Engineering Lead, Team Member
- **Objective:** Provide a people-focused view within the active project that answers who is working on what, who has open PRs awaiting their review, who owns stalled items, and what concrete activity each person has produced across the GitHub organization over a configurable time window.
- **Workflow:** [SEQ-6: Inspect Per-Person Workload and Activity Feed](sequences/seq-6-person-workload-and-activity.md)

### Functional Requirements

- **FR-6.1 (Per-person workload and review load summary):** Within the Execution workspace, Enzyme shall provide a People view listing every person in the project roster mapped to a GitHub handle (plus unmapped roster members for native tasks and an "Unassigned" bucket for unowned work). For each person, Enzyme shall display:
  - **Active WIP:** count and list of assigned in-scope GitHub issues currently in an _Active/WIP_ stage,
  - **Active native Enzyme tasks (optional):** when the native-tasks toggle (`FR-4.5`) is enabled, count and list of assigned active native Enzyme leaf tasks (`percentComplete < 100` and either `percentComplete > 0` or `scheduledStart <= today`),
  - **Review queue:** count and list of open pull requests across the configured GitHub organization where the person is currently a requested reviewer, and
  - **Stalled items:** count of assigned non-`Done` items currently exceeding the stage dwell-time threshold (`FR-5.2`).
- **FR-6.2 (Configurable time-range activity feed):** Enzyme shall display a chronological activity feed per person (and an optional combined team feed) scoped to the configured GitHub organization and filtered to the project's mapped people. The time window shall default to the **past 24 hours** and support selectable presets (e.g., `24h`, `3d`, `7d`, `14d`) as well as a custom start/end range.
- **FR-6.3 (Observable activity event types):** The activity feed shall surface concrete engineering progress events across all repositories in the configured GitHub organization:
  - **Commits pushed** authored by the person (grouped cleanly by repository and branch/PR with commit count, latest message, timestamp, and GitHub link),
  - **Pull request activity** (PRs opened, merged, closed, or reviewed by the person, with repo, title, status, and timestamp), and
  - **Issue stage transitions** (Project v2 `Status` changes on project issues authored by or assigned to the person, showing `old stage → new stage` and timestamp).
- **FR-6.4 (Cross-navigation and deep links):** Selecting any GitHub issue or native Enzyme task from a person's workload or activity entry shall allow inspecting its PR/stage details inline or jumping directly to its WBS row in the Plan workspace. Selecting any commit or PR shall open the exact GitHub URL in a new tab.
- **FR-6.5 (Future agent-account extensibility):** Person workload and activity aggregation shall key purely on mapped GitHub handles in the project roster without assuming a fixed set of human-only accounts, allowing dedicated agent GitHub identities to be added to the roster later and automatically separated from human workload/activity.
