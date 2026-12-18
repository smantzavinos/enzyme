# Enzyme

A small local, keyboard-first work-breakdown-structure and forward-scheduling editor. It derives working-calendar start and finish dates from durations, dependencies, and constraints, and warns when a derived finish misses an optional planning deadline. It is an independently packaged SvelteKit application and deliberately serves **only** `127.0.0.1`.

See [`ARCHITECTURE.md`](ARCHITECTURE.md) for module boundaries, server-authoritative command flow, invariants, and the required checklist for adding commands. Small future tasks are tracked in [`BACKLOG.md`](BACKLOG.md).

## Run

Enter the pinned Nix development shell (or run `direnv allow` once if you use direnv), then install dependencies and start Enzyme. The generated `.direnv/` tree is ignored by Git, lint inputs, and Vite file watching because Nix inputs can make it extremely large.

```sh
nix develop
pnpm install --frozen-lockfile
# Optional Jira Data Center integration:
cp .env.example .env.local
# Edit .env.local and replace the example URL and PAT.
pnpm run dev
# or
pnpm run build && pnpm start
```

Development, preview, and production servers default to `http://127.0.0.1:5273`. Set `PORT` in the shell or ignored `.env.local` to choose another port. Development and preview use strict port binding: if the configured port is occupied, Enzyme exits with an error instead of silently moving to an unpredictable port.

The flake pins Node, pnpm, and a Playwright browser bundle that matches the exact `@playwright/test` version in `package.json`; do not run `playwright install` on NixOS. `pnpm-workspace.yaml` allows only esbuild's required install script and pins a few transitive parser/tooling packages to versions accepted by the active minimum-release-age policy. Open the URL printed by Vite. Enzyme lists mutable `*.json` project files in `data/` in the project-file dropdown (excluding the seed). If none exist, `data/project.json` is initialized from the schema-valid `data/example-project.json`. Project files are committed with the repository: the plan is content, so it is versioned and reviewable alongside the code, and every edit made in the app shows up in `git status`. `data/example-project.json` stays fixed because the test suite asserts against it, and the end-to-end suite writes to a throwaway `.playwright-data/` directory, so neither can disturb a real plan. Use **New** to create an empty project or **Clone** to make an independent copy of the current plan; Enzyme validates the generated document and refuses to overwrite an existing filename. You can also add a schema-valid JSON file directly to `data/` and reload the page. The durable contract is `schemas/enzyme-wbs.v2.schema.json`; no v1 migration is provided because no production project data exists yet.

## Use Enzyme in another repository (Nix flake)

Enzyme's flake exports `packages.<system>.default` (and `apps.<system>.default`), exposing an `enzyme` CLI you can include in any project's `devShell`:

```nix
{
  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    enzyme.url = "github:<owner>/enzyme";
  };

  outputs = { nixpkgs, enzyme, ... }: {
    devShells.x86_64-linux.default = nixpkgs.legacyPackages.x86_64-linux.mkShell {
      packages = [ enzyme.packages.x86_64-linux.default ];
    };
  };
}
```

Inside a consuming repository, keep committed planning config and plans under `.enzyme/`:

```sh
enzyme init                    # creates .enzyme/config.json, .enzyme/.gitignore, and .enzyme/project.json
enzyme                         # discovers .enzyme/config.json and serves http://127.0.0.1:5273
enzyme start --port auto --open  # pick a free loopback port (useful when multiple repos are open)
enzyme validate                # CI check: validate all WBS JSON plans against schema v2 + schedule rules
enzyme export project.json -o plan.html  # render a standalone offline HTML snapshot without starting the server
```

Committed repo config (`.enzyme/config.json`) supports:

```json
{
  "dataDir": ".enzyme",
  "defaultProject": "project.json",
  "port": 5273
}
```

`dataDir` is resolved relative to the repository root (and cannot escape it); `port` may be an integer (`1–65535`) or `"auto"`. While running, `enzyme start` writes the active URL and PID to gitignored `.enzyme/.server.json` and removes it on exit so local tools and agents can discover the port automatically.

Secrets stay out of Git and are loaded with strict precedence (first defined wins):

1. Ambient environment (`ENZYME_GITHUB_TOKEN`, `ENZYME_JIRA_PAT`, etc. from your shell or `direnv`)
2. `.enzyme/.env.local` (gitignored, repo-specific override)
3. `.env.local` / `.env` (repository root)
4. `~/.config/enzyme/env` (user-global secrets shared across all repos)

Pass `--use-gh-token` (or set `ENZYME_USE_GH_TOKEN=1`) to fall back to `gh auth token` when `ENZYME_GITHUB_TOKEN` is unset.

## GitHub Planning & Execution

Enzyme optionally integrates with **GitHub Projects (v2)** and repositories while keeping all credentials server-side (`ENZYME_GITHUB_TOKEN`) and keeping live GitHub state strictly out of committed WBS JSON files and offline HTML exports:

- **Plan workspace:** Connect a WBS project to a GitHub organization, Project v2 board, `Fix Version` field, tracking repository, optional **Active team repositories** (`project.github.activeRepos`), and team member GitHub handles via the **GitHub** settings dialog. Link 1-to-many GitHub issues per work item, create new tracking issues directly from WBS items, reconcile board scope against the WBS, and refresh live issue/PR state on demand.
- **Execution workspace:** Switch between **Plan** and **Execution** in the header (live mode only) to triage the active Fix Version across dynamically discovered Project v2 workflow stages, update issue status or assignees server-side, inspect linked PRs, CI status, and stage dwell alerts, and review per-person active WIP, review queues, and recent commit/PR activity in **People & Activity**.

See [`docs/requirements/use_cases.md`](docs/requirements/use_cases.md) for the full GitHub workflow specification.

### Spine Backlog

When the configured project is `globusmedical` project #15 or titled `Spine Backlog`, the live app opens **My Desk**. **WBS** and **Queue & People** retain the original editor and execution tools. Other projects keep the original navigation.

Use **Fix Version** to filter all four Spine views by one or more releases, including issues without a version. Roadmap starts on the configured target; the other views start on All. An explicit selection follows you between views. Filtering does not change GitHub or the board-wide bot WIP limit. To move an open issue to a different release, open its inspector and edit **Fix version**.

- **My Desk** defaults to the server token's GitHub viewer. Switching people filters the display; it does **not** change the identity performing writes. Review bot recommendations in the inspector before sending a gate reply.
- **Execution** groups the team by person or Epic. **Recently merged** lists distinct PRs linked to matching board issues, including closed issues, by merge time (last 24 hours by default; choose 6 hours to 30 days). **Bots** shows the queue and WIP (Bot leaves in progress or review). `Waiting for` is read-only. Heartbeats and sweep counters depend on board fields or reported round information; absent telemetry is not simulated.
- **Plan** accepts Inbox issues, edits backlog fields, attaches native sub-issues and commits Ready leaves to Up next. Commit authorizes work; it does not run a bot. The external dispatcher and PR sweep enforce concurrency and loop limits.
- **Roadmap** counts board leaves by Fix version, including closed issues. Dates come from open tracking-repository milestones with matching titles. Rollups use board-visible descendants; the close action requires GitHub's sub-issue summary to show every child complete.

`GET /api/github/backlog?project=…` loads the board across releases (up to 500 project items). `POST` takes a card ID, project revision, card stamp, action and value. The server checks the current card before writing. GitHub writes require the corresponding project, issue and PR permissions. Multi-step writes like acceptance or takeover are not transactional on GitHub; refresh after a failure before retrying. Approvals and replies post `/devbot` comments, not local status changes. Use **Refresh** after external changes. Review and merge PRs on GitHub; Enzyme never merges them.

## Share a read-only project plan

Select a project and click **Export HTML** in the header. Send the downloaded `<project>-plan.html` file to a reviewer; they can double-click it in a modern browser with JavaScript enabled. It needs **no Enzyme installation, local server, or internet connection**. All scripts, styles, icons, and fonts are embedded (roughly 0.8 MB plus the project data).

Reviewers can navigate and expand the tree, search, filter by labels or people, zoom and scroll the timeline, resize panes and columns, change themes, view item details/notes/calendar/diagnostics, and follow predecessor links. They cannot edit the plan, create/delete/reparent items, switch projects, or call the command API. View preferences are local and optional; the viewer works when browser storage is denied.

The export is a **snapshot**, not a live link. Its header identifies the export time, authoritative project revision, viewer version, and format version. It contains the **full saved project**, including collapsed or filtered-out work items, notes, and the people roster—not unsaved drafts or current UI filters. If the server project has changed since the page loaded, export reports a conflict instead of silently sharing a different revision; reload and retry. Jira issue keys are included, but transient issue details, sprint data, and credentials are not. All included data is disclosed to recipients. Read-only does not prevent them from inspecting or altering their own copy, and the file is not encrypted, signed, or automatically updated.

For local automation:

```sh
curl --fail 'http://127.0.0.1:5273/api/export?project=project.json' -o project-plan.html
```

Optionally supply `expectedRevision` to export only a known revision. The first version bounds exports to 2,000 work items, a conservative 10,000-day schedule estimate, and 5 MB of safely serialized snapshot JSON; oversized plans are rejected without changing the source. Offline behavior is tested in Chromium; organization/browser policies that prohibit JavaScript in downloaded HTML can prevent the interactive viewer from running.

`pnpm run dev`, `pnpm test`, and `pnpm run build` first build the offline viewer into ignored `.export-viewer/` assets. The production server embeds these assets in its bundle; it does not need that directory at runtime. If you edit viewer components while a development server is running, run `pnpm run build:viewer` to refresh the downloadable viewer. The build refuses live-app transport, server/SvelteKit imports, external chunks, or non-inlined assets in the offline dependency graph.

## Interface

The workspace is a full-height split view: an accessible outline tree on the left and an aligned Gantt timeline on the right, with a planning sidebar for the selected item, the project calendar, and schedule diagnostics. The timeline is a single SVG plot whose geometry comes from `src/lib/gantt.ts`; it shows working/non-working columns, a today marker, fractional-day bars, group brackets, milestone diamonds, and dependency connectors. It mirrors the tree and is `aria-hidden`, so every value it shows is also available as text to assistive technology.

The outline and the timeline scroll together as one surface, so rows always line up. Group rows show a derived effort total: the deterministic sum of all descendant leaf durations, including fractional tasks and zero-duration milestones; any duration stored on a group is dormant and does not contribute. On load, the first work item is selected and focused so keyboard commands work immediately. Expanded groups are remembered locally per project and restored after a refresh. Live title search filters the shared outline and Gantt by case-insensitive substring; an **Include collapsed rows** option can reveal hidden matches and their ancestor paths without changing saved expansion. Matching rows can be selected individually or all at once, then updated atomically to add, remove, or clear labels. Labels and optional notes are also edited in the selected item's planning panel; the optional label filter, people checklist, and Jira sprint filter combine with title search and filter the outline and Gantt in lockstep. Drag the separator between the outline and the timeline to widen either pane, or focus it and use Arrow keys (`Home`/`End` for the extremes); the width is remembered locally. The timeline zooms through four fixed stops — quarter, month, week, and day — using the zoom buttons above the chart or `+`/`-`; each stop changes the ruler units, gridline spacing, and whether individual non-working days are shaded, and the choice is remembered locally. The project calendar opens from the **Calendar** button above the outline rather than occupying the sidebar. The details sidebar — the selected item's planning panel and schedule diagnostics — collapses from the toolbar toggle beside **Calendar** or with `\`, giving the board the full width; the choice is remembered locally.

For Jira, `.env.local` is ignored by Git and loaded automatically by both `pnpm run dev` and the built `pnpm start` server. `.env.example` is the committed reference. Existing shell environment variables take precedence if you prefer to inject secrets through your shell or process manager. `ENZYME_JIRA_BASE_URL` must be an HTTPS URL without embedded credentials, query parameters, or fragments; `ENZYME_JIRA_PAT` is a Jira Data Center personal access token.

Work items may reference one Jira Data Center issue. The selected item's Jira section links or unlinks that reference through authoritative commands and retrieves live Jira details only when **Refresh Jira** is pressed. **Columns** chooses which optional outline fields are visible and in what order (people, labels, progress, dates, effort, Jira). Drag or Arrow-resize a header divider to change a column's width; double-click resets it. Those choices are remembered locally. **Refresh Jira** appears when the Jira column is on and batch-refreshes every linked item. The **sprint** filter queries Jira Software sprints and keeps only WBS rows whose linked issues are in the selected sprint, plus ancestor context; it also lists sprint issues that are not linked to any work item, with optional Epic/Story/Task/Bug type chips. The project always renders before any Jira request, and fetched summaries, raw statuses, issue types, Epic counts, expandable Story or Improvement subtask progress, sprints, and unlinked issues remain only in page memory. Set `ENZYME_JIRA_BASE_URL` and `ENZYME_JIRA_PAT` on the server to enable refreshes; optionally set `ENZYME_JIRA_BOARD_ID` or `ENZYME_JIRA_PROJECT_KEY` so sprints can be listed before any issue is linked. The PAT never reaches project JSON or the browser.

The UI is built with Tailwind CSS v4 semantic tokens (`src/app.css`), a handful of local primitives in `src/lib/components/ui/`, `bits-ui` for accessible dialogs, and `@lucide/svelte` icons. Light and dark themes follow the system preference and can be toggled in the header; the choice is stored locally and applied before first paint.

## Keyboard controls

- `j`/`k` or Arrow keys: move through visible items
- `/`: focus title search; Escape clears it and returns focus to the tree
- Space: select or clear the focused direct search match for bulk labeling
- `Ctrl+e`/`Ctrl+y`: scroll the shared outline and timeline down/up by one row without changing selection
- `Ctrl+d`/`Ctrl+u`: scroll down/up half a page and select the item half a page away
- `h`/`l` or Left/Right: collapse/expand or traverse parent/child
- `H`/`L` (`Shift+h`/`Shift+l`): collapse/expand the selected group and all descendant groups
- `e` or Enter: edit; `Ctrl+Enter` or valid blur saves; Escape cancels
- `o`: create a sibling after the selected item
- `O` (`Shift+o`): create a child of the selected item
- `d`: search eligible work items and add one as a predecessor; `Ctrl+n`/`Ctrl+p` move the active result (clamped at either end), and Enter uses finish-to-start with zero lag by default
- `m`: search eligible parents and reparent the selected subtree as the last child (Project root is always available); `Ctrl+n`/`Ctrl+p` move the active result
- `n`: edit notes for the selected item; `Ctrl+Enter` saves
- `a`: search the project roster and toggle assignees for the selected item; Space checks, Enter saves; add a new person from the same dialog
- `Alt+j`/`Alt+k` or Alt+Arrow: move among siblings
- `Alt+l`/`Alt+h` or Alt+Arrow: indent/outdent the selected subtree
- `x`: delete (subtrees ask for confirmation); `?`: help
- `+`/`-`: zoom the timeline through the quarter, month, week, and day stops
- `\`: show or hide the details sidebar
- `p`: open the project key menu, then `n` for a new project, `d` to duplicate the current project, `c` for Calendar, `s` for the project selector, `r` to reload, or `?` for help; Escape cancels the sequence

Completed operations are sent as typed domain commands. The server loads the current project, verifies the client's revision, applies the command, validates the result, safely persists it, and returns the authoritative project snapshot. The browser does not construct or upload replacement JSON documents. A failed command leaves the displayed server snapshot unchanged and exposes **Reload project**. If loading reports malformed/invalid runtime data, correct or move the selected file yourself and reload; Enzyme will not reset or overwrite it. Safe temp-and-replace writes protect against candidate partial writes, but this slice does not claim power-loss durability or recovery history.

## Local command API

The generated [REST API reference](docs/api-reference.md) documents every endpoint, request and response shape, status code, project operation, and WBS command. `GET /api/gantt` exposes the complete hierarchy with authoritative derived dates and diagnostics, while `GET /api/gantt/image` renders the same plan as a standalone SVG with configurable zoom, theme, and width. Regenerate the reference with `pnpm run api:docs`, print it with `node scripts/generate-api-reference.mjs --stdout`, or verify it with `pnpm run api:docs:check` (also included in `pnpm run check`).

Local agents can use the same server-authoritative operations as the web UI:

```sh
# Discover projects
curl http://127.0.0.1:5273/api/projects

# Create an empty project (use operation "clone" and sourceProject to copy one)
curl -X POST http://127.0.0.1:5273/api/projects \
  -H 'content-type: application/json' \
  -d '{"operation":"create","filename":"release-plan.json","title":"Release plan"}'

# Load a project and its revision
curl 'http://127.0.0.1:5273/api/project?project=project.json'

# Read derived planning output or render a standalone chart
curl 'http://127.0.0.1:5273/api/gantt?project=project.json'
curl 'http://127.0.0.1:5273/api/gantt/image?project=project.json&zoom=week' -o gantt.svg

# Apply a command using the revision returned by the load request
curl -X POST 'http://127.0.0.1:5273/api/project?project=project.json' \
  -H 'content-type: application/json' \
  -d '{"expectedRevision":"sha256:...","command":{"type":"create-child","targetId":"...","title":"Agent task","durationDays":1}}'
```

Supported command types are discoverable from `GET /api/commands`; they include hierarchy edits, scheduling, deadline, progress, people/assignee, and dependency changes, single-item labels, and atomic `bulk-update-labels` operations across selected items. A project may keep a people roster; groups and leaves each store their own assignee IDs (multiple people per item, no rollup). Every item, including a group or milestone, may have an optional date-only deadline. It is planning intent rather than a scheduling constraint: the scheduler never moves work to meet it, but emits a deterministic warning when the derived inclusive finish is later. Leaves may also store optional 0–100 percent complete; omitted values count as 0%. Groups roll that progress up from descendant effort and derive a status of not started, in progress, or done. Jira enrichment uses the separate `POST /api/jira/refresh` read-through endpoint so `GET /api/project` never waits for Jira. Dependencies currently support explicit `finish-to-start` and `start-to-start` relationships with nonnegative fractional-day lag. A stale revision returns HTTP `409`; reload the project before issuing another command. The server generates IDs for created items and returns the updated project, revision, and affected item ID.

## Checks

```sh
pnpm run check        # formatting, strict TypeScript/Svelte diagnostics, and type-aware ESLint
pnpm run format       # format authored files with Prettier
pnpm run format:check # verify formatting without modifying files
pnpm run check:types  # TypeScript/Svelte diagnostics only
pnpm run lint         # ESLint, including explicit/unsafe-any enforcement
pnpm test
pnpm run build
pnpm run test:launch
pnpm run test:e2e     # live app/download checks, then server-free offline checks
pnpm run test:offline # real file:// exports with networking disabled, no web server
nix flake check
```
