# CLAUDE.md

Persistent context for Claude Code working on this CMS. Read this every session before touching the codebase. The full design lives in `cms-build-spec.md` at the repo root — refer to it for depth; treat this file as the working contract.

---

## Project

A code-first, coupled CMS built as a publishable TypeScript package. Single repo. The core lives in `packages/core` and is consumed by `examples/starter`, which is also the dev harness. Themes are written in custom code by developers who install the package.

---

## Working agreement

- **One phase at a time.** Stop at each phase boundary in `cms-build-spec.md` §7 and summarize what was done. Do not start the next phase without explicit go-ahead.
- **Small, scoped commits.** One concern per commit. Prefer many small commits over a few large ones.
- **Easiest MVP path is the criterion** for technical choices — not lowest dep count, not most "correct," not most future-proof. Reach for a Node built-in first; reach for a confirmed dep second; ask before adding any other package.
- **Update this file** when a 🔶 decision resolves, when a contract in §5 of the spec changes, or when the current phase advances.
- **Tests are required** for the schema layer, the field-type registry, and the data layer. UI tests are optional in the MVP.
- **Surface, don't decide,** when something is ambiguous, non-obvious, or implies scope creep — flag it and wait.
- **Respect non-goals** (`cms-build-spec.md` §8). If a task feels like it belongs to a future phase or a non-goal, raise it instead of building it.

---

## Current phase

**Phase 1 — Schema definition layer.** See `cms-build-spec.md` §7 for the full acceptance criteria.

---

## Confirmed tech stack

Do not add dependencies outside this list without asking.

**Runtime dependencies:**

- `hono` — HTTP/server
- `better-sqlite3` — SQLite driver (synchronous, prebuilt binaries)
- `react`, `react-dom` — admin UI
- `@lexical/react`, `@lexical/headless` — rich text editor (admin) and server-side serialization
- `lexical` — core Lexical (transitive but listed for clarity)

**Dev dependencies:**

- `typescript` (strict mode)
- `vite`, `@vitejs/plugin-react` — admin bundling
- `vitest` — testing
- `@biomejs/biome` — lint + format (single tool replacing ESLint + Prettier)

**Hand-rolled (no library):**

- Auth — `node:crypto` `scrypt` for password hashing; signed session cookies via Hono's cookie helpers; sessions table in SQLite.
- Validation — per-field-type `validate` function behind a seam in the `FieldType` contract. A validation library (e.g. Zod v4) can be slotted in later.
- Schema setup — `CREATE TABLE IF NOT EXISTS` for the core tables at app startup. **No migration system in the MVP.**
- Type inference — pure-TS `InferContent<T>` helper over the field descriptors. No runtime dep.

**Deferred (revisit only with a concrete need):**

- Validation library, ORM/migrations, Postgres adapter, cloud storage, asset CDN, revisions, collaborative editing, i18n, external API, multi-user roles.

---

## Core package name

`@b-cms/core` — scoped to the project slug, publishable.

---

## Available scripts

From the repo root:

| Command | What it does |
|---|---|
| `npm run dev` | Builds `@b-cms/core` then starts `examples/starter` |
| `npm run build` | Compiles `@b-cms/core` to `packages/core/dist/` |
| `npm test` | Runs Vitest across all packages |
| `npm run lint` | Biome check (no writes) |
| `npm run format` | Biome check with auto-fix |
| `npm run typecheck` | `tsc --noEmit` for both packages |

From `examples/starter`:

| Command | What it does |
|---|---|
| `npm run dev` | Start the server (requires core already built) |

---

## Dev runner decision

**Node 26's `--experimental-strip-types`** is used to run the starter without an extra TypeScript runner. Core must be compiled to `dist/` before the starter starts (the root `dev` script handles this). Hot-reload for the server is deferred — address when it becomes a friction point in Phase 3+.

The starter imports from `@b-cms/core`'s compiled `dist/`; the workspace symlink makes this work locally without publishing.

---

## Repository layout

```
/
├─ packages/
│  └─ core/                 # the publishable CMS package
│     ├─ src/
│     │  ├─ schema/         # field-definition layer, defineType/Block/Global/Nav
│     │  ├─ registry/       # field-type registry, block registry
│     │  ├─ db/             # DatabaseAdapter interface + sqlite adapter (raw SQL)
│     │  ├─ storage/        # StorageAdapter interface + local-disk adapter
│     │  ├─ content/        # content engine (CRUD, validation, lifecycle)
│     │  ├─ render/         # renderer + Lexical serialization
│     │  ├─ admin/          # admin UI (React + Vite)
│     │  ├─ server/         # Hono app, routes, auth
│     │  └─ index.ts        # public package entrypoint
│     └─ package.json
├─ examples/
│  └─ starter/              # reference app + theme; also the dev harness
│     ├─ cms.config.ts      # defines post types, blocks, globals, nav
│     ├─ theme/             # block/post templates (components)
│     └─ package.json
├─ cms-build-spec.md
├─ CLAUDE.md
└─ package.json             # npm workspaces root
```

---

## Conventions

- **TypeScript strict.** No `any` in the core's public API; prefer inference from the schema over hand-written content types.
- **npm workspaces.** Not pnpm, not yarn.
- **Public package surface** is explicit via `packages/core/src/index.ts`. The example app does not deep-import internal modules.
- **One rendering path** for preview and production. Never branch the renderer.
- **Validation runs at the content engine boundary** (on save and on ingest), not scattered through the UI.
- **Field constraints are encoded as data** on the descriptor so any future validator implementation can be derived from them.
- **The `DatabaseAdapter` and `StorageAdapter` interfaces are the seams.** Keep consumers behind the interface so future swaps (ORM, Postgres, cloud storage) are localized.
- **No browser storage** in the admin where the renderer would lose access — keep authoritative state on the server.

---

## Decision log

### Resolved

- **D2 — Server framework:** Hono.
- **D4 — Admin UI delivery:** SPA served by core at `/admin`.
- **Validation library:** deferred; hand-rolled per field type behind a seam.
- **ORM / migrations:** deferred; raw parameterized SQL through `better-sqlite3`; schema set up via `CREATE TABLE IF NOT EXISTS` at startup until real content needs migration support.
- **Database (MVP):** SQLite only via `better-sqlite3`. Postgres support deferred.
- **Auth (MVP):** hand-rolled session cookies + `node:crypto` scrypt; single seeded admin.
- **Monorepo tooling:** npm workspaces.
- **Lint/format:** Biome.

### Open

- **🔶 D1 — Theme template format.** Recommended: server-rendered React components. Alternative: a template engine (Eta/Nunjucks). **Confirm before Phase 5.**
- **🔶 D3 — Block storage shape.** Recommended: single JSON `data` payload per entry. Alternative: separate block rows. **Confirm in Phase 2.**
- **🔶 D5 — Table mapping.** Recommended: generic `entries` table (promoted columns + JSON) shared across types. **Confirm in Phase 2.**

When resolving an open decision, move the entry into "Resolved" with the chosen option.

---

## Quick reference

- The four things a field definition emits (spec §5.1): inferred TS type, runtime validator, admin-UI metadata, DB mapping.
- The hybrid storage model (spec §5.5): promoted columns for queryable metadata; JSON `data` column for variable field/block payload. Promote a field to its own column only when a query needs it.
- The two editorial modes: prose mode = a Lexical document; block mode = an ordered array of typed block instances. Same block definition powers both contexts.
- Lexical `DecoratorNode` is for inline block embeds **within** prose only. Do not model whole landing pages as a Lexical document.

---

## Don't

- Add a dependency not in the confirmed list above without asking.
- Build runtime schema editing (schema is code, full stop — see non-goals).
- Build a migration system in the MVP.
- Branch the renderer into "preview" and "production" paths.
- Pre-render Lexical to HTML at save time; store editor state JSON and serialize at render.
- Special-case globals or navigation as a different primitive — they're content types with appropriate cardinality.
- Reach for a heavy framework (Next.js, Prisma, etc.) — those were considered and rejected for this MVP.
