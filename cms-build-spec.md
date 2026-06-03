# CMS Build Spec

A code-first, coupled CMS built as a publishable TypeScript package. This document is the source of truth for the build. It is written to be worked through **phase by phase**, with review checkpoints between phases.

---

## 0. How to use this spec (agent working agreement)

This is an **interactive build**. Follow these rules:

- **Build one phase at a time.** Stop at each phase boundary and summarize what was done before starting the next. Do not run ahead.
- **Open decisions are blocking.** Where you see a `🔶 DECISION` marker, do not proceed past the phase that depends on it until the human has confirmed. A recommended default is given for each; surface it and ask.
- **Keep changes small and scoped.** One concern per commit. Prefer many small, reviewable commits over large ones.
- **Test the load-bearing parts.** The schema layer, the registry, and the database adapters get unit tests. UI can be lighter. Tests are not optional for Phases 1–2.
- **Respect non-goals (§8).** Do not gold-plate. If something feels like it belongs to a future phase or a non-goal, flag it instead of building it.
- **Persist context.** Copy the relevant conventions (§3, §4, §5, §10) into a `CLAUDE.md` at the repo root so they survive across sessions. Update it when decisions are made.
- **When uncertain about a current best practice** (e.g. the current recommended auth/session approach in the TS ecosystem), verify rather than assume — package ecosystems move.

---

## 1. Product overview & goals

A traditional (coupled, not headless) content management system. The CMS core is a single TypeScript package that a developer installs into a project; the project supplies a theme (custom development) and a code-defined schema. The CMS serves both the editorial admin and the public, server-rendered site from one application.

**Two editorial modes, one developer model:**

1. **Block mode** — component-based page building (e.g. landing pages). An ordered list of typed blocks, each storing **structured data**.
2. **Prose mode** — long-form rich-text authoring (e.g. articles).

The two modes differ in the editor UI for authors. For the developer, a block is defined and templated the same way regardless of mode. Both modes are previewable in real time.

**MVP scope:** single authenticated admin user; code-defined schema (post types, fields, blocks, globals, navigation); SQLite-by-default storage with a Postgres option; both editorial modes; server-rendered theming; live preview.

---

## 2. Architecture overview

- **Coupled monolith.** One app serves the admin UI, the content API (internal), and the public rendered site. Not headless. (An external API may be exposed later; design so it is _possible_, not present.)
- **Code-first schema.** Post types, fields, blocks, globals, and navigation are defined in TypeScript. The schema is the single source of truth from which the system derives: (a) inferred content types, (b) runtime validation, (c) the admin editing UI, and (d) the database mapping. There is **no runtime schema-editor UI** in the MVP.
- **Adapter pattern at the boundaries.** The database and asset storage are accessed through adapter interfaces. SQLite and Postgres database adapters; a local-disk storage adapter (cloud later).
- **Package boundary from day one.** The core lives in its own package and is consumed by an example app in the same repo. This keeps the core from accidentally depending on app-specific code.

---

## 3. Tech stack

> **Dependency policy:** dependencies are approved one at a time during the build. The criterion is **easiest MVP path**, not lowest dependency count — prefer Node.js built-ins where they actually simplify, but accept a well-chosen package when it collapses meaningful work. **Confirmed:** Hono, `better-sqlite3`, React + React DOM, Vite (`@vitejs/plugin-react`), Lexical (`@lexical/react`, `@lexical/headless`), Vitest, Biome. **Deferred:** validation library, ORM/migrations (see below). **Hand-rolled, no library:** auth (single user; `node:crypto` scrypt + Hono cookies).

Use latest stable versions; let the package manager resolve them rather than pinning from this doc.

- **Language/runtime:** TypeScript, Node.js (current LTS). Strict mode on.
- **Monorepo:** npm workspaces (built into npm; zero extra tooling).
- **Validation:** **Deferred.** Content-type inference is implemented in pure TypeScript via an `InferContent<T>` helper over the field descriptors — no runtime dependency. Each field type exposes a `validate` capability behind a seam in the field-type contract; the initial implementation is hand-rolled. A validation library (e.g. Zod v4) can be slotted in later by replacing the seam's implementation, without touching consumers. Encode all field constraints as data on the descriptor so any validator can be derived from them.
- **Data layer:** `better-sqlite3` only. Raw parameterized SQL through a small `queries.ts` module with hand-written result types. Schema is set up at app startup via `CREATE TABLE IF NOT EXISTS` statements for the core tables (entries, users, sessions, assets) — no migration system in the MVP. The `DatabaseAdapter` seam in §5.6 stays in place so an ORM (e.g. Drizzle) or migration runner can be layered in later without touching consumers, at the point where preserving existing content across schema changes becomes a real need.
- **HTTP/server:** Hono (lightweight, TS-first). _(See 🔶 DECISION D2.)_
- **Admin UI:** React + Vite (SPA served by the core).
- **Rich text:** Lexical for prose and for any rich-text field. `@lexical/headless` for server-side rendering of editor state to markup.
- **Theme rendering:** server-side React components (the renderer resolves content → component tree → HTML). _(See 🔶 DECISION D1.)_
- **Auth:** hand-rolled, no library. `node:crypto` `scrypt` for password hashing; signed session cookies via Hono's cookie helpers; sessions table in SQLite. Single seeded admin user for the MVP. `role` field on the user record reserved for future expansion.
- **Testing:** Vitest.
- **Lint/format:** Biome (single tool replacing ESLint + Prettier + plugin sprawl).

---

## 4. Repository layout

```
/
├─ packages/
│  └─ core/                 # the publishable CMS package
│     ├─ src/
│     │  ├─ schema/         # field-definition layer, defineType/Block/Global/Nav
│     │  ├─ registry/       # field-type registry, block registry
│     │  ├─ db/             # database adapter interface + sqlite/postgres adapters
│     │  ├─ storage/        # asset storage adapter interface + local-disk adapter
│     │  ├─ content/        # content engine (CRUD, validation, lifecycle)
│     │  ├─ render/         # renderer + Lexical serialization
│     │  ├─ admin/          # admin UI (React + Vite)
│     │  ├─ server/         # Hono app, routes, auth
│     │  └─ index.ts        # public package entrypoint
│     └─ package.json
├─ examples/
│  └─ starter/              # reference app: schema + theme that consumes core
│     ├─ cms.config.ts      # defines post types, blocks, globals, nav
│     ├─ theme/             # block/post templates (components)
│     └─ package.json
├─ CLAUDE.md                # persisted conventions + decision log
└─ package.json             # npm workspaces root
```

The `examples/starter` app is also the development harness — run the CMS against it while building.

---

## 5. Core concepts & contracts

These are the load-bearing abstractions. Get them right and keep them stable. The TypeScript shapes below are **indicative**, not final — refine signatures during Phase 1, but preserve the responsibilities.

### 5.1 Schema definition layer

Developers define content using small helpers. A field is a **runtime descriptor** that carries everything downstream needs. Plain TS types are insufficient because they are erased at runtime; the descriptor must be inspectable.

```ts
interface FieldDescriptor<T = unknown> {
  type: string; // references a registered FieldType by name
  name: string; // key in the content object
  label?: string;
  required?: boolean;
  // type-specific options (validation bounds, relation target, etc.)
  options?: Record<string, unknown>;
}
```

Helpers (illustrative): `field.text()`, `field.richText()`, `field.number()`, `field.date()`, `field.boolean()`, `field.select()`, `field.image()`, `field.relation()`, `field.repeater()`.

A definition emits, from one source:

1. The inferred TypeScript type of a valid content object (via a pure-TS `InferContent<T>` helper; no runtime dependency).
2. A runtime validator (implementation-agnostic — initially hand-rolled per field type behind a seam; swappable for a validation library later).
3. The metadata the admin UI needs to render an editor for it.
4. The information the DB mapping needs to store it.

### 5.2 Field-type registry

The extensibility surface. Each **field type** is registered once and declares how it behaves everywhere:

```ts
interface FieldType<TOptions = unknown, TValue = unknown> {
  name: string;
  // phantom output type for compile-time inference via InferContent<T>
  readonly _output?: TValue;
  // runtime validator (impl-agnostic; hand-rolled initially, swappable later)
  validate(value: unknown, options: TOptions): ValidationResult<TValue>;
  defaultValue(options: TOptions): TValue;
  // admin editor widget (React component) for this field
  editor: React.ComponentType<FieldEditorProps<TValue, TOptions>>;
  // server-side render of a stored value to markup (for themes that render fields directly)
  render?(value: TValue, ctx: RenderContext): unknown;
  // how the value maps to storage (default: lives in the JSON payload)
  storage?: StorageHint;
}
```

Core ships the built-in field types. Theme/plugin developers can `registerFieldType(...)` to add their own. **This registration mechanism is the primary plugin point of the package** — design it deliberately.

### 5.3 Blocks

A block is a named field group plus a render template, registered into a block registry:

```ts
interface BlockDefinition {
  name: string; // e.g. "hero", "featureGrid", "cta"
  label?: string;
  fields: FieldDescriptor[];
  render: BlockTemplate; // see Renderer (§5.8) / DECISION D1
}
```

Blocks are used in two places, with the **same definition**:

- As entries in a **block-mode** post type's block array.
- Embedded inline within **prose** via a Lexical `DecoratorNode` (use this only for inline embeds, not for building whole pages).

### 5.4 Content types, globals, navigation

- `defineType(...)` — a content type (collection). Declares its fields and, for block-mode types, the set of **allowed blocks**. Declares cardinality (`collection` vs `single`).
- `defineGlobal(...)` — a singleton (homepage, site settings). Implemented as a content type with `single` cardinality. Do not special-case it structurally.
- `defineNav(...)` — navigation structure. Also a schema-defined type; treat as data, not hardcoded.

Each type also declares standard metadata fields it participates in: `slug`, `status`, `publishedAt`, `title` (see storage model).

### 5.5 Data storage model

Use a **hybrid** model rather than fully normalizing variable content into columns:

- **Promoted columns** for queryable/sortable/relatable metadata: `id`, `type`, `slug`, `status`, `title`, `authorId`, `publishedAt`, `createdAt`, `updatedAt`.
- **A validated JSON column** (`data`) holding the variable field/block payload. Block-mode content stores its ordered block array here; prose stores its Lexical editor state here.
- Promote an individual field to its own column **only** when a real query needs to filter/sort/relate on it.

Both SQLite and Postgres handle JSON columns; this rides on whichever DB adapter is active. _(See 🔶 DECISION D3 / D5.)_

### 5.6 Database adapter contract

```ts
interface DatabaseAdapter {
  init(): Promise<void>;
  // content CRUD, operating on the hybrid model above
  create(type: string, input: ContentInput): Promise<ContentRecord>;
  findById(type: string, id: string): Promise<ContentRecord | null>;
  findMany(type: string, query: ContentQuery): Promise<ContentRecord[]>;
  update(
    type: string,
    id: string,
    patch: Partial<ContentInput>,
  ): Promise<ContentRecord>;
  delete(type: string, id: string): Promise<void>;
  // migration entrypoints (delegates to drizzle-kit)
  migrate(): Promise<void>;
}
```

Provide `createSqliteAdapter(...)` (default) and `createPostgresAdapter(...)`. Selection is via config/env.

### 5.7 Storage (assets) adapter contract

Introduced when the first media field is needed (likely Phase 4).

```ts
interface StorageAdapter {
  put(key: string, data: Buffer, meta: AssetMeta): Promise<StoredAsset>;
  get(key: string): Promise<Buffer | null>;
  url(key: string): string;
  delete(key: string): Promise<void>;
}
```

Ship `createLocalDiskStorage(...)` for MVP. Cloud adapters are future work — keep the interface clean so they slot in.

### 5.8 Renderer contract

```ts
interface Renderer {
  // resolve a full content record (post + its fields/blocks) to HTML
  renderEntry(
    record: ContentRecord,
    theme: Theme,
    ctx: RenderContext,
  ): Promise<string>;
  // resolve a single block instance to markup using its registered template
  renderBlock(block: BlockInstance, ctx: RenderContext): Promise<unknown>;
}
```

- Prose content is serialized from Lexical editor state via `@lexical/headless`.
- The **same renderer powers both the published site and the preview** — never build a second rendering path, or preview and production will drift.
- A **theme** maps block names / field types / content types to templates. _(See 🔶 DECISION D1 for what a "template" is.)_

### 5.9 Editor model

- **Prose mode:** a Lexical editor bound to a rich-text field; stores Lexical editor-state JSON in the `data` payload.
- **Block mode:** a block-builder UI — add / reorder / remove typed block instances. Each block's fields render from the schema using the field-type registry's editor widgets. Stores an ordered block array in the `data` payload.
- **Form generation:** all editing forms are generated from the schema descriptors via the registry's `editor` components. No hand-built forms per type.

---

## 6. Open decisions (need human confirmation)

Surface each with its recommended default and wait for the human before passing the dependent phase.

- **🔶 D1 — Theme template format.** _Recommended: server-rendered React components_ (a block's `render` is a React component; unifies "block = component" across admin and theme, fully typed, no separate template language). _Alternative:_ a template engine (Eta / Nunjucks) for a lower barrier to theme authors who don't want React. **Confirm before Phase 5.**
- **🔶 D2 — Server framework.** _Recommended: Hono._ _Alternatives:_ Fastify/Express (more conventional), or Next.js (heavier, batteries included, but opinionated). **Confirm in Phase 0.**
- **🔶 D3 — Block storage shape.** _Recommended: single JSON `data` payload per entry_ holding the block array. _Alternative:_ separate block rows joined to the entry (more relational, more migration surface). **Confirm in Phase 2.**
- **🔶 D4 — Admin UI delivery.** _Recommended: SPA served by core at `/admin`._ **Confirm in Phase 3.**
- **🔶 D5 — Table mapping.** _Recommended: a generic `entries` table (promoted columns + JSON) shared across types,_ rather than generating a Drizzle table per content type. **Confirm in Phase 2.**

---

## 7. Build phases

Each phase ends at a review checkpoint. Acceptance criteria are the definition of done.

### Phase 0 — Scaffolding & conventions

Set up the monorepo, TypeScript (strict), lint/format, `packages/core` + `examples/starter`, base scripts, and a `CLAUDE.md` decision log. Resolve **D2**.

- [ ] Repo builds; `examples/starter` boots and serves a placeholder route.
- [ ] `@core` is importable from the example app.
- [ ] `CLAUDE.md` exists with stack + conventions + open decisions.

### Phase 1 — Schema definition layer (the heart)

Implement the field-definition helpers, the field-type registry, the block registry, `defineType/Global/Nav`, the `InferContent<T>` TS inference helper, and a hand-rolled `validate` per built-in field type behind the seam. **No DB yet** — pure in-memory definition + validation.

- [ ] Can define a block-mode type and a prose type in `cms.config.ts`.
- [ ] Inferred content TS types are available to consumers (via `InferContent<T>`).
- [ ] A content object validates (pass/fail) against its type's emitted validator.
- [ ] `registerFieldType` and `registerBlock` work; built-in field types are registered.
- [ ] Unit tests cover validation and inference for each built-in field type.

### Phase 2 — Data layer

Implement the `DatabaseAdapter` interface, the SQLite adapter via `better-sqlite3`, the hybrid storage model, and startup schema initialization. **No migration system** — `CREATE TABLE IF NOT EXISTS` at init is sufficient while there is no content to preserve. Resolve **D3, D5**.

- [ ] Core tables (entries, users, sessions, assets) created on startup via `CREATE TABLE IF NOT EXISTS`.
- [ ] CRUD for entries of a defined type, persisted and validated, on SQLite.
- [ ] A small `queries.ts` exposes typed functions for each operation; raw SQL is parameterized.
- [ ] Unit/integration tests cover CRUD + validation against an in-memory SQLite database.
- [ ] The `DatabaseAdapter` seam is in place so an ORM and/or migration runner can be added later without touching consumers (do not build either now).

### Phase 3 — Auth & admin shell

Single-user session auth (seeded admin), the React+Vite admin app, layout/routing, and schema-driven list views. Resolve **D4**.

- [ ] Admin user can log in / log out; protected routes enforced.
- [ ] Admin lists all content types from the schema and their entries.
- [ ] `role` field exists on the user record (even with one role) for future expansion.

### Phase 4 — Editorial UI (both modes) + media

Implement schema-generated editing forms; the Lexical prose editor; the block-builder UI; and a minimal media field backed by the local-disk storage adapter.

- [ ] Create/edit an article in prose mode (Lexical), stored as editor-state JSON.
- [ ] Create/edit a landing page in block mode: add, reorder, remove blocks; each block's fields render from schema.
- [ ] Upload an image and reference it from a field/block.
- [ ] All stored content validates against its schema on save.

### Phase 5 — Rendering & theming

Implement the renderer, Lexical→markup serialization, the example theme, and public server-rendered routes by slug. Requires **D1**.

- [ ] Published content renders at its URL through the example theme.
- [ ] Blocks render through their registered templates.
- [ ] Prose renders from Lexical state via `@lexical/headless`.

### Phase 6 — Real-time preview

Draft-mode rendering through the **same** renderer; a preview pane (iframe + `postMessage`) that updates live as content is edited; draft vs published distinction.

- [ ] Editing content updates the preview in real time.
- [ ] Preview reads draft data; the public site reads published data.

### Phase 7 — Publishing lifecycle & polish

Draft / published / scheduled states, slug management, basic SEO fields, and a relation field type end-to-end.

- [ ] Status transitions work; scheduled publish surfaces upcoming entries.
- [ ] Slugs are unique per type; changing a slug is handled sanely.
- [ ] A relation field can link entries and render the relationship.

---

## 8. Non-goals (MVP)

Do **not** build these now. Flag if a task drifts toward them.

- Runtime schema-editor UI (schema is code, full stop).
- Multi-user roles/permissions beyond a single admin (leave the `role` hook only).
- Revision history.
- Real-time collaborative editing.
- Internationalization / localization.
- A public/external headless API.
- Cloud storage adapters, CDN, caching layers.
- Multi-site / multi-tenant.

---

## 9. Future-proofing notes (keep these open, don't build)

- **Revisions:** store the schema/version an entry was authored against, so historical content can be interpreted later.
- **Collaboration:** keep prose content in a form compatible with a later Yjs/CRDT layer (Lexical + Yjs is the intended path); the sync server may later be a separate (possibly non-TS) service.
- **Localization:** don't bake single-locale assumptions into the entry shape.
- **External API:** keep the renderer and content engine separable from the HTTP layer so an API can read the same content engine later.
- **Storage/DB:** the adapter interfaces are the seams for adding Postgres-at-scale, cloud asset storage, etc.

---

## 10. Conventions & quality bar

- TypeScript strict; no `any` in core public APIs. Prefer inference from the schema over hand-written content types.
- Public package surface is explicit via `packages/core/src/index.ts`; internal modules are not deep-imported by the example app.
- The schema layer, registry, and DB adapters are tested. Treat their contracts as stable APIs — changing them is a deliberate, reviewed act.
- Validation happens at the content engine boundary (on save and on ingest), not scattered through the UI.
- One rendering path for preview and production.
- Update `CLAUDE.md` whenever a 🔶 decision is resolved or a contract changes.
