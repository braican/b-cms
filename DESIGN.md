# b-cms Design & Requirements

A code-first, coupled CMS published as a TypeScript package. Developers install it, supply a schema and theme, and get a fully server-rendered site with an integrated editorial admin.

---

## Goals

- Single package that serves the admin UI, content API, and public site from one application
- Schema defined entirely in TypeScript — no runtime schema editor, no config files
- Two editorial modes (block-based page building and prose/rich-text) sharing one developer model
- Swappable adapters for database and asset storage
- MVP: single admin user, SQLite by default, live preview

## Non-goals (MVP)

- Runtime schema-editor UI
- Multi-user roles beyond a single admin (hook reserved, not implemented)
- Revision history
- Real-time collaborative editing
- i18n / l10n
- Public/external headless API
- Cloud storage, CDN, caching
- Multi-site / multi-tenant

---

## Architecture

### Topology

One coupled monolith handles all three concerns:

```
┌─────────────────────────────────┐
│           Hono Server           │
├──────────┬──────────┬───────────┤
│ Admin UI │ Content  │  Public   │
│  (SPA)   │  Engine  │  Renderer │
├──────────┴──────────┴───────────┤
│     DatabaseAdapter (SQLite)    │
└─────────────────────────────────┘
```

The admin SPA is served at `/admin`. Public routes are served by slug. There is no separate API server.

### Package boundary

```
packages/core/        ← publishable CMS package
examples/starter/     ← reference app (also the dev harness)
```

The example app imports `@b-cms/core` and never deep-imports internal modules.

---

## Tech Stack

| Concern | Choice | Notes |
|---|---|---|
| Language | TypeScript (strict) | No `any` in public APIs |
| Runtime | Node.js LTS | |
| Monorepo | npm workspaces | No extra tooling |
| HTTP server | Hono + `@hono/node-server` | TS-first, cookie helpers for auth |
| Admin UI | React + Vite | SPA served by core at `/admin` |
| Rich text | Lexical + `@lexical/headless` | Prose editor and server-side render |
| Database | `better-sqlite3` (default) | Raw parameterized SQL via `queries.ts` |
| Auth | Hand-rolled | `node:crypto` scrypt, Hono cookies, sessions table |
| Testing | Vitest | |
| Lint/format | Biome | Replaces ESLint + Prettier |

**Dependency policy:** prefer Node built-ins where they simplify; accept a package when it collapses meaningful work. Dependencies approved one at a time. Do not add a dependency to solve a problem the spec assigns to hand-rolled code (auth, validation seam).

---

## Repository Layout

```
/
├─ packages/
│  └─ core/
│     ├─ src/
│     │  ├─ schema/       # field descriptors, defineType/Block/Global/Nav
│     │  ├─ registry/     # field-type registry, block registry
│     │  ├─ db/           # DatabaseAdapter interface + SQLite adapter
│     │  ├─ storage/      # StorageAdapter interface + local-disk adapter
│     │  ├─ content/      # CRUD, validation, lifecycle
│     │  ├─ render/       # Renderer + Lexical serialization
│     │  ├─ admin/        # React + Vite admin SPA
│     │  ├─ server/       # Hono app, routes, auth middleware
│     │  └─ index.ts      # public entrypoint
│     └─ package.json
├─ examples/
│  └─ starter/
│     ├─ cms.config.ts    # schema: post types, blocks, globals, nav
│     ├─ theme/           # block/post templates
│     └─ package.json
├─ CLAUDE.md              # conventions + decision log
├─ DESIGN.md              # this file
└─ package.json           # npm workspaces root
```

---

## Core Abstractions

### Field Descriptor

The runtime-inspectable atom of the schema. Every field is a descriptor; TypeScript types are derived from it, not written by hand.

```ts
interface FieldDescriptor<T = unknown> {
  type: string;           // registered FieldType name
  name: string;           // key in the content object
  label?: string;
  required?: boolean;
  options?: Record<string, unknown>;  // type-specific bounds, targets, etc.
}
```

Built-in field helpers: `field.text()`, `field.richText()`, `field.number()`, `field.date()`, `field.boolean()`, `field.select()`, `field.image()`, `field.relation()`, `field.repeater()`.

### FieldType Registry

The primary plugin point. Each field type declares behavior for all layers:

```ts
interface FieldType<TOptions, TValue> {
  name: string;
  readonly _output?: TValue;            // phantom type for InferContent<T>
  validate(value: unknown, options: TOptions): ValidationResult<TValue>;
  defaultValue(options: TOptions): TValue;
  editor: React.ComponentType<FieldEditorProps<TValue, TOptions>>;
  render?(value: TValue, ctx: RenderContext): unknown;
  storage?: StorageHint;
}
```

`registerFieldType(ft)` adds a custom type. Core ships all built-in types pre-registered.

### InferContent\<T\>

A pure-TypeScript conditional type that maps a tuple of `FieldDescriptor`s to a content object type. No runtime dependency — erased entirely at compile time. This is how consumers get typed content without writing types by hand.

### Block Definition

```ts
interface BlockDefinition {
  name: string;
  label?: string;
  fields: FieldDescriptor[];
  render: BlockTemplate;    // server-rendered React component (D1)
}
```

Blocks are identical whether used in block-mode pages or as Lexical inline embeds. One definition, two surfaces.

### Content Types

| Helper | Description |
|---|---|
| `defineType(config)` | A content collection. Declares fields and, for block-mode types, allowed blocks. |
| `defineGlobal(config)` | A singleton. Identical to `defineType` with `cardinality: 'single'` — no structural special-casing. |
| `defineNav(config)` | Navigation structure. Treated as typed data, not hardcoded. |

Standard metadata fields available to all types: `id`, `slug`, `status`, `title`, `publishedAt`, `createdAt`, `updatedAt`.

### Data Storage Model

Hybrid: promoted queryable columns + a validated JSON payload column.

| Column | Type | Purpose |
|---|---|---|
| `id` | text PK | UUID |
| `type` | text | content type name |
| `slug` | text | URL-safe identifier |
| `status` | text | `draft` \| `published` \| `scheduled` |
| `title` | text | display title |
| `authorId` | text FK | reference to users table |
| `publishedAt` | integer | Unix timestamp |
| `createdAt` | integer | Unix timestamp |
| `updatedAt` | integer | Unix timestamp |
| `data` | text (JSON) | full field/block payload |

Block-mode entries store an ordered block array in `data`. Prose entries store Lexical editor-state JSON in `data`. A field is promoted to its own column only when a real query requires it.

### DatabaseAdapter

```ts
interface DatabaseAdapter {
  init(): Promise<void>;
  create(type: string, input: ContentInput): Promise<ContentRecord>;
  findById(type: string, id: string): Promise<ContentRecord | null>;
  findMany(type: string, query: ContentQuery): Promise<ContentRecord[]>;
  update(type: string, id: string, patch: Partial<ContentInput>): Promise<ContentRecord>;
  delete(type: string, id: string): Promise<void>;
  migrate(): Promise<void>;
}
```

`createSqliteAdapter(path)` is the default. `createPostgresAdapter(connectionString)` is available. The seam is in place for a future ORM/migration layer; do not add one now.

### StorageAdapter

```ts
interface StorageAdapter {
  put(key: string, data: Buffer, meta: AssetMeta): Promise<StoredAsset>;
  get(key: string): Promise<Buffer | null>;
  url(key: string): string;
  delete(key: string): Promise<void>;
}
```

`createLocalDiskStorage(dir)` ships with MVP. Cloud adapters are future work.

### Renderer

```ts
interface Renderer {
  renderEntry(record: ContentRecord, theme: Theme, ctx: RenderContext): Promise<string>;
  renderBlock(block: BlockInstance, ctx: RenderContext): Promise<unknown>;
}
```

- Prose: Lexical editor state → markup via `@lexical/headless`
- Blocks: dispatch to the block's registered `render` template
- **One rendering path for both preview and production.** No secondary render path.

### Auth

Hand-rolled, no library.

- Password hashing: `node:crypto` `scrypt`
- Sessions: signed cookie via Hono helpers + `sessions` table in SQLite
- Single seeded admin user for MVP
- `role` column on users table reserved for future expansion

---

## Startup Initialization

On `init()`, the SQLite adapter runs `CREATE TABLE IF NOT EXISTS` for four tables:

- `entries` — hybrid content model above
- `users` — `id`, `email`, `passwordHash`, `role`
- `sessions` — `id`, `userId`, `expiresAt`
- `assets` — `id`, `key`, `mimeType`, `size`, `createdAt`

No migration system in MVP. A migration runner can be added later via the `migrate()` entrypoint on `DatabaseAdapter` without touching consumers.

---

## Validation

- Validation happens **at the content engine boundary** (on save and on ingest), not in the UI.
- Each `FieldType` implements `validate(value, options): ValidationResult<TValue>` — initially hand-rolled per field type.
- The seam is a method on `FieldType`; a validation library (e.g. Zod) can replace the implementations without changing consumers.
- Field constraints (min, max, pattern, required, etc.) live as data on the `options` property of the descriptor so any validator can be derived from them.

---

## Editorial Modes

### Block Mode

- UI: block builder — add, reorder, remove typed block instances
- Storage: ordered `BlockInstance[]` in `data` JSON column
- Schema: `defineType` declares `mode: 'block'` and an `allowedBlocks` list

### Prose Mode

- UI: Lexical rich-text editor
- Storage: Lexical editor-state JSON in `data` column
- Schema: `defineType` declares `mode: 'prose'`

Both modes use the same field-type registry for field-level widgets within blocks/forms.

---

## Open Decisions

| ID | Decision | Recommended default | Required by |
|---|---|---|---|
| D1 | Theme template format | Server-rendered React components | Phase 5 |
| D3 | Block storage shape | Single JSON `data` payload | Phase 2 |
| D4 | Admin UI delivery | SPA served at `/admin` by core | Phase 3 |
| D5 | Table mapping | Generic `entries` table (promoted cols + JSON) | Phase 2 |

D2 (server framework) is resolved: **Hono**.

---

## Build Phases

### Phase 0 — Scaffolding ✓ (in progress)
Monorepo, TypeScript strict, Biome, `packages/core`, `examples/starter`, `CLAUDE.md`.

### Phase 1 — Schema definition layer
Field descriptors, field-type registry, block registry, `defineType/Global/Nav`, `InferContent<T>`, hand-rolled field validators. No DB. Unit tests required.

### Phase 2 — Data layer
`DatabaseAdapter` interface, SQLite adapter, hybrid storage model, startup init. Resolve D3, D5. Integration tests against in-memory SQLite required.

### Phase 3 — Auth & admin shell
Session auth, React+Vite admin SPA, schema-driven list views. Resolve D4.

### Phase 4 — Editorial UI + media
Schema-generated forms, Lexical prose editor, block-builder UI, media field + local-disk storage adapter.

### Phase 5 — Rendering & theming
Renderer, Lexical→markup, example theme, public routes by slug. Resolve D1.

### Phase 6 — Real-time preview
Draft-mode rendering via the same renderer, preview iframe with `postMessage`, draft vs published distinction.

### Phase 7 — Publishing lifecycle & polish
Status transitions, scheduled publish, slug management, SEO fields, relation field end-to-end.

---

## Quality Bar

- TypeScript strict everywhere; no `any` in `packages/core` public APIs
- Schema layer, registry, and DB adapters have unit/integration tests — treat their contracts as stable APIs
- Validation at the content engine boundary only
- One render path (preview = production)
- Public surface of `packages/core` is explicit via `src/index.ts`; no deep imports from consumers
- `CLAUDE.md` updated whenever a 🔶 decision is resolved or a contract changes
