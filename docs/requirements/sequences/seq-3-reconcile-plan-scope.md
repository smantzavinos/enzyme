# SEQ-3: Reconcile Plan Scope Against GitHub Release

- **Sequence ID:** `SEQ-3`
- **Supports Use Case:** [UC-3: Reconcile Plan Scope Against GitHub Release](../use_cases.md#uc-3-reconcile-plan-scope-against-github-release)
- **Functional Requirements Covered:** `FR-3.1`, `FR-3.2`, `FR-3.3`, `FR-3.4`, `FR-3.5`
- **Actors / Participants:** Project Lead, Enzyme UI (Plan Reconciliation View), Enzyme Server, Project Repository (`data/*.json`), GitHub API

## Preconditions & Trigger

- Project has a configured GitHub Project (v2), `Fix Version` field, active release value, and default tracking repository (`UC-1`).
- Trigger: The Project Lead opens the **Reconcile with GitHub** view in the Plan workspace to verify that the WBS plan accounts for all release work.

## Workflow Sequence

```mermaid
sequenceDiagram
    actor Lead as Project Lead
    participant UI as Enzyme UI (Reconciliation)
    participant Server as Enzyme Server
    participant Repo as Project Repository
    participant GH as GitHub API

    Lead->>UI: Open GitHub Scope Reconciliation
    UI->>Server: GET /api/github/reconcile?project=<file>
    Server->>Repo: Load validated project & all persisted WBS GitHub issue refs
    Server->>GH: Query Project (v2) items (active Fix Version + empty Fix Version)<br/>and open tracking-repo issues not in Project (v2)
    GH-->>Server: In-scope items, unclassified items, and linked-item current Fix Versions
    Server->>Server: Compute 4 deterministic buckets:<br/>Tracked & In-Scope, Unscheduled, Scope Drift, Unclassified
    Server-->>UI: Reconciliation report (buckets + counts + project revision)
    UI-->>Lead: Display bucket tabs and discrepancy counts

    alt Action A: Schedule an Unscheduled in-scope issue into the WBS
        Lead->>UI: Select Unscheduled issue -> "Link to existing item" or "Create WBS item"
        UI->>Server: POST /api/project (expectedRevision + link or create-child-with-link command)
        Server->>Repo: Validate revision & persist updated WBS
        Repo-->>Server: Updated project + new revision
        Server-->>UI: 200 OK (authoritative project + updated bucket assignment)
        UI-->>Lead: Move issue from Unscheduled -> Tracked & In-Scope
    else Action B: Classify an Unclassified issue in GitHub
        Lead->>UI: Select Unclassified issue -> Assign Fix Version (active or other release)
        UI->>Server: POST /api/github/items/fix-version (issueRef, fixVersion)
        opt Issue not yet in GitHub Project (v2)
            Server->>GH: Add issue to configured Project (v2)
            GH-->>Server: Project item ID
        end
        Server->>GH: Update Project (v2) Fix Version field
        GH-->>Server: Updated Project item
        Server-->>UI: 200 OK (authoritative updated GitHub item)
        UI-->>Lead: Re-bucket issue (e.g. Unclassified -> Unscheduled or dismissed out-of-release)
    else Action C: Resolve Scope Drift on a linked WBS item
        Lead->>UI: Choose "Update GitHub Fix Version to active release" OR "Unlink from WBS item"
        alt Fix GitHub Fix Version
            UI->>Server: POST /api/github/items/fix-version (issueRef, activeFixVersion)
            Server->>GH: Update Project (v2) Fix Version field
            GH-->>Server: Updated item
            Server-->>UI: 200 OK
            UI-->>Lead: Move issue from Scope Drift -> Tracked & In-Scope
        else Unlink from WBS
            UI->>Server: POST /api/project (expectedRevision + remove-github-issue-link)
            Server->>Repo: Validate revision & remove issue link
            Repo-->>Server: Updated project + new revision
            Server-->>UI: 200 OK
            UI-->>Lead: Remove issue from Scope Drift bucket
        end
    end
```

## Traceability Notes

- **Completeness guarantee (`FR-3.1`, `FR-3.2`):** Combines Project (v2) `Fix Version` queries with default-repo unadded-issue discovery so newly filed or untagged issues cannot silently fall through the cracks.
- **Bi-directional reconciliation (`FR-3.3`, `FR-3.4`):** Supports fixing discrepancies on either side—adding missing items to the WBS plan or correcting `Fix Version` / Project membership in GitHub.
- **Authoritative updates (`FR-3.5`):** Every bucket transition reflects the server's confirmed write response.
