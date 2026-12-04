# SEQ-2: Link and Create GitHub Issues from the Plan

- **Sequence ID:** `SEQ-2`
- **Supports Use Case:** [UC-2: Link WBS Items to GitHub Issues and View Multi-Repo Rollup](../use_cases.md#uc-2-link-wbs-items-to-github-issues-and-view-multi-repo-rollup)
- **Functional Requirements Covered:** `FR-2.1`, `FR-2.2`, `FR-2.3`, `FR-2.4`, `FR-2.5`, `FR-2.6`
- **Actors / Participants:** Project Lead, Enzyme UI (Plan Workspace), Enzyme Server, Project Repository (`data/*.json`), GitHub API

## Preconditions & Trigger

- Project has GitHub configuration saved (`UC-1`).
- Project loads locally via `GET /api/project` without waiting for GitHub (`FR-2.3`).
- Trigger: The Project Lead selects a WBS item in the Plan workspace and either links existing GitHub issue(s), creates a new tracking issue from the item, or refreshes live GitHub overlays.

## Workflow Sequence

```mermaid
sequenceDiagram
    actor Lead as Project Lead
    participant UI as Enzyme UI (Plan)
    participant Server as Enzyme Server
    participant Repo as Project Repository
    participant GH as GitHub API

    Note over UI,Repo: Project renders locally first (GET /api/project never calls GitHub)

    alt Path A: Link existing GitHub issue(s) to WBS item
        Lead->>UI: Select WBS item & enter issue URL or owner/repo#num
        UI->>Server: POST /api/project (expectedRevision + add-github-issue-link)
        Server->>Repo: Verify revision, normalize & check non-duplicate ref, save JSON
        Repo-->>Server: Updated project + new revision
        Server-->>UI: 200 OK (authoritative project + new revision)
        UI-->>Lead: Render persisted issue reference on WBS item
    else Path B: Create new GitHub tracking issue from WBS item
        Lead->>UI: Click "Create GitHub Issue" on WBS item (pre-filled title/notes/repo)
        UI->>Server: POST /api/github/issues/create-and-link (expectedRevision, itemId, fields)
        Server->>Repo: Verify expectedRevision & item existence before GitHub write
        Server->>GH: Create issue in tracking repo
        GH-->>Server: Created issue (owner/repo#num, nodeId)
        Server->>GH: Add issue to configured Project (v2) & set active Fix Version (+ optional Status/assignees)
        GH-->>Server: Project (v2) item created & updated
        Server->>Repo: Persist normalized issue ref on WBS item & save JSON
        Repo-->>Server: Updated project + new revision
        Server-->>UI: 200 OK (authoritative project + new revision + initial overlay)
        UI-->>Lead: Show newly linked issue & live status on WBS item
    end

    Lead->>UI: Refresh GitHub overlays (or auto-fetch on GitHub column open)
    UI->>Server: POST /api/github/refresh?project=<file>
    Server->>Repo: Read persisted GitHub issue refs from validated project
    Server->>GH: Batch-fetch issue details, Project (v2) Status/Fix Version & linked cross-repo PRs
    GH-->>Server: Per-issue data (plus any per-issue permission/not-found errors)
    Server-->>UI: Transient overlays map (partial results preserved on individual errors)
    UI-->>Lead: Render inline Status & PR rollup (e.g. 3/5 PRs merged) in outline & details sidebar

    opt Inspect multi-repo PRs for a linked issue
        Lead->>UI: Expand linked issue in Details Sidebar
        UI-->>Lead: Display linked PRs across container repos (repo, CI checks, review state, GitHub link)
    end
```

## Traceability Notes

- **One-to-many linking (`FR-2.1`):** Path A can be repeated to attach multiple GitHub tracking issues to a single WBS item without duplicates.
- **Create-and-link safety (`FR-2.2`):** The server verifies `expectedRevision` and item validity before creating the issue in GitHub, then sets Project (v2) `Fix Version` and persists the reference atomically.
- **Non-blocking & partial-failure resilience (`FR-2.3`, `FR-2.4`, `FR-2.5`, `FR-2.6`):** Overlays stay transient in memory and individual fetch failures degrade gracefully per issue reference.
