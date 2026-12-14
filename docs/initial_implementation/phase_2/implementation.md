# Phase 2 Implementation Summary & Handoff Notes

This document summarizes what was delivered in **Phase 2** of **tlcv** (*`tl;cv`*) against [spec.md](./spec.md), records key technical decisions and conventions established along the way, and provides concrete handoff notes for **Phases 3–6**.

---

## 1. Overview & Status

**Status**: Complete and verified (`pnpm check`, `pnpm test` — 10/10 test files, 95/95 tests passing, `pnpm build`, and live local API smoke checks all green).

In addition to all Phase 2 done criteria, one follow-up enhancement from [potential_future_features.md](../../project/potential_future_features.md) was completed on `main`:
- Added **in-browser WASM parsing for `.pdf`, `.docx`, `.pptx`, and `.xlsx` uploads** in Brain-Dump Intake via lazy-loaded `@firecrawl/pdf-inspector-wasm` and `@iyulab/undoc`, with zero backend or Cloudflare Workers impact.

### Commit History
| Commit | Summary |
| :--- | :--- |
| `f388552` | Add intake/usage schemas, slug utilities, profile-merge helper, and resilient `VaultRepository` extensions |
| `d44230b` | Implement provider-agnostic LLM registry, pricing engine, and `VaultStore`-backed `UsageTracker` |
| `7ae93f1` | Implement vault context serializers, proposal normalizer, Brain-Dump runner, and streaming Interviewer |
| `8a51710` | Add Career Vault CRUD, raw repair, apply, LLM status/usage, and intake Hono API routes + local wiring |
| `e4f5cfb` | Add app shell, History API router, `NavBar`, `UsageDrawer`, shared inputs, and Career Vault CRUD UI |
| `b2b8b3a` | Add `DiffViewer`, shared `ProposalReviewPanel`, `BrainDumpPage`, and split-pane `InterviewerPage` |
| `70f2c60` | Add in-browser WASM parsing for `.pdf`, `.docx`, `.pptx`, and `.xlsx` documents in Brain-Dump |

---

## 2. Completed Deliverables

### 2.1 Dependencies & Configuration
- **New Packages**: `ai` (`^7.1.4`), `@ai-sdk/react` (`^4.0.200`), `@ai-sdk/anthropic` (`^4.0.119`), `@ai-sdk/openai` (`^4.0.133`), `@ai-sdk/google` (`^4.0.138`), `@ai-sdk/openai-compatible` (`^3.0.104`), `react-markdown` (`^10.1.0`), `diff` (`^9.0.0`, ships built-in TS types), `@firecrawl/pdf-inspector-wasm` (`^1.27.2`), `@iyulab/undoc` (`^0.31.0`).
- **`.env.example`**: Extended with `LLM_MODEL_DEFAULT`, per-role overrides (`LLM_MODEL_INTAKE`, `LLM_MODEL_DRAFT`, `LLM_MODEL_JUDGE`), provider credentials (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `OPENAI_COMPATIBLE_BASE_URL`, `OPENAI_COMPATIBLE_API_KEY`, `OPENAI_COMPATIBLE_NAME`), and cost-monitoring settings (`LLM_MONTHLY_BUDGET_USD`, `LLM_PRICING_OVERRIDES_JSON`).
- **`vite.config.ts` & `src/vite-env.d.ts`**: Excluded both WASM packages from Vite `optimizeDeps` and added ambient TypeScript declarations for `@iyulab/undoc/undoc_wasm_bg.js`.

### 2.2 Shared Schemas, Slugs, & Resilient Vault Repository
- `src/shared/slug.ts` — Deterministic `slugify`, `suggestRoleSlug`, `suggestEntrySlug`, and `ensureUniqueSlug`.
- `src/shared/schemas/intake.ts` — `ProfilePatchSchema`, `ProposedProfileChangeSchema`, `BodyModeSchema` (`"replace" | "append"`), `ProposedRoleChangeSchema`, `ProposedEntryChangeSchema`, `VaultChangeSetSchema`, and `ApplyVaultChangesRequestSchema`.
- `src/shared/profile-merge.ts` — Pure shared `mergeProfilePatch` (scalar override, deduplicated `links`/`education`/`certifications`, case-insensitive `skills` category merge) and `resolveUpdatedBody` (`"replace"` vs. `"append"`), guaranteeing identical diff previews in the UI and writes on the server.
- `src/shared/schemas/usage.ts` — `LlmRoleSchema`, `LlmProviderIdSchema`, `LlmCostSourceSchema`, `LlmUsageRangeSchema`, `LlmUsageEventSchema`, `LlmUsageBucketSchema`, `LlmBudgetStatusSchema`, and `LlmUsageSummarySchema`.
- `src/core/vault/repository.ts` — Extended with:
  - `needsRefinementCount` on `VaultSummary` / `loadVaultSummary()`.
  - Resilient `getProfileSafe()`, `listRolesSafe()` (sorted newest-first via `comparePartialDatesDesc`), and `listEntriesSafe()`.
  - Strict `career/`-only raw file allowlist (`assertAllowedCareerPath`, `readRawCareerFile`, `writeRawCareerFile` returning live validation feedback).
  - `findEntriesReferencingRole(roleId)` and backwards-compatible `deleteRole(id, { cleanReferences })`.
  - Pre-validated `applyVaultChanges(request)` supporting profile, roles, and entries with `bodyMode` resolution and collision checks (`SlugCollisionError`, `VaultItemNotFoundError`, `InvalidCareerPathError`).

### 2.3 Provider-Agnostic LLM Layer & API Cost Monitoring (`src/core/llm/`)
- `src/core/llm/types.ts` — `LlmEnv`, `ParsedModelSpec`, `LlmRoleStatus`, `LlmStatus`, `ResolvedModel`, `LlmRegistry`, and `LlmNotConfiguredError`.
- `src/core/llm/config.ts` — `parseModelSpec` (splits on first `:` only, preserving colons inside model IDs like `openai-compatible:llama3.2:latest`), `resolveRoleModelSpec` (per-role → `LLM_MODEL_DEFAULT`), `parsePricingOverrides`, and `parseMonthlyBudgetUsd`.
- `src/core/llm/pricing.ts` — Static per-1M-token USD pricing table for common Anthropic, OpenAI, and Google Gemini models (exact + longest versioned-prefix match), `extractProviderReportedCostUsd`, and `estimateCallCost` enforcing the 4-tier precedence (`provider` → `.env` override → built-in table with cached input rate → `unknown`/`null`).
- `src/core/llm/usage.ts` — `UsageTracker` persisting metrics-only `LlmUsageEvent` JSONL lines to `usage/YYYY-MM.jsonl` via `VaultStore`, skipping malformed lines defensively, aggregating `today` / `month` / `all` summaries (`byRole`, `byModel`, `byOperation`, newest 50 `recentEvents`), and computing soft monthly budget status (`unset` / `ok` / `warning` ≥ 80% / `exceeded` ≥ 100%).
- `src/core/llm/registry.ts` — Runtime-agnostic `createLlmRegistry(env)` (zero `process.env` reads) supporting `anthropic`, `openai`, `google`, and `openai-compatible`, with secret-free `getStatus()` and `LlmNotConfiguredError` on unconfigured roles.

### 2.4 Intake Engine (`src/core/intake/`)
- `src/core/intake/context.ts` — `serializeCareerVaultContext(repo)` (full vault context for Brain-Dump) and `serializeCareerVaultManifest(repo)` (compact index omitting full bodies for multi-turn Interviewer prompts), both structured for provider prompt caching and listing malformed file warnings.
- `src/core/intake/normalize.ts` — Deterministic `normalizeChangeSet` handling slug sanitization, create-collision disambiguation (with intra-batch `roleIds` remapping), missing-update downgrade to `create`, `bodyMode: "replace"` on creates, invalid `roleIds` filtering with ambiguity notes, and `needsRefinement: true` when ambiguities exist.
- `src/core/intake/brain-dump.ts` — `runBrainDump` using `generateText` + `Output.object({ schema: VaultChangeSetSchema })`, returning normalized `{ changeSet, existing, usage }`.
- `src/core/intake/interviewer.ts` — `runInterviewStream` using `streamText` + `convertToModelMessages` + `stepCountIs(6)`, exposing two side-effect-free tools (`read_vault_item` and `stage_vault_changes`), recording one accumulated `LlmUsageEvent` per turn, and attaching `{ usage }` via `toUIMessageStreamResponse({ messageMetadata })`.

### 2.5 Hono API & Local Entry (`src/api/`, `src/entry/local.ts`)
- `src/api/routes/vault.ts` — Full CRUD for `profile`, `roles` (with `linkedEntryCount`, `referencingEntries`, and `?cleanReferences=true|false` delete), `entries` (filterable by `needsRefinement`, `kind`, `roleId`), raw repair (`GET/PUT /api/vault/raw`), and batch apply (`POST /api/vault/apply`).
- `src/api/routes/intake.ts` — `GET /api/llm/status`, `GET /api/llm/usage?range=...`, `POST /api/intake/brain-dump`, and `POST /api/intake/interview` (mapping `LlmNotConfiguredError` to HTTP `503`).
- `src/api/app.ts` & `src/entry/local.ts` — Wired `createLlmRegistry` and `createUsageTracker` while keeping `llmRegistry` and `usageTracker` optional on `AppDeps` so Phase 1 tests remain backwards-compatible.

### 2.6 Web UI & In-Browser WASM Document Parsing (`src/web/`)
- `src/web/lib/router.ts` & `src/web/lib/api.ts` — Lightweight History API router and typed API client.
- `src/web/lib/document-parser.ts` — Lazy-loaded client-side parser supporting `.md`/`.txt` (200 KB cap) and `.pdf`/`.docx`/`.pptx`/`.xlsx` (10 MB cap, 200k-char extracted cap) via `@firecrawl/pdf-inspector-wasm` (blocking `Scanned`/`ImageBased` PDFs and warning on `Mixed` PDFs with skipped pages) and `@iyulab/undoc` (releasing WASM handles via `.free()`).
- `src/web/components/NavBar.tsx` & `UsageDrawer.tsx` — Persistent top nav (`Vault`, `Brain-Dump`, `Interviewer`, `Template Preview`), refinement/warnings badge, monthly spend pill with soft-budget coloring, and slide-over usage breakdown drawer.
- `src/web/components/MarkdownEditor.tsx`, `TagListInput.tsx`, `LlmStatusBanner.tsx`, `DiffViewer.tsx`, `ProposalReviewPanel.tsx` — Shared editors, unified line diffing, and unified staged-proposal review/edit/diff/selective-apply UI.
- `src/web/pages/VaultPage.tsx` — Malformed-file warnings banner with **"Fix in Raw Editor"**, Profile/Roles/Entries editors, Raw Source toggle with live validation, auto-suggested slugs, Delete Role reference-cleanup dialog, `needsRefinement` filters, and **"Refine with Interviewer"** deep links.
- `src/web/pages/BrainDumpPage.tsx` — Paste + single-file drop/picker (`.pdf`, `.docx`, `.pptx`, `.xlsx`, `.md`, `.txt`), local parsing status & `Mixed` PDF warning banner, token/cost micro-badge, and shared `ProposalReviewPanel`.
- `src/web/pages/InterviewerPage.tsx` — Split-pane `useChat` (`@ai-sdk/react` + `DefaultChatTransport`) streaming chat (fresh or `?refine=role:<id>` / `?refine=entry:<id>`), ephemeral `localStorage` persistence (`tlcv:interviewer:session:v1`), live session token/cost counter, tool-call badges, and live-hydrated `ProposalReviewPanel`.
- `src/web/pages/TemplatePreviewPage.tsx` & `src/web/App.tsx` — Phase 1 live preview preserved cleanly at `/preview` inside the shared navigation shell.

### 2.7 Verification & Test Coverage
- `tests/vault-phase2.test.ts` (12 tests) — Slugs, `mergeProfilePatch`, `resolveUpdatedBody`, safe list with malformed files, raw career file allowlist & live validation, role reference cleanup, `needsRefinementCount`, atomic `applyVaultChanges`.
- `tests/llm.test.ts` (14 tests) — Model spec parsing, role fallback, unconfigured status redaction & `LlmNotConfiguredError`, all 4 provider factories, 4-tier cost precedence, `UsageTracker` JSONL shards, malformed line resilience, rolling summaries, and budget status.
- `tests/intake.test.ts` (6 tests) — Deterministic full context & compact manifest serializers, `normalizeChangeSet`, `runBrainDump`, and multi-step `runInterviewStream` (`read_vault_item` + `stage_vault_changes` + `messageMetadata.usage`) using `MockLanguageModelV4` with zero network calls.
- `tests/api-phase2.test.ts` (7 tests) — End-to-end Hono route tests for Vault CRUD, raw repair, apply, LLM status/usage, `503` unconfigured behavior, and mocked `200` intake flows.
- `tests/document-parser.test.ts` (15 tests) — Extension/size/char validation, PDF `TextBased`/`Mixed`/`Scanned`/`ImageBased` branches, Office extraction & `.free()` cleanup, plus real WASM smoke tests for both `@firecrawl/pdf-inspector-wasm` and `@iyulab/undoc`.
- **Total**: 10 test files, **95/95 tests passing**, `pnpm check` (89 files, 0 errors/warnings), `pnpm build` green.

---

## 3. Key Technical Decisions & Conventions

1. **AI SDK v7 (`ai@7.1.4`) + Zod v4 (`4.6.7`) Verified**:
   - Structured outputs use `generateText({ model, output: Output.object({ schema }) })` (not deprecated `generateObject`), and streaming tools use `tool({ description, inputSchema, execute })` + `stopWhen: stepCountIs(n)` + `convertToModelMessages(messages)`.
   - Unit tests use `MockLanguageModelV4` and `simulateReadableStream` from `ai/test`.
2. **Runtime-Agnostic Core Maintained**:
   - Verified zero `node:*` imports and zero `process.env` reads across `src/shared/`, `src/core/`, and `src/api/`. All environment config is injected via `LlmEnv`, and usage logs go through `VaultStore`.
3. **Browser WASM Loading Without Extra Vite Plugins**:
   - `@firecrawl/pdf-inspector-wasm` (`--target web`) initializes via `mod.default({ module_or_path: wasmUrl })` with `?url` import.
   - `@iyulab/undoc` (`--target bundler`) imports `@iyulab/undoc/undoc_wasm_bg.js` + `@iyulab/undoc/undoc_wasm_bg.wasm?url` directly and instantiates via `WebAssembly.instantiateStreaming` (with `ArrayBuffer` fallback), emitting both `.wasm` binaries as separate lazy-loaded assets in `dist/web/assets/`.
4. **Shared Merge & Body-Resolution Logic**:
   - `src/shared/profile-merge.ts` (`mergeProfilePatch`, `resolveUpdatedBody`) is shared between `VaultRepository.applyVaultChanges` and `ProposalReviewPanel.tsx` so diff previews match applied files verbatim.

---

## 4. Handoff Notes for Later Phases

### Phase 3: Rulesets, CV Drafting & Automated Multi-Turn Refinement Loop
- **LLM Roles Ready**: `llmRegistry.getModel("draft")` and `llmRegistry.getModel("judge")` are already wired into `createLlmRegistry(env)`, `GET /api/llm/status`, and `LlmStatusBanner` (which can be reused for `draft`/`judge` roles).
- **Automatic Cost Metering**: Reuse `usageTracker.record({ role: "draft" | "judge", operation: "cv-draft" | "cv-judge" | "cv-revise", ... })` inside the refinement loop so every turn automatically surfaces in the navbar Spend Pill and `UsageDrawer`.
- **Full-Context Vault Serialization**: `serializeCareerVaultContext(vaultRepo)` in `src/core/intake/context.ts` already produces a deterministic, prompt-cache-friendly serialization of `profile.yaml`, `roles/*.md`, and `entries/*.md`; reuse or share its serializer for Phase 3 CV drafting.
- **Structured Outputs**: Use `generateText` + `Output.object({ schema: CvDocumentSchema })` (and a judge-verdict Zod schema for fuzzy checks) following the exact pattern proven in `src/core/intake/brain-dump.ts` with `MockLanguageModelV4` in tests.
- **Ruleset Storage Ready**: `VaultRepository` already implements `listRulesets()`, `getRuleset(id)`, and `saveRuleset(id, data)`; add `deleteRuleset(id)` and `/api/rulesets/*` routes in `src/api/routes/` alongside the new `src/core/engine/` module.

### Phase 4: Human-in-the-Loop CV Studio, Direct Editing & Output Persistence
- **Reusable UI Primitives**: `NavBar`, `useRoute()`, `MarkdownEditor`, `TagListInput`, `DiffViewer`, and `ProposalReviewPanel` are already built. The Master History Feedback Loop (promoting newly surfaced facts from a CV session back into `career/`) can reuse `VaultChangeSetSchema` + `ProposalReviewPanel` + `POST /api/vault/apply` directly.
- **Streaming Chat Pattern**: `InterviewerPage.tsx` establishes the `useChat` + `DefaultChatTransport` + `messageMetadata.usage` pattern for loop-based human refinement chat in the CV Studio.

### Phase 5: Additional Templates & Visual Styling Options
- All 5 Phase 1 templates (`generic`, `classic-serif`, `executive-navy`, `swiss-grid`, `editorial-slate`) remain intact and accessible at `/preview`. No breaking changes were introduced to `src/core/templates/`.

### Phase 6: Cloudflare Workers Deployment Readiness
- **Zero-Node Core Confirmed**: All new Phase 2 modules in `src/shared/`, `src/core/llm/`, `src/core/intake/`, `src/core/vault/`, and `src/api/` have zero Node-only imports and zero `process.env` reads.
- **Usage Logs on R2**: Because `UsageTracker` writes `usage/YYYY-MM.jsonl` exclusively through `VaultStore`, `R2VaultStore` will support usage tracking automatically with no additional adapter.
- **Workers Static Assets & WASM**: `dist/web/assets/` now includes two lazy-loaded `.wasm` files (~1.3 MB and ~5.7 MB), both well under Cloudflare Workers Assets' 25 MiB per-file limit; ensure Workers Assets serves `.wasm` with `Content-Type: application/wasm` (the loader also falls back to `ArrayBuffer` instantiation if needed).
- **Entry Wiring**: `src/entry/worker.ts` should pass `createLlmRegistry(env)` and `createUsageTracker(r2Store, env)` into `createApp(...)` using the Workers `env` bindings, mirroring `src/entry/local.ts`.
