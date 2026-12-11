# Phase 1 Specification: Foundation, Schemas, Vault Storage & Deterministic Rendering

This specification covers **Phase 1** of **tlcv** (*`tl;cv`*) from [implementation_phases.md](../implementation_phases.md), implementing the open-source repository foundation, core Zod schemas, local file-backed vault storage (supporting a separate private Git repo for personal career data), and the deterministic HTML/PDF rendering pipeline with a live-reloading template preview workflow.

---

## 1. Objectives & Done Criteria

By the end of Phase 1:
1. A single-package TypeScript project runs locally via `pnpm dev` with Biome linting/formatting and Vitest passing.
2. All core data schemas (`cv.json`, `career/` vault files, `rulesets/*.yaml`, and `outputs/*`) are defined in Zod and tested.
3. The `VaultStore` port and `LocalFsVaultStore` adapter read/write `./data/` (with `./data.example/` committed as seed/test data and `./data/` gitignored).
4. The baseline `generic` CV template renders `cv.json` deterministically via React `renderToStaticMarkup` + co-located CSS, supporting all built-in sections, clarifiers, `customSections[]`, and `sectionOrder`.
5. `PlaywrightPdfRenderer` + `pdf-lib` produces a pixel-identical PDF and reports exact `pageCount`.
6. A local dev template preview route hot-reloads via Vite HMR when editing template `.tsx` or `.css` files, and can trigger live PDF export + page-count inspection.

---

## 2. Repository Structure & Tooling

### 2.1 Directory Layout

```text
tlcv/
├── data/                           # Gitignored local personal vault (separate private Git repo)
├── data.example/                   # Committed fictional sample vault (Samantha Example)
│   ├── career/
│   │   ├── profile.yaml
│   │   ├── roles/
│   │   │   ├── 2021-example-widgets.md
│   │   │   └── 2015-pretend-media.md
│   │   └── entries/
│   │       ├── widget-migration.md
│   │       └── multi-region-failure.md
│   ├── rulesets/
│   │   └── principal-2p.yaml
│   └── outputs/
│       └── sample-full/
│           ├── cv.json
│           ├── request.md
│           └── meta.yaml
├── docs/
│   ├── project/                    # Project definition, tech stack, reference template
│   └── initial_implementation/     # Phase plan & phase_1/ artefacts
├── src/
│   ├── shared/
│   │   ├── schemas/
│   │   │   ├── common.ts           # PartialDate, Link, etc.
│   │   │   ├── cv.ts               # CvDocument & CustomSection discriminated union
│   │   │   ├── vault.ts            # Profile, RoleFrontmatter, EntryFrontmatter
│   │   │   ├── ruleset.ts          # Ruleset schema
│   │   │   └── output.ts           # Saved CV metadata schema
│   │   └── dates.ts                # Deterministic PartialDate formatting & sorting
│   ├── core/
│   │   ├── ports/
│   │   │   ├── vault-store.ts      # VaultStore interface
│   │   │   └── pdf-renderer.ts     # PdfRenderer interface
│   │   ├── vault/
│   │   │   ├── frontmatter.ts      # Pure-JS YAML frontmatter parse/serialize
│   │   │   └── repository.ts       # Typed VaultRepository over VaultStore
│   │   └── templates/
│   │       ├── types.ts            # CvTemplate interface
│   │       ├── order.ts            # Deterministic sectionOrder resolver
│   │       ├── render.ts           # renderCvToHtml(cv, templateId, opts)
│   │       ├── index.ts            # Template registry
│   │       └── generic/
│   │           ├── GenericTemplate.tsx
│   │           └── generic.css
│   ├── adapters/
│   │   ├── local-fs-vault-store.ts
│   │   └── playwright-pdf-renderer.ts
│   ├── api/
│   │   └── app.ts                  # Hono app factory createApp(deps)
│   ├── entry/
│   │   └── local.ts                # Local Node server entry point
│   └── web/
│       ├── index.html
│       ├── main.tsx
│       ├── App.tsx
│       └── pages/
│           └── TemplatePreviewPage.tsx
├── tests/                          # Vitest unit & integration tests
├── biome.json
├── package.json
├── tsconfig.json
├── vite.config.ts
└── wrangler.toml                   # Minimal Workers config skeleton for Phase 6
```

### 2.2 Tooling & Scripts
- **Runtime / Package Manager**: Node.js LTS + `pnpm`.
- **Linting & Formatting**: `biome.json` configured for TypeScript + JSX (`pnpm check` runs `biome check` and `tsc --noEmit`).
- **Testing**: `vitest` (`pnpm test`).
- **Local Dev**: `pnpm dev` starts both the Hono local API server (default port `3001`, reading `DATA_DIR` which defaults to `./data` if present, otherwise `./data.example`—allowing users to either clone their private career vault repo into `./data/` or point `DATA_DIR` to a sibling checkout) and the Vite dev server (default port `5173`, proxying `/api/*` to `http://localhost:3001`).
- **Seed Script**: `pnpm seed` copies `./data.example/` into `./data/` (refusing to overwrite an existing `./data/` unless `--force` is passed) to bootstrap a new private career vault.
- **Open-Source Repo Hygiene**: `package.json` uses `"name": "tlcv"`, and `.gitignore` strictly excludes `data/`, `.env`, build artifacts, and local Playwright/cache files so personal career data and API keys are never committed to the public `tlcv` repo.

---

## 3. Core Schemas (`src/shared/schemas/`)

### 3.1 Partial Dates (`common.ts` & `dates.ts`)
- **`PartialDateSchema`**: string matching `/^\d{4}(-(0[1-9]|1[0-2]))?$/` (`"2021-03"` or `"2015"`).
- **`formatPartialDate(date, style?)`**: deterministic formatter (e.g. `"2021-03"` → `"Mar 2021"`, `"2015"` → `"2015"`).
- **`formatDateRange(start, end?)`**: formats `"2021-03"` + `undefined` → `"Mar 2021 – Present"`.

### 3.2 Structured CV Document (`cv.ts`)
Matches [cv_template_example.html](../../project/cv_template_example.html) exactly:

- **`header`** *(Required)*:
  - `fullName: string` *(Req)*
  - `headline?: string` *(Opt)*
  - `contact`: `{ email: string (Req), phone?: string, location?: string, links?: { label: string, url: string }[] }`
  - `note?: string` *(Opt — work auth / availability / engagement types)*
- **`summary`** *(Optional)*:
  - `text?: string`
  - `highlights?: string[]`
- **`skills`** *(Optional)*:
  - `groups: { category: string (Req), items: string[] (Req, min 1) }[]`
- **`experience`** *(Required, min 1)*:
  - `title: string` *(Req)*
  - `company: string` *(Req)*
  - `startDate: PartialDate` *(Req)*
  - `endDate?: PartialDate` *(Opt — omitted means Present)*
  - `dateNote?: string` *(Opt — e.g. `"2021–2022 contract, 2022–present perm"`)*
  - `location?: string` *(Opt)*
  - `companyContext?: string` *(Opt)*
  - `note?: string` *(Opt — role clarifier/correction)*
  - `summary?: string` *(Opt)*
  - `achievements: string[]` *(Req, min 1)*
  - `technologies?: string[]` *(Opt)*
- **`earlierCareer`** *(Optional)*:
  - `intro?: string`
  - `roles: { title: string (Req), company: string (Req), dateRange: string (Req), note?: string }[]`
- **`projects`** *(Optional)*:
  - `{ name: string (Req), role?: string, dateRange?: string, description: string (Req), url?: string, highlights?: string[], note?: string }[]`
- **`education`** *(Optional)*:
  - `{ degree: string (Req), institution: string (Req), dateRange?: string, details?: string }[]`
- **`certifications`** *(Optional)*:
  - `{ name: string (Req), issuer?: string, date?: string, note?: string }[]`
- **`customSections`** *(Optional)* — array of `z.discriminatedUnion("kind", [...])`:
  - Shared fields: `id: string` *(Req, slug matching `/^[a-z0-9-]+$/`, unique across `customSections`)*, `heading: string` *(Req)*, `intro?: string` *(Opt)*.
  - `kind: "prose"`: `pullQuote?: string`, `body: string` *(Req)*.
  - `kind: "keyValue"`: `entries: { label: string (Req), value: string (Req) }[]` *(Req, min 1)*.
  - `kind: "cards"`: `entries: { title: string (Req), badge?: string, url?: string, summary: string (Req), takeawayLabel?: string, takeaway?: string }[]` *(Req, min 1)*.
  - `kind: "list"`: `items: string[]` *(Req, min 1)*.
- **`sectionOrder`** *(Optional)*: `string[]`
  - Built-in keys: `"summary" | "skills" | "experience" | "earlierCareer" | "projects" | "education" | "certifications"`.
  - Custom section keys: `"custom:<id>"`.
- **`footerNote`** *(Optional)*: `string`.

### 3.3 Career Vault Schemas (`vault.ts`)
- **`profile.yaml`** (`ProfileSchema`):
  - `fullName`, `email`, `phone?`, `location?`, `links?`, `note?`, `education?`, `certifications?`, `skills?` (reusing the CV sub-schemas).
- **`roles/*.md`** (`RoleFrontmatterSchema`):
  - Canonical `id` is derived from the filename slug (`career/roles/2021-example-widgets.md` → `"2021-example-widgets"`).
  - Frontmatter: `company` *(Req)*, `title` *(Req)*, `startDate: PartialDate` *(Req)*, `endDate?: PartialDate`, `dateNote?`, `location?`, `companyContext?`, `note?`, `skills?: string[]`, `tags?: string[]`.
  - Body: free-form Markdown (achievements, context, notes).
- **`entries/*.md`** (`EntryFrontmatterSchema`):
  - Canonical `id` is derived from the filename slug (`career/entries/widget-migration.md` → `"widget-migration"`).
  - Frontmatter: `title` *(Req)*, `kind?: "anecdote" | "project" | "achievement" | "skill-cluster" | "artifact" | "failure" | "side-quest" | "note"`, `roleIds?: string[]`, `dateFuzzy?: string` *(free-form fuzzy date allowed)*, `tags?: string[]`, `url?: string`, `needsRefinement?: boolean` (default `false`).
  - Body: free-form Markdown.

### 3.4 Ruleset & Output Schemas (`ruleset.ts`, `output.ts`)
- **`rulesets/*.yaml`** (`RulesetSchema`):
  - `id` derived from filename slug.
  - `name: string`, `description?: string`, `template: string` (default `"generic"`), `defaultSectionOrder?: string[]`, `directives: string`, `deterministicRules: { maxPages?: number, requiredSections?: string[], strictDateFidelity?: boolean }`, `fuzzyRules?: { id: string, description: string, criterion: string }[]`.
- **`outputs/<slug>/meta.yaml`** (`OutputMetaSchema`):
  - `title: string`, `rulesetId: string`, `templateId: string`, `createdAt: string`, `updatedAt: string`, `notes?: string`.

---

## 4. Ports, Frontmatter & Local Adapters

### 4.1 `VaultStore` & `LocalFsVaultStore`
```ts
export interface VaultStore {
  list(prefix: string): Promise<string[]>;
  read(path: string): Promise<string | null>;
  write(path: string, content: string): Promise<void>;
  delete(path: string): Promise<void>;
}
```
- All paths are logical POSIX-style relative paths (e.g. `career/roles/2021-example-widgets.md`).
- `LocalFsVaultStore` resolves paths against `rootDir`, strictly rejects `..` traversal or absolute paths, returns `null` on `ENOENT` for `read`, recursively lists files under `prefix` sorted lexicographically, and creates parent directories automatically on `write`.

### 4.2 Pure-JS Frontmatter Parser (`frontmatter.ts`)
- Splits `---` YAML frontmatter blocks from Markdown bodies using the pure-JS `yaml` package (zero Node-native dependencies, Cloudflare Workers–compatible).
- `parseMarkdownWithFrontmatter<T>(raw, schema)` validates frontmatter with Zod and returns `{ data, body }`.
- `serializeMarkdownWithFrontmatter(data, body)` produces clean, stable, human-editable Markdown files.

### 4.3 `VaultRepository` (`repository.ts`)
- Wraps `VaultStore` to load/save typed `Profile`, `Role[]`, `Entry[]`, `Ruleset[]`, and `Output` records.
- Validation is resilient: if a hand-edited file has invalid frontmatter, `loadVaultSummary()` reports structured per-file validation errors rather than crashing the whole app.

### 4.4 `PdfRenderer` & `PlaywrightPdfRenderer`
```ts
export interface PdfRenderResult {
  pdf: Uint8Array;
  pageCount: number;
}

export interface PdfRenderer {
  renderHtmlToPdf(html: string): Promise<PdfRenderResult>;
}
```
- `PlaywrightPdfRenderer` lazily initializes a single headless Chromium browser instance (closing cleanly on process exit), creates a fresh page per render, calls `page.setContent(html, { waitUntil: "networkidle" })`, prints with `{ format: "A4", printBackground: true, preferCSSPageSize: true }`, and loads the PDF bytes with `pdf-lib` (`PDFDocument.load(pdf).getPageCount()`) to return the exact `pageCount`.

---

## 5. Deterministic Rendering Pipeline & Live Template Preview

### 5.1 Section Ordering (`order.ts`)
- `DEFAULT_SECTION_ORDER`: `["summary", "skills", "experience", "earlierCareer", "projects", "education", "certifications"]`, followed by any `customSections` in array order.
- `resolveSectionOrder(cv: CvDocument): SectionDescriptor[]`:
  1. Iterates `cv.sectionOrder` (if provided), emitting matching populated built-in or `"custom:<id>"` sections and ignoring duplicates or unpopulated keys.
  2. Appends any populated sections not mentioned in `cv.sectionOrder` in default order.

### 5.2 Template Registry & `generic` Template
- Each template lives in `src/core/templates/<id>/` with a React component (`Template.tsx`) and co-located `styles.css`.
- `renderCvToHtml(cv, templateId, { showSchema? })`:
  - Renders `<Template cv={cv} showSchema={showSchema} />` via `react-dom/server` `renderToStaticMarkup`.
  - Wraps it in a complete `<!DOCTYPE html>` document containing the template's self-contained CSS string.
  - Pure and deterministic: identical inputs always produce byte-identical HTML.
- Note on raw CSS loading: `generic.css` is imported via `?raw` in Vite/Vitest (and supported by Wrangler/esbuild for Workers); for the local Node server (`tsx`), a tiny loader or `vite` SSR/build ensures the exact same CSS string is bundled cleanly.

### 5.3 Local Live-Reloading Template Preview (`TemplatePreviewPage.tsx`)
- Accessible at `/` (default route during Phase 1) via `pnpm dev`.
- Loads `data.example/outputs/sample-full/cv.json` (or any saved output via `/api/outputs/:slug`).
- Renders the template component **directly in the browser** via `renderToStaticMarkup` into an isolated `<iframe srcDoc={html} />`, so editing `GenericTemplate.tsx` or `generic.css` triggers **instant Vite HMR reload** in the preview.
- Toolbar controls:
  - Template selector (reads from template registry; starts with `generic`)
  - Toggle: **Show Schema Annotations** (on/off)
  - Button: **Generate PDF & Check Page Count** (calls `POST /api/render/pdf`, displays exact `X-Page-Count`, and offers PDF download)

---

## 6. Minimal Phase 1 Hono API (`src/api/app.ts`)

`createApp({ vaultRepo, pdfRenderer })` exposes:
- `GET /api/health` → `{ ok: true, dataDir }`
- `GET /api/vault/summary` → `{ hasProfile, roleCount, entryCount, rulesetCount, outputSlugs, warnings[] }`
- `GET /api/outputs/:slug` → `{ cv, meta, request }`
- `POST /api/render/html` → body `{ cv, templateId?, showSchema? }` → validates `cv` with Zod, returns `text/html`
- `POST /api/render/pdf` → body `{ cv, templateId? }` → validates `cv`, renders HTML → PDF, returns `application/pdf` with header `X-Page-Count: <n>`

---

## 7. Verification & Test Plan

1. **Schema Tests (`tests/schemas.test.ts`)**:
   - Valid/invalid `PartialDate` values and deterministic date formatting.
   - Full `CvDocument` parsing (matching `sample-full/cv.json`), `customSections` discriminated union validation, duplicate custom `id` rejection.
   - `RoleFrontmatter`, `EntryFrontmatter` (including fuzzy dates & `needsRefinement`), `Ruleset`, and `Profile` validation.
2. **Vault & Frontmatter Tests (`tests/vault.test.ts`)**:
   - Frontmatter parse/serialize round-trip preserving Markdown body and YAML fields.
   - `LocalFsVaultStore` CRUD, recursive `list`, and path-traversal rejection (`../outside`).
   - `VaultRepository` loading `data.example/` cleanly and surfacing structured warnings for an intentionally malformed file.
3. **Renderer & Ordering Tests (`tests/renderer.test.ts`)**:
   - `resolveSectionOrder` with explicit order, omitted order, interleaved `custom:<id>`, duplicate keys, and unpopulated sections.
   - `renderCvToHtml` determinism check (two calls produce identical HTML) and presence of all sections, clarifiers, and `customSections` kinds.
4. **PDF Integration Test (`tests/pdf.test.ts`)**:
   - Renders `sample-full/cv.json` via `PlaywrightPdfRenderer`, asserts valid PDF header (`%PDF-`) and `pageCount >= 1` via `pdf-lib`.
5. **Manual Smoke Check**:
   - Run `pnpm check`, `pnpm test`, and `pnpm dev`.
   - Confirm editing `generic.css` live-reloads the iframe preview immediately, and "Generate PDF" downloads a matching PDF with accurate page count.
