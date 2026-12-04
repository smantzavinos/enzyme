# SEQ-4: Manage Execution Queue and Advance Work

- **Sequence ID:** `SEQ-4`
- **Supports Use Case:** [UC-4: Manage Execution Queue and Advance Work](../use_cases.md#uc-4-manage-execution-queue-and-advance-work)
- **Functional Requirements Covered:** `FR-4.1`, `FR-4.2`, `FR-4.3`, `FR-4.4`, `FR-4.5`, `FR-4.6`, `FR-4.7`
- **Actors / Participants:** Engineering Lead / Developer, Enzyme UI (Execution Workspace), Enzyme Server, Project Repository (`data/*.json`), GitHub API

## Preconditions & Trigger

- Active Enzyme project has GitHub Project (v2) scope configured (`UC-1`).
- Trigger: The user switches from the **Plan** workspace to the **Execution** workspace to review ready/up-next work, approve designs, assign owners, or advance items through workflow stages.

## Workflow Sequence

```mermaid
sequenceDiagram
    actor User as Engineering Lead / Developer
    participant UI as Enzyme UI (Execution)
    participant Server as Enzyme Server
    participant Repo as Project Repository
    participant GH as GitHub API

    User->>UI: Switch workspace: Plan -> Execution
    UI->>Server: GET /api/github/execution?project=<file>
    Server->>Repo: Load validated project (WBS links, deadlines, people, schedule)
    Server->>GH: Query Project (v2) schema (ordered Status options)<br/>and all in-scope items (Fix Version match) with assignees & PR summaries
    GH-->>Server: Ordered Status options + in-scope GitHub items
    Server->>Server: Join GitHub items with linked WBS metadata<br/>and derive active native Enzyme tasks (percentComplete < 100 &<br/>(percentComplete > 0 or scheduledStart <= today))
    Server-->>UI: Execution snapshot (stages, GitHub items, active native tasks)
    UI-->>User: Render stage-grouped Execution view + local filter bar

    opt Toggle native Enzyme tasks or apply local filters
        User->>UI: Toggle "Include active native tasks" / filter by person, stage, or search
        UI-->>User: Re-project view locally (native tasks shown in separate non-GitHub section)
    end

    alt Mutate GitHub issue workflow stage (e.g. Needs Design -> Ready -> Up Next)
        User->>UI: Change item Status to target stage
        UI-->>User: Show in-flight indicator (no fake optimistic success)
        UI->>Server: POST /api/github/items/status (projectItemId, statusOptionId)
        Server->>GH: Mutate Project (v2) single-select Status field
        alt GitHub accepts mutation
            GH-->>Server: Updated Project (v2) item & new timestamp
            Server-->>UI: 200 OK (authoritative item state, reset dwell clock)
            UI-->>User: Move item to target stage group
        else GitHub rejects mutation (auth / rate limit / conflict)
            GH-->>Server: Error
            Server-->>UI: Error response with actionable reason
            UI-->>User: Keep previous authoritative stage & show error banner
        end
    else Mutate GitHub issue assignees
        User->>UI: Add or remove assignee(s) from mapped roster / collaborators
        UI-->>User: Show in-flight indicator
        UI->>Server: POST /api/github/items/assignees (issueRef, assigneeHandles)
        Server->>GH: Update issue assignees
        alt GitHub accepts mutation
            GH-->>Server: Updated assignees list
            Server-->>UI: 200 OK (authoritative assignees)
            UI-->>User: Render updated assignees on item
        else GitHub rejects mutation
            GH-->>Server: Error
            Server-->>UI: Error response
            UI-->>User: Restore previous authoritative assignees & show error
        end
    end
```

## Traceability Notes

- **Workspace cohesion (`FR-4.1`, `FR-4.2`, `FR-4.6`):** Shares the active project without page reload, orders stages dynamically from GitHub Projects (v2), enriches linked issues with WBS context/deadline warnings, and keeps filters browser-local.
- **Native tasks without forced stages (`FR-4.5`):** Unlinked active Enzyme tasks (`percentComplete < 100` and either `percentComplete > 0` or `scheduledStart <= today`) are optionally displayed in their own dedicated section.
- **Server-mediated, non-optimistic GitHub writes (`FR-4.3`, `FR-4.4`, `FR-4.7`):** Stage transitions (including design approval) and assignee edits go through the Enzyme server and update the UI only after GitHub confirms the write.
