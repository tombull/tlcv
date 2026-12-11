# Phase 1 Implementation Summary & Handoff Notes

This document summarizes what was delivered in **Phase 1** of **tlcv** (*`tl;cv`*) against [phase_1_spec.md](./phase_1_spec.md), records key architectural and tooling decisions made along the way, and provides concrete handoff notes for **Phases 2–6**.

---

## 1. Overview & Status

**Status**: Complete and verified (`pnpm check`, `pnpm test`, `pnpm build`, and live API + Vite dev smoke checks all passing).

In addition to all Phase 1 done criteria, two follow-up improvements were completed on `main`:
- Replaced the initial sample persona with an unmistakably fictional persona (**Samantha Example** — `Example Widget Corp`, `Pretend Broadcasting Labs`, `University of Exampletown`, etc.) across `data.example/`, `docs/`, and `tests/`.
- Added **4 additional conservative CV styles** (`classic-serif`, `executive-navy`, `swiss-grid`, `editorial-slate`) alongside `generic`, establishing multi-template infrastructure ahead of Phase 5.

### Commit History
| Commit | Summary |
| :--- | :--- |
| `405e1c3` | Scaffold project tooling, configs, and dependencies |
| `d9c4493` | Add core Zod schemas, deterministic date utilities, sample vault, and seed script |
| `1ed10f2` | Implement vault/PDF ports, pure-JS frontmatter parser, `VaultRepository`, and `LocalFsVaultStore` |
| `9c81641` | Add deterministic CV renderer, `generic` template, and `PlaywrightPdfRenderer` |
| `ec0b431` | Add Hono API, local server entry with `?raw` CSS hook, and live template preview UI |
| `f49c655` | Replace sample persona with obviously fictional Samantha Example data |
| `0171bed` | Add 4 conservative CV styles (`classic-serif`, `executive-navy`, `swiss-grid`, `editorial-slate`) |

---

## 2. Completed Deliverables

### 2.1 Project Scaffolding & Tooling
- **Manifest & Scripts**: `package.json` (`"name": "tlcv"`, `"type": "module"`) with `dev`, `dev:api`, `dev:web`, `build`, `check`, `format`, `test`, `test:watch`, and `seed`.
- **Toolchain Versions**: Node.js `v26.15.0`, pnpm `12.29.0`, TypeScript `7.0.2`, Zod `4.6.7`, Biome `2.6.10`, Vite `8.4.2`, React `19.3.1`, Tailwind CSS `4.3.5` (`@tailwindcss/vite`), Hono `5.0.1` (`@hono/node-server`), Vitest `5.1.2`, Playwright `1.65.2`, `pdf-lib`, `yaml`.
- **Configs**: `tsconfig.json` (`strict: true`, `noUncheckedIndexedAccess: true`), `biome.json`, `vite.config.ts`, `vitest.config.ts`, `wrangler.toml` (Phase 6 skeleton), `.env.example`, `pnpm-workspace.yaml`, `src/vite-env.d.ts`.
- **Seed Script**: `scripts/seed.ts` copies `./data.example/` into `./data/` (refusing to overwrite an existing `./data/` unless `--force` is passed).

### 2.2 Core Schemas, Deterministic Dates & Sample Vault
- `src/shared/schemas/common.ts` — `PartialDateSchema` (`YYYY` or `YYYY-MM`), `SlugSchema`, `LinkSchema`, `SkillGroupSchema`, `EducationItemSchema`, `CertificationItemSchema`.
- `src/shared/dates.ts` — `formatPartialDate`, `formatDateRange` (using en-dash `–`), `comparePartialDates`, `comparePartialDatesDesc` backed by a static `MONTH_NAMES` array (zero `Date` or locale-dependent `Intl`).
- `src/shared/schemas/cv.ts` — `CvDocumentSchema` covering `header`, `summary`, `skills`, `experience`, `earlierCareer`, `projects`, `education`, `certifications`, `customSections` (`prose`, `keyValue`, `cards`, `list` discriminated union with `.superRefine()` rejecting duplicate custom `id`s), `sectionOrder`, and `footerNote`.
- `src/shared/schemas/vault.ts` — `ProfileSchema`, `RoleFrontmatterSchema` + `RoleRecord`, `EntryKindSchema`, `EntryFrontmatterSchema` (`needsRefinement` defaulting to `false`, free-form `dateFuzzy`) + `EntryRecord`.
- `src/shared/schemas/ruleset.ts` — `RulesetSchema` (`template` default `"generic"`, `deterministicRules`, `fuzzyRules`) + `RulesetRecord`.
- `src/shared/schemas/output.ts` — `OutputMetaSchema` + `SavedOutput`.
- `src/shared/schemas/index.ts` — Barrel exports for all schemas and inferred TypeScript types.
- `data.example/` — Committed fictional sample vault for **Samantha Example**:
  - `career/profile.yaml`
  - `career/roles/2021-example-widgets.md`, `career/roles/2015-pretend-media.md`
  - `career/entries/widget-migration.md`, `career/entries/multi-region-failure.md` (with `dateFuzzy: "Around 2018"` and `needsRefinement: true`)
  - `rulesets/principal-2p.yaml`
  - `outputs/sample-full/{cv.json,meta.yaml,request.md}` (exercising every built-in section, clarifier, all 4 custom section kinds across 6 custom sections, `sectionOrder`, and `footerNote`)

### 2.3 Ports, Frontmatter, Repository & Local FS Storage
- `src/core/ports/vault-store.ts` — Runtime-agnostic `VaultStore` interface (`list`, `read`, `write`, `delete`).
- `src/core/ports/pdf-renderer.ts` — Runtime-agnostic `PdfRenderer` interface and `PdfRenderResult` (`{ pdf: Uint8Array; pageCount: number }`).
- `src/core/vault/frontmatter.ts` — Pure-JS YAML frontmatter `parseMarkdownWithFrontmatter` and `serializeMarkdownWithFrontmatter` using `yaml` + Zod, handling LF/CRLF cleanly and omitting `undefined` keys.
- `src/core/vault/repository.ts` — `VaultRepository` over `VaultStore` with typed CRUD for `Profile`, `Role`, `Entry`, `Ruleset`, and `SavedOutput`, plus resilient `loadVaultSummary()` that surfaces per-file structured `VaultWarning`s instead of crashing on malformed hand-edited files.
- `src/adapters/local-fs-vault-store.ts` — `LocalFsVaultStore` over `node:fs/promises` with strict POSIX relative-path validation (rejecting `..`/`.` segments, absolute paths, Windows drive letters, backslashes, null bytes, and root escapes), `null` on `ENOENT`, automatic parent `mkdir` on `write`, `ENOENT`-safe `delete`, and deterministic lexicographically sorted recursive `list`.

### 2.4 Deterministic CV Rendering Pipeline & Playwright PDF Adapter
- `src/core/templates/types.ts` — `CvTemplate`, `CvTemplateProps`, `RenderOptions`, `SectionDescriptor`.
- `src/core/templates/order.ts` — `DEFAULT_SECTION_ORDER`, `isSectionPopulated`, and deterministic `resolveSectionOrder`.
- `src/core/templates/generic/GenericTemplate.tsx` — Pure React component rendering all built-in sections, clarifiers, all 4 `customSections` kinds, `sectionOrder`, `footerNote`, and conditional schema inspection annotations. Includes `.cv-header-identity` and `.cv-section-body` semantic wrappers so both single-column and two-column styles share one schema-complete component.
- `src/core/templates/schema-overlay.css` — Shared schema inspection overlay styles (`body.show-schema`, `.schema-order-box`, `.tag-req`, `.tag-opt`) and `@media print` cleanup rules automatically appended by `render.ts`.
- `src/core/templates/render.ts` — Pure deterministic `renderCvToHtml(cv, templateId, opts)` using `renderToStaticMarkup` from `"react-dom/server"`.
- `src/core/templates/index.ts` — Registry (`listTemplates()`, `getTemplate(id)`) with **5 conservative, offline-safe, print-ready templates**:
  1. `generic` (*Generic*) — Neutral system sans-serif single-column baseline.
  2. `classic-serif` (*Classic Serif*) — Centered editorial serif (`Georgia`/`Palatino`), double-rule header, small-caps section titles, warm charcoal/stone palette.
  3. `executive-navy` (*Executive Navy*) — Compact corporate sans-serif, deep navy top accent bar, tinted two-column header band, left-barred navy section headings.
  4. `swiss-grid` (*Swiss Grid*) — International Typographic Style (`Helvetica Neue` + monospace tabular dates/badges), monochrome hairlines, asymmetric header, and print-safe two-column left-rail section grid (`35mm 1fr`).
  5. `editorial-slate` (*Editorial Slate*) — `Georgia` serif headings paired with humanist sans body, muted slate-teal accents, title-case section headings, and subtle vertical role guide rails.
- `src/adapters/playwright-pdf-renderer.ts` — `PlaywrightPdfRenderer` lazily managing a single memoized headless Chromium instance (with `close()` cleanup), printing A4 PDFs (`printBackground: true`, `preferCSSPageSize: true`), and inspecting exact `pageCount` via `pdf-lib`.

### 2.5 Hono API, Local Server & Live Template Preview UI
- `src/api/app.ts` — `createApp({ vaultRepo, pdfRenderer, dataDir })` exposing:
  - `GET /api/health`
  - `GET /api/vault/summary`
  - `GET /api/outputs/:slug`
  - `POST /api/render/html`
  - `POST /api/render/pdf` (returns `application/pdf` with `X-Page-Count` and `Access-Control-Expose-Headers: X-Page-Count`)
- `src/entry/register-raw-loader.ts` — Node ESM loader hook (`node:module` `registerHooks`) enabling `?raw` CSS imports under `tsx`.
- `src/entry/local.ts` — Local Node server bound to `127.0.0.1` (default port `3001`), optional `.env` loading via `process.loadEnvFile()`, `DATA_DIR` resolution (`process.env.DATA_DIR` → `./data` if present → `./data.example`), and graceful `SIGINT`/`SIGTERM` shutdown.
- `src/web/` — React + Vite + Tailwind v4 frontend (`index.html`, `index.css`, `main.tsx`, `App.tsx`, `pages/TemplatePreviewPage.tsx`) rendering `renderCvToHtml` directly in the browser into `<iframe srcDoc={previewHtml} />` for instant Vite HMR when editing templates/CSS, with output selector, template selector, schema annotations toggle, and live PDF export + page-count inspection + download.

### 2.6 Verification & Test Coverage
- `tests/schemas.test.ts` (14 tests) — Partial dates, deterministic formatting/sorting, `sample-full/cv.json`, custom section discriminated union & duplicate ID rejection, vault/ruleset/output schemas.
- `tests/vault.test.ts` (8 tests) — Frontmatter round-trip & CRLF/error cases, `LocalFsVaultStore` CRUD/list/traversal protection, `VaultRepository` on `data.example/` and malformed-file warning resilience.
- `tests/renderer.test.ts` (13 tests) — `resolveSectionOrder`, all 5 templates in registry, byte-identical determinism across all templates, sections/clarifiers/custom sections, `showSchema` toggle, title HTML escaping.
- `tests/api.test.ts` (5 tests) — All 5 Hono endpoints (happy paths + 400/404 validation paths).
- `tests/pdf.test.ts` (1 test) — Real Playwright + `pdf-lib` PDF generation and page-count verification across all 5 templates.
- **Total**: 5 test files, **41/41 tests passing**, `pnpm check` (54 files, 0 errors/warnings), `pnpm build` green.

---

## 3. Key Technical Decisions & Conventions

1. **Raw CSS Loading Across All Runtimes**:
   - Templates import CSS via `?raw` (e.g., `import genericCss from "./generic.css?raw"`).
   - **Vite**: Native support with instant HMR.
   - **Vitest**: Requires `test: { css: true }` in `vitest.config.ts` so Vitest resolves `?raw` CSS instead of stubbing it to `""`.
   - **Local Node (`tsx`)**: Uses `tsx watch --import ./src/entry/register-raw-loader.ts src/entry/local.ts`, powered by Node 26's synchronous `module.registerHooks`.
2. **Separate `vitest.config.ts` at Repo Root**:
   - `vite.config.ts` sets `root: "src/web"` because `index.html` lives under `src/web/`. Keeping `vitest.config.ts` separate prevents Vitest from inheriting `root: "src/web"` and missing `tests/**/*.test.ts`.
3. **Browser- & Workers-Compatible SSR Import**:
   - `src/core/templates/render.ts` imports `{ renderToStaticMarkup } from "react-dom/server"` (never `"react-dom/server.node"`), allowing identical execution in Vite browser HMR, Node, and Cloudflare Workers.
4. **Shared Semantic DOM + Shared Schema Overlay**:
   - New CSS-driven templates can reuse `GenericTemplate` directly (leveraging `.cv-header-identity` and `.cv-section-body`) and automatically inherit `schema-overlay.css` via `render.ts` without duplicating schema markup or print-cleanup rules.
5. **Strict Biome v2 & Zod v4 Hygiene**:
   - Biome v2.6 checks CSS as well as TS/TSX/JSON, including `lint/style/noDescendingSpecificity` — keep more specific selectors (e.g. `.cv-header .cv-clarifier`) below base selectors (`.cv-clarifier`).
   - Zod v4 (`4.6.7`) is installed; verify compatibility with any third-party packages added in Phase 2+ (especially the Vercel AI SDK).
6. **Personal Vault Isolation**:
   - `data/` and `.env` are gitignored. Never commit personal career files; keep all committed examples under `data.example/` using obviously fictional data.

---

## 4. Handoff Notes for Later Phases

### Phase 2: Career Vault UI & LLM-Assisted Intake
- **Storage Ready**: `VaultRepository` already implements full typed CRUD for `Profile`, `Role`, `Entry`, `Ruleset`, and `SavedOutput`, plus `loadVaultSummary()` with non-fatal per-file warnings. Phase 2 only needs to expose these methods via new Hono routes in `src/api/app.ts` (e.g., `/api/vault/profile`, `/api/vault/roles`, `/api/vault/entries`).
- **Refinement Surfacing**: `EntryFrontmatterSchema` already includes `needsRefinement` (default `false`) and `dateFuzzy` (free-form string), and `data.example/career/entries/multi-region-failure.md` is seeded with `needsRefinement: true` to test the UI badge/filter immediately.
- **LLM Layer (`src/core/llm/`)**: Add the Vercel AI SDK (`ai`) + provider packages and per-role model config (`intake`, `draft`, `judge`). **Check Vercel AI SDK's Zod v4 compatibility** when installing (confirm whether the latest `ai` release supports `zod@4.6.x` natively for `generateObject` / structured outputs).
- **Frontend Navigation**: `src/web/App.tsx` currently renders `<TemplatePreviewPage />` directly. Introduce lightweight navigation/tabs (e.g., Vault Browser, Intake / Brain-Dump, Interviewer, Template Preview) while keeping `/` or a dedicated tab pointing to the template preview.
- **Env Config**: Extend `.env.example` with provider API keys and per-role model variables; `src/entry/local.ts` already calls `process.loadEnvFile()` when `.env` exists.

### Phase 3: Rulesets, CV Drafting & Automated Refinement Loop
- **Schemas & Data Ready**: `RulesetSchema` (`deterministicRules.maxPages`, `requiredSections`, `strictDateFidelity`, `fuzzyRules`) and `data.example/rulesets/principal-2p.yaml` are already validated and loaded by `VaultRepository`.
- **Deterministic Checkers**: Plug directly into existing Phase 1 primitives:
  - Schema check: `CvDocumentSchema.safeParse(...)`
  - Page-count check: `renderCvToHtml(cv, ruleset.template)` → `pdfRenderer.renderHtmlToPdf(html)` → compare `pageCount` against `ruleset.deterministicRules.maxPages`
  - Required sections check: `isSectionPopulated(cv, key)` / `resolveSectionOrder(cv)`
  - Factual fidelity check: compare `cv.experience` dates/companies/titles against `vaultRepo.listRoles()`
- **Keep `src/core/engine/` Runtime-Agnostic**: Accept `VaultRepository`, `PdfRenderer`, and the LLM port via dependency injection so Phase 6 Workers deployment requires zero core changes.

### Phase 4: Human-in-the-Loop CV Studio, Direct Editing & Output Persistence
- **Live Preview Reuse**: `TemplatePreviewPage.tsx` already demonstrates fast synchronous browser rendering via `renderCvToHtml` into `<iframe srcDoc={html} />`. Evolve this into the split-pane CV Studio with live direct editing on `cv.json` and instant deterministic re-checks.
- **Output Persistence**: `VaultRepository.saveOutput(slug, ...)` and `getOutput(slug)` are already implemented; add `PUT /api/outputs/:slug` (and optionally `DELETE /api/outputs/:slug`) in `src/api/app.ts`.

### Phase 5: Additional Templates & Visual Styling Options
- **Baseline Already Expanded**: 5 conservative templates (`generic`, `classic-serif`, `executive-navy`, `swiss-grid`, `editorial-slate`) are already shipped, registered, and covered by Playwright PDF tests.
- **Next Steps for Phase 5**: Focus on bounded ruleset-configurable visual tokens (e.g., density, accent color, font scale, page margins injected as CSS custom properties before `template.css`) and any structurally distinct creative/editorial TSX components that go beyond CSS variations on `GenericTemplate`.

### Phase 6: Cloudflare Workers Deployment Readiness
- **Zero-Node Core Confirmed**: `src/shared/`, `src/core/`, and `src/api/app.ts` contain zero Node-only imports.
- **Adapters to Implement**:
  - `src/adapters/r2-vault-store.ts` implementing `VaultStore` over `R2Bucket` (`VAULT_BUCKET` binding).
  - `src/adapters/cloudflare-browser-pdf-renderer.ts` implementing `PdfRenderer` over Cloudflare Browser Rendering (`BROWSER` binding) + `pdf-lib`.
  - `src/entry/worker.ts` wiring `createApp` and static assets (`dist/web/`).
- **Wrangler Config**: Uncomment `main`, `[assets]`, `[[r2_buckets]]`, and `[browser]` in `wrangler.toml`, and verify esbuild/Wrangler handles `?raw` `.css` imports cleanly (adding a `[[rules]]` text rule if needed).
