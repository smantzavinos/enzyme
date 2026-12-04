# SEQ-1: Configure GitHub Project Scope and Team Mapping

- **Sequence ID:** `SEQ-1`
- **Supports Use Case:** [UC-1: Configure GitHub Project Scope and Team Mapping](../use_cases.md#uc-1-configure-github-project-scope-and-team-mapping)
- **Functional Requirements Covered:** `FR-1.1`, `FR-1.2`, `FR-1.3`, `FR-1.4`, `FR-1.5`
- **Actors / Participants:** Project Lead, Enzyme UI, Enzyme Server, Project Repository (`data/*.json`), GitHub API

## Preconditions & Trigger

- Enzyme server has a valid GitHub token configured in server environment variables (`FR-1.1`); if missing, the UI displays an unconfigured state and prevents GitHub discovery calls.
- Trigger: The Project Lead opens **Project Settings → GitHub Integration** for the currently selected Enzyme project.

## Workflow Sequence

```mermaid
sequenceDiagram
    actor Lead as Project Lead
    participant UI as Enzyme UI
    participant Server as Enzyme Server
    participant Repo as Project Repository
    participant GH as GitHub API

    Lead->>UI: Open Project Settings -> GitHub Integration
    UI->>Server: GET /api/github/status
    Server-->>UI: { configured: true } (never returns token)

    Lead->>UI: Enter GitHub organization login
    UI->>Server: GET /api/github/projects?org=<org>
    Server->>GH: Query org Projects (v2) & repositories
    GH-->>Server: Projects list & org repos
    Server-->>UI: Available Projects (v2) and repositories

    Lead->>UI: Select GitHub Project (v2) & default tracking repo
    UI->>Server: GET /api/github/projects/<projectId>/schema
    Server->>GH: Query Project (v2) fields (Status options, Fix Version field/options)
    GH-->>Server: Field definitions & ordered Status options
    Server-->>UI: Dynamic Status options & Fix Version choices

    Lead->>UI: Choose Fix Version field + active release value,<br/>optional Status roles (Active/Done) & dwell thresholds,<br/>and map roster people to GitHub handles
    UI->>Server: POST /api/project (expectedRevision + update-github-config & update-people commands)
    Server->>Repo: Load current project & verify expectedRevision

    alt Revision matches and schema validates
        Server->>Repo: Validate & atomically save updated data/<project>.json
        Repo-->>Server: Saved snapshot + new revision
        Server-->>UI: 200 OK (authoritative project + new revision)
        UI-->>Lead: Display saved GitHub scope & roster mappings
    else Stale revision (409) or validation error (400)
        Server-->>UI: Error response (no file write)
        UI-->>Lead: Show error / prompt Reload project (keep last authoritative state)
    end
```

## Traceability Notes

- **Token isolation (`FR-1.1`):** `/api/github/status` only reports availability; the GitHub token never leaves the server.
- **Dynamic schema discovery (`FR-1.3`):** Enzyme fetches ordered `Status` options and `Fix Version` field metadata live from GitHub Projects (v2) instead of hardcoding workflow stages.
- **Authoritative persistence (`FR-1.2`, `FR-1.4`, `FR-1.5`):** Project GitHub bindings and person `githubHandle` mappings are validated and saved via revision-checked server commands.
