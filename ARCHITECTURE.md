# Enzyme Architecture

Enzyme is a local, server-authoritative WBS editor. The browser and local automation use the same typed command API. The server exclusively owns domain mutation and JSON persistence.

## Dependency direction

```text
Browser or local agent
        │
        │ HTTP query/command
        ▼
SvelteKit API routes
        │
        ▼
Project service ──► command validation and domain operations
        │                         │
        │                         └──► pure schedule calculation
        ▼
Filesystem repository ──► schema validation ──► data/*.json
```

Dependencies must point downward. Domain code must not import Svelte, SvelteKit, Node filesystem APIs, or UI state.

## Type-safety policy

All TypeScript and Svelte code must be fully typed. Do not introduce explicit `any`, implicit `any`, or values that propagate unsafely from library `any` types. External data—including HTTP JSON, files, and test responses—enters the system as `unknown` and must be narrowed or runtime-validated before use. Type assertions are reserved for cases where a runtime check or framework contract already proves the type; they must not replace validation. Chained assertions such as `as unknown as T` are prohibited when a type predicate, typed validator, or explicitly constructed value can establish the type.

`pnpm run check` enforces Prettier formatting plus strict Svelte/TypeScript diagnostics and type-aware ESLint rules, including `no-explicit-any` and the `no-unsafe-*` family.

## Module responsibilities

| Module                               | Responsibility                                                                                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/lib/commands.ts`                | Shared HTTP command types, response types, and runtime command-envelope validation. Must remain browser-safe.                                    |
| `src/lib/wbs.ts`                     | Persisted WBS/scheduling types plus pure immutable lookup and mutation operations. No I/O or framework dependencies.                             |
| `src/lib/scheduling.ts`              | Pure forward scheduler. Derives leaf/group boundaries, working-calendar dates, diagnostics, and controlling reasons; persists nothing.           |
| `src/lib/gantt.ts`                   | Pure chart geometry: axis columns, fractional-day bar positions, shape paths, and dependency connector routing. No DOM access.                   |
| `src/lib/planned-gantt.ts`           | Versioned semantic Gantt API contract and complete-hierarchy read-model construction.                                                            |
| `src/lib/gantt-svg.ts`               | Pure standalone SVG serialization combining WBS labels with shared Gantt geometry.                                                               |
| `src/lib/jira.ts`                    | Shared Jira references, transient overlay contracts, issue-key normalization, refresh/sprint response validation, and unlinked-issue helpers.    |
| `src/lib/explain.ts`                 | Shared human-readable wording for schedule reasons, durations, and date labels, used by both the panel and the chart.                            |
| `src/lib/validation.ts`              | Runtime validation of complete persisted projects using JSON Schema plus semantic and dependency-graph checks.                                   |
| `src/lib/server/project-service.ts`  | Server application layer: load, revision check, command dispatch, result persistence, and authoritative response. Generates item IDs.            |
| `src/lib/server/repository.ts`       | Project discovery and safe, serialized, validated filesystem reads/writes. Owns runtime paths.                                                   |
| `src/lib/server/jira-client.ts`      | PAT-authenticated Jira Data Center transport, batched field retrieval, board/sprint queries, pagination, and Epic aggregation.                   |
| `src/lib/server/jira-service.ts`     | Read-through Jira application service: resolve persisted links, list sprints, load sprint issues, bound concurrency, and return partial results. |
| `src/lib/server/gantt-service.ts`    | Shared read service that loads one validated snapshot and calculates semantic and rendered Gantt output.                                         |
| `src/routes/api/**`                  | Thin HTTP adapters: parse requests, invoke the project service, and map results to status codes.                                                 |
| `src/routes/+page.svelte`            | Thin live-app shell: supplies loaded data and the browser API adapter to the shared plan view.                                                   |
| `src/lib/browser-application.ts`     | Live-app HTTP transport and response validation; never imported by an offline entry point.                                                       |
| `src/lib/plan-view.ts`               | Browser-safe serialized view input and optional application capability contract.                                                                 |
| `src/lib/components/PlanView.svelte` | Shared plan UI and transient state: selection, expansion, filters, keyboard routing, dialogs, and authoritative response reconciliation.         |
| `src/lib/preferences.ts`             | Optional browser preference reads/writes that tolerate unavailable storage.                                                                      |
| `src/lib/components/**`              | Focused Svelte 5 views for local drafts, planning controls, chart, and dialogs. They emit typed callbacks and never call the API.                |
| `src/lib/components/ui/**`           | Presentation-only primitives (button, chip, field, modal, shared control classes). No domain knowledge and no data fetching.                     |
| `src/lib/theme.svelte.ts`            | Light/dark preference state, persisted locally and applied to the document element.                                                              |
| `src/app.css`                        | Tailwind v4 entry point and the single source of semantic design tokens for both themes.                                                         |

## Presentation decisions

- **Design tokens, not ad-hoc colour.** Components use semantic tokens (`bg-surface`, `text-muted-foreground`, `bg-destructive-soft`) defined once in `src/app.css`, so themes and future restyling stay in one place.
- **Primitives are local and small.** `src/lib/components/ui/` holds a handful of typed Svelte primitives instead of a component framework. `bits-ui` supplies the one genuinely hard primitive we need: modal dialogs with focus trapping, escape handling, portalling, and scroll locking.
- **The chart is one SVG.** `src/lib/gantt.ts` emits pixel geometry, and `GanttTimeline.svelte` renders it as a single SVG plot. One coordinate system keeps bars, brackets, milestones, and connectors consistent, keeps the node count low, and leaves room for zoom and export. The sticky ruler and tooltip stay DOM so `position: sticky` and text truncation still work.
- **Panes are resizable, not fixed.** The outline/timeline separator is the ARIA window-splitter pattern: a focusable `separator` with a reported value, so it is usable by pointer and keyboard. Its width is a local preference, never persisted project data.
- **The board is one scroll surface.** The outline and the timeline share a single scroll container, so a chart row can never drift away from its work item. The outline sticks to the left edge and the ruler to the top; only the chart's own width extends the horizontal scroll range.
- **The chart is decorative.** It is `aria-hidden` and duplicates the tree; the outline remains the accessible, keyboard-driven interface, and every calculated date is also rendered as text.
- **View preferences stay local.** Outline width, timeline zoom, details-sidebar visibility, optional outline columns and their order, and project-scoped tree expansion live in `localStorage` and never enter project JSON. The collapsed sidebar stays in the DOM behind the `hidden` attribute so its toolbar toggle can keep a stable `aria-controls` target.
- **Search is a transient projection.** Title search, collapsed-row inclusion, and checked match IDs remain browser-local. `filterVisibleItems()` produces one ancestor-aware row projection for both outline and Gantt without mutating persisted expansion; the label filter, multi-select people filter, and optional Jira sprint filter compose with that projection. A selected sprint also projects Jira issues that are not linked to any WBS item. Destination pickers (`d` dependencies, `m` reparent) are the same class of transient UI: they filter numbered items locally and emit one authoritative command.
- **Bulk labels are one domain mutation.** `bulk-update-labels` preflights every target and label limit, then adds, removes, or clears labels across every selected item through one revision-checked save. The browser never sends repeated per-row mutations.

## Read-only viewing

`PlanView.svelte` is independent of SvelteKit page types and performs no HTTP requests. The live page supplies a `PlanApplication` adapter for commands, project creation/navigation, and Jira reads. Without that adapter, the same view is read-only: editing controls, bulk actions, mutation shortcuts, project switching, and Jira refresh/sprint loading are absent. The command execution boundary also refuses mutations without an adapter.

Tree navigation, search, label/people filters, timeline zoom, column layout, resizable panes, dependency navigation, and schedule diagnostics remain local viewing operations. Planning details, notes, assignees, labels, and the actual project calendar are presented as text rather than disabled editors. Notes are escaped Svelte text, never injected HTML. Preferences are optional; denying browser storage does not disable the view. Theme state has no SvelteKit dependency.

## Single-file export

`src/viewer/main.ts` mounts the shared view from an inert, validated JSON snapshot with no `PlanApplication`. `src/viewer/vite.config.ts` builds one IIFE script and one stylesheet, inlining fonts and other assets. Its build guard rejects live-app transport, server/SvelteKit dependencies, external chunks, and non-inlined assets. Generated `.export-viewer/` files are ignored by Git and formatting; dev/test/build regenerate them. The server imports the generated script and stylesheet as raw text, so production embeds them in its bundle rather than reading artifact paths at runtime.

`src/lib/export-contract.ts` owns versioned snapshot metadata and export limits. `export-snapshot.ts` validates embedded data through the existing project schema and semantic rules; `export-html.ts` escapes titles and HTML-significant JSON characters before embedding them and accepts only trusted build assets. The exported document's CSP forbids network access, remote assets, base URL overrides, and form submission. It allows inline scripts/styles and evaluation solely because the shared AJV schema validator compiles at startup.

`GET /api/export` delegates to `src/lib/server/export-service.ts`, which reads exactly one authoritative snapshot with repository initialization disabled, bounds validation before date-by-date scheduling, optionally checks the visible revision, and includes only the project plus export time/revision/format/viewer metadata. It performs no project writes or Jira requests. Exporting ignores UI filters, collapsed rows, and drafts. Repository read options preserve existing initialization behavior for the app but prevent export from creating a missing default project. Oversized or invalid documents are preserved and rejected.

The live transport handles the attachment as a Blob and releases its temporary object URL. Errors are shown separately from command/save status. Read-only does not mean encrypted, signed, redacted, or tamper-proof: recipients can inspect every embedded field and alter their own copies.

`pnpm run test:e2e` runs live HTTP/download coverage and then `test:offline`. The latter has no web server/base URL and opens generated HTML directly through `file://` in an offline browser context. Tests cover absence of network calls/mutations, actual fonts and layout, hostile text, blocked storage, unsupported snapshots, empty and larger plans.

## Mutation flow

1. The browser or agent loads a project and receives its `revision`.
2. The client sends one `WbsCommand`, or an ordered batch of at most 100 commands, with one `expectedRevision`.
3. The API runtime-validates the request against the authoritative command descriptors. TypeScript types alone are never trusted.
4. The project service serializes commands per project and reloads current state.
5. A stale revision is rejected with HTTP `409`; the command is not applied.
6. The service applies the command through the domain layer. Batches resolve backward-only generated-ID symbols and remain in memory until every indexed command succeeds.
7. The repository validates the complete result and safely replaces the selected file once; a failed batch performs no write.
8. The server returns the authoritative project, new revision, and affected item ID.
9. The browser replaces its displayed project only after that successful response.

The UI must not optimistically mutate durable WBS state. A failed command leaves the last authoritative snapshot displayed.

## Read and command API

```http
GET  /api/projects
GET  /api/project?project=<file>
POST /api/project?project=<file>
GET  /api/commands
POST /api/commands?project=<file>
GET  /api/gantt?project=<file>
GET  /api/gantt/image?project=<file>
GET  /api/export?project=<file>[&expectedRevision=<revision>]
POST /api/jira/refresh?project=<file>
GET  /api/jira/sprints?project=<file>
GET  /api/jira/sprints/<sprintId>?project=<file>
```

`POST` accepts:

```json
{
  "expectedRevision": "sha256:...",
  "command": {
    "type": "create-child",
    "targetId": "...",
    "title": "New task",
    "durationDays": 1
  }
}
```

`GET /api/project` never contacts Jira. `POST /api/jira/refresh` is a separate, non-persisting enrichment path: it loads issue-key references from the validated project, batches Jira Data Center reads with the server-only PAT, and returns per-item transient overlays. `GET /api/jira/sprints` lists Jira Software sprints for a configured board or for boards discovered from linked issue keys; `GET /api/jira/sprints/<id>` returns that sprint's issues. The browser keeps overlays, the selected sprint, and the unlinked-issue list separate from `WbsProject` and discards them on reload or project switch.

The persistent JSON representation may be returned as the read model, but clients must not submit replacement project documents. There is intentionally no snapshot `PUT` endpoint.

## Scheduling model

Schema v2 persists scheduling intent, not calculated results. A project owns a start date, working weekdays, non-working date exceptions, and an optional people roster. Items own a nonnegative fractional `durationDays`, optional 0–100 `percentComplete`, optional notes, optional labels, optional assignee IDs from that roster, dependencies, and an optional start-no-earlier-than constraint. Constraint omission means as-soon-as-possible. A zero-duration leaf is a milestone. A finish-to-start milestone is displayed on the inclusive working date of its predecessor completion boundary, rather than the following working date; its zero-duration boundary offset remains available for downstream scheduling and Gantt geometry.

An item with children is implicitly a group: its stored duration and percent complete are dormant, its start is the earliest descendant start, and its finish is the latest descendant finish. Displayed group progress is the effort-weighted average of descendant leaves (missing values count as 0%; all-milestone groups use an unweighted leaf average). Derived status is not started (0%), in progress (1–99%), or done (100%). Items may also carry an optional ISO date-only deadline as planning intent; it never constrains or shifts the forward schedule. After all leaf, milestone, and group finishes are derived, the scheduler emits a deterministic warning for each item whose inclusive finish is later than its deadline. Dependencies may reference leaves or groups. Incoming group relationships gate the group's entry leaves; outgoing finish-to-start and start-to-start relationships use the group's derived finish or start boundary respectively. Ancestor/descendant links, dangling links, duplicates, and direct or aggregate cycles are rejected.

Label filtering is local derived view state: it includes matching items and their ancestors so hierarchy context and stable WBS numbers are preserved, and the same filtered rows feed both the outline and Gantt. `calculateSchedule` runs in the browser for live display and on the server for read-only Gantt APIs. It returns derived offsets, date labels, controlling reasons, and diagnostics without changing the project. The semantic API deliberately excludes pixels and browser preferences; the image API renders the complete hierarchy through the same calculation service and shared geometry. The repository never writes these outputs.

## Adding a domain command

Follow all of these steps:

1. Add the transport-safe variant to `WbsCommand` in `src/lib/commands.ts`.
2. Add its fields and exact constraints to the authoritative descriptor table that drives runtime parsing, `GET /api/commands`, and generated Markdown.
3. Add or reuse a pure immutable operation in `src/lib/wbs.ts`.
4. Dispatch it in `applyCommand` in `src/lib/server/project-service.ts`.
5. Add command-contract and domain tests.
6. Make the UI emit the command without locally mutating the project.
7. Add component tests proving the UI waits for the authoritative response.
8. Update the runtime command reference and regenerate `docs/api-reference.md` with `pnpm run api:docs` when the public vocabulary changes.

If a command requires several writes to be atomic, implement the transaction in the project service—not in the route or browser.

## Invariants

- Only the repository reads or writes runtime project files.
- Every loaded and persisted project passes structural, semantic, and dependency-graph validation.
- Calculated start/finish dates, group spans, diagnostics, and reasons are never persisted.
- Scheduling is deterministic from project calendar, durations, dependencies, and start constraints.
- Every command request is runtime-validated.
- TypeScript/Svelte code contains no explicit, implicit, or unsafely propagated `any` values.
- Created item IDs are generated on the server.
- Item IDs remain stable through edit and movement commands.
- Commands for one project execute serially.
- Expected revisions prevent stale browser or agent writes.
- Routes contain transport logic, not domain rules.
- The browser owns drafts and interaction state, never authoritative mutations.
- Project names are selected from server-discovered safe filenames; clients never provide filesystem paths.
- All supported servers remain bound to `127.0.0.1`.
- `.direnv/` is excluded from version control, lint inputs, Vite file watching, and all broad package-script file discovery because it may contain enormous Nix source trees.

## Verification

Run after architectural or command changes:

```sh
pnpm test
pnpm run check
pnpm run build
pnpm run test:launch
nix develop --command pnpm run test:e2e
nix flake check
```
