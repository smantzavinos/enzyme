# SEQ-6: Inspect Per-Person Workload and Activity Feed

- **Sequence ID:** `SEQ-6`
- **Supports Use Case:** [UC-6: View Per-Person Workload, Review Load, and Activity Feed](../use_cases.md#uc-6-view-per-person-workload-review-load-and-activity-feed)
- **Functional Requirements Covered:** `FR-6.1`, `FR-6.2`, `FR-6.3`, `FR-6.4`, `FR-6.5`
- **Actors / Participants:** Engineering Lead / Team Member, Enzyme UI (Execution — People View), Enzyme Server, Project Repository (`data/*.json`), GitHub API

## Preconditions & Trigger

- Active Enzyme project has GitHub organization/Project (v2) configured and project roster people mapped to GitHub handles (`UC-1`).
- Trigger: The user opens the **People** tab/panel inside the **Execution** workspace to see who is working on what, who has PRs waiting for review, and recent activity across the org (defaulting to the past 24 hours).

## Workflow Sequence

```mermaid
sequenceDiagram
    actor User as Engineering Lead / Team Member
    participant UI as Enzyme UI (Execution — People)
    participant Server as Enzyme Server
    participant Repo as Project Repository
    participant GH as GitHub API

    User->>UI: Open Execution -> People view (default range: past 24h)
    UI->>Server: GET /api/github/people-summary?project=<file>&since=<now-24h>&until=<now>
    Server->>Repo: Load validated project (roster + githubHandles, WBS items, schedule)
    Server->>GH: Query org-wide open PRs awaiting review by mapped handles,<br/>in-scope assigned Project (v2) issues + dwell states,<br/>and per-handle org activity in [since, until] (commits, PR actions, issue stage changes)
    GH-->>Server: Assigned WIP, review requests, and org-wide activity events
    Server->>Server: Group by mapped roster person (+ Unassigned bucket),<br/>compute active WIP / review-queue / stalled counts,<br/>attach active native Enzyme tasks per person,<br/>and group commits sensibly by repo/branch
    Server-->>UI: Per-person workload cards + chronological activity feeds
    UI-->>User: Render People summary (Active WIP, optional Native Tasks,<br/>PRs awaiting review, Stalled count) & 24h activity feed

    opt Adjust activity time window
        User->>UI: Select time range (e.g. 3d, 7d, 14d, or custom start/end)
        UI->>Server: GET /api/github/people-summary?project=<file>&since=<start>&until=<end>
        Server->>GH: Fetch org-wide activity events for mapped handles in [start, end]
        GH-->>Server: Activity events
        Server-->>UI: Updated activity feed
        UI-->>User: Render updated chronological activity list
    end

    opt Toggle native Enzyme tasks or focus on one person
        User->>UI: Select a person / toggle "Include active native tasks"
        UI-->>User: Show that person's assigned GitHub issues, active native tasks,<br/>pending review PRs, and filtered activity timeline
    end

    alt Navigate to Enzyme Plan item
        User->>UI: Click linked WBS item or native Enzyme task
        UI-->>User: Switch to Plan workspace with that WBS item selected & focused
    else Navigate to GitHub artifact
        User->>UI: Click commit group or PR entry
        UI-->>User: Open corresponding commit/PR URL on GitHub in new tab
    end
```

## Traceability Notes

- **Observable capacity signals (`FR-6.1`):** Surfaces concrete workload metrics per person—assigned active WIP, optional active native Enzyme tasks, open PRs awaiting their review, and stalled-item count—without relying on opaque heuristics.
- **Full-org activity filtered by mapped people (`FR-6.2`, `FR-6.3`, `FR-6.5`):** Captures commits pushed, PR lifecycle/review events, and project stage transitions across all repositories in the configured org over a configurable window (default 24h), keyed cleanly by GitHub handle so future agent accounts slot in seamlessly.
- **Seamless navigation (`FR-6.4`):** Bridges Execution back to the Plan workspace for WBS items and out to GitHub for commits and PRs.
