# Enzyme Development Guidance

Read `ARCHITECTURE.md` before changing commands, persistence, API routes, or browser state. Before changing Svelte or SvelteKit code, read `.llm/sveltekit_rules.txt` and follow it as mandatory project guidance.

## Required pattern

- Treat the server as authoritative for all durable WBS mutations.
- Express completed mutations as variants of `WbsCommand` in `src/lib/commands.ts`.
- Use complete TypeScript types at every boundary. Explicit `any`, implicit `any`, and unsafe propagation from `any` are prohibited; receive untrusted values as `unknown` and narrow or validate them. Avoid chained assertions such as `as unknown as T`; prefer type predicates, typed validators, or constructing a typed value after field checks.
- Runtime-validate all command requests; do not rely on TypeScript assertions.
- Keep WBS operations pure and immutable in `src/lib/wbs.ts`.
- Coordinate revision checks, command execution, and persistence in `src/lib/server/project-service.ts`.
- Keep API routes thin and keep filesystem access in `src/lib/server/repository.ts`.
- Keep only drafts, selection, expansion, focus, and dialogs in browser-local state.
- Keep `.direnv/` ignored by Git, linters, file watchers, packaging, and broad file-discovery commands; never traverse it from tests or pnpm scripts.
- Replace the browser project only with an authoritative server response.
- Use Svelte 5 runes and patterns exclusively. Use `$props`, `$state`, `$derived`, `$effect`, callback properties, DOM event properties such as `onclick`, and snippets where applicable.

## Do not

- Reintroduce full-document `PUT` or client-authored replacement snapshots.
- Apply durable domain mutations optimistically in Svelte components.
- Duplicate domain rules in routes, UI handlers, or automation clients.
- Let a CLI or agent write `data/*.json` directly; use the local command API.
- Overwrite or reset a tracked project file to make testing easier. Add a scratch `data/*.json` instead, and delete it afterwards.
- Add filesystem paths to client-controlled API inputs.
- Bypass schema validation or expected-revision conflict checks.
- Disable type-safety lint rules or use `any` to work around a diagnostic. Model the value, use `unknown`, or add a runtime parser instead.
- Add Svelte 4 legacy syntax such as `export let`, `$:` reactive declarations, `on:event` directives, `<slot>`, or `createEventDispatcher`.

When adding a command, follow the checklist in `ARCHITECTURE.md` and add domain, command-contract, and UI/API coverage as applicable. Use only the pinned pnpm version declared in `package.json`; do not add an npm lockfile. Run `pnpm run format` after editing authored files, then run `pnpm run check`; it verifies Prettier formatting, Svelte/TypeScript diagnostics, and the type-aware ESLint rules.
