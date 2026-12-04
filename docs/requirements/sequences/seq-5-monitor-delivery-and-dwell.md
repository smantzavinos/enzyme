# SEQ-5: Monitor Multi-Repo Delivery and Stage Dwell Times

- **Sequence ID:** `SEQ-5`
- **Supports Use Case:** [UC-5: Monitor Multi-Repo Feature Delivery and Stage Dwell Times](../use_cases.md#uc-5-monitor-multi-repo-feature-delivery-and-stage-dwell-times)
- **Functional Requirements Covered:** `FR-5.1`, `FR-5.2`, `FR-5.3`, `FR-5.4`, `FR-5.5`
- **Actors / Participants:** Engineering Lead / Developer, Enzyme UI (Execution Workspace), Enzyme Server, GitHub API

## Preconditions & Trigger

- User is in the **Execution** workspace for a project with a configured GitHub Project (v2) and dwell-time threshold(s).
- Trigger: The user reviews the Execution workspace to identify stalled work and inspect multi-repo PR status for features currently in flight.

## Workflow Sequence

```mermaid
sequenceDiagram
    actor User as Engineering Lead / Developer
    participant UI as Enzyme UI (Execution)
    participant Server as Enzyme Server
    participant GH as GitHub API

    User->>UI: Load or refresh Execution workspace (or sort by longest dwell time)
    UI->>Server: GET /api/github/execution?project=<file>
    Server->>GH: Fetch in-scope Project (v2) items,<br/>issue timeline status-change events (ProjectV2ItemStatusChangedEvent / AddedToProjectV2Event),<br/>and cross-repo linked/closing PRs + CI checks + review states
    GH-->>Server: Items, timeline events, and multi-repo PR metadata
    Server->>Server: Compute current stage dwell time per item (mark fallback if no status event),<br/>evaluate stale thresholds (excluding Done stages),<br/>and aggregate per-feature PR delivery rollup
    Server-->>UI: Enriched execution items (dwell duration, stale flag, PR rollup)
    UI-->>User: Render stage cards with dwell badges, stale highlights,<br/>and PR summary (e.g. "4/5 PRs merged · 1 awaiting review")

    opt Filter or sort to focus on stalled work
        User->>UI: Sort by dwell time descending or filter "Stalled only"
        UI-->>User: Surface longest-dwelling non-Done items first
    end

    User->>UI: Select a feature/tracking issue to inspect details
    UI->>Server: GET /api/github/issues/<owner>/<repo>/<num>/details?project=<file>
    Server->>GH: Fetch full stage transition timeline & latest per-PR checks/reviews (if not cached in turn)
    GH-->>Server: Timeline transitions & detailed PR records across container repos
    Server-->>UI: Stage transition history + full cross-repo PR breakdown
    UI-->>User: Display prior stage dwell history & per-repo PR list<br/>(repo, PR #, state, CI status, requested/completed reviewers)

    opt Open a blocking PR in GitHub
        User->>UI: Click PR link (e.g. container-api#42)
        UI-->>User: Open PR URL in new browser tab for review/merge in GitHub
    end
```

## Traceability Notes

- **Stateless dwell computation (`FR-5.1`, `FR-5.2`, `FR-5.3`):** Derives dwell time and stage history directly from GitHub issue timeline events (`ProjectV2ItemStatusChangedEvent`), with explicit fallback indication when absent and threshold-based highlighting on non-`Done` stages.
- **Multi-repo PR visibility (`FR-5.4`, `FR-5.5`):** Aggregates linked PRs across all container repos onto the tracking issue (and across multiple issues when linked to one WBS item) while keeping PR review/merge mutations in GitHub via deep links.
