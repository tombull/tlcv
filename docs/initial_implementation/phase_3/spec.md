# Phase 3 Specification: Rulesets, CV Drafting & Automated Multi-Turn Refinement Loop

This specification covers **Phase 3** of **tlcv** (*`tl;cv`*) from [implementation_phases.md](../implementation_phases.md), building directly on Phase 1 ([phase_1/implementation.md](../phase_1/implementation.md)) and Phase 2 ([phase_2/implementation.md](../phase_2/implementation.md)). It introduces full **Ruleset management**, **full-context structured CV drafting**, a **provider-agnostic Decision Model evaluation layer** (Gemini Decisions API & TypeSafe AI Jev, with generative LLM fallback) using calibrated `noul` probability thresholds, and a **stateless streaming automated Draft → Evaluate → Revise engine**.

---

## Executive Summary

### What Phase 3 Delivers
Phase 3 turns the Career Vault populated in Phase 2 into an automated, rule-governed CV generation and verification pipeline:
1. **Rulesets Management & Starter Presets**: Full CRUD web UI (structured form + Raw YAML toggle) and API for `rulesets/*.yaml`, shipped with 3 starter presets (`principal-2p`, `executive-1p`, `advisory-creative`) and an optional ruleset-level `maxTurns` default.
2. **Provider-Agnostic Decision Model Layer**: A runtime-agnostic `DecisionModel` port supporting **Gemini Decisions API (`gemini-decision-1`)** and **TypeSafe AI Jev (`typesafe/jev-*`)** over pure `fetch` (zero output tokens, ~150–250ms forward pass, ~$0.04–$0.10 / 1M input tokens), with an automatic **generative `judge` LLM fallback** when no dedicated decision provider is configured. Every call is metered automatically by the Phase 2 `UsageTracker`.
3. **Hybrid Programmatic + Decision Model Evaluation**:
   - **Programmatic deterministic checks**: `CvDocumentSchema` validity, exact Playwright/`pdf-lib` rendered PDF `pageCount` vs. `maxPages`, `requiredSections`, and optional programmatic `strictDateFidelity`.
   - **Per-section factual fidelity `noul` checks**: Parallel, source-scoped Decision Model calls pairing each written CV section (e.g., an individual experience role) with its matched vault source files (`career/roles/*.md` + linked `entries/*.md`) to answer calibrated binary (`noul`) questions on dates, job-function exaggeration, unsupported metrics, and invented skills.
   - **Whole-CV ruleset `fuzzyRules`**: Single Decision Model call evaluating qualitative ruleset criteria (tone, impact framing, JD alignment) against the full draft CV and target request.
4. **3-Band Calibrated Thresholds (Auto-Revise vs. Human Focus)**:
   - Only **very high-confidence violations** (normalized pass score `< 0.25`, configurable per rule) are treated as automatic `fail` items returned directly to the reviser LLM.
   - **Mid-band findings** (`0.25 ≤ passScore < 0.75`) are **never** churned through automated revisions; instead, they are surfaced as structured, section-anchored **Human Focus (`review`) items** highlighting exact areas that merit human review.
   - Scores `≥ 0.75` register as clean `pass`.
5. **Automated Multi-Turn Refinement Engine & Streaming Generate UI**: A stateless SSE endpoint (`POST /api/generate`) that runs Draft → Evaluate → Revise up to `maxTurns`, supports mid-run cancellation (`AbortSignal`), tracks every turn with deterministic **best-turn selection** on regression/cap, and presents a live preview, turn timeline, focus-review cards, and PDF export.

### Crucial Design Decisions
| Area | Decision | Rationale |
| :--- | :--- | :--- |
| **Ruleset Authoring & Schema** | Full Rulesets CRUD UI (structured form + Raw YAML toggle) + 3 starter presets in `data.example/rulesets/` (and an in-app preset catalog) + backwards-compatible `RulesetSchema` extensions (`maxTurns`, `fidelityChecks`, extended `fuzzyRules`). | Mirrors the Phase 2 Vault UX (human-editable files with safe in-UI editing/repair), gives users immediately usable CV profiles, and keeps all Phase 1–2 YAML files 100% valid without migration. |
| **Decision Model Architecture** | Introduce a dedicated `DecisionModel` port supporting **Gemini Decisions API** (`google-decisions:gemini-decision-1`) and **TypeSafe AI Jev** (`typesafe:typesafe/jev-*`) via pure Web Standard `fetch`, with automatic fallback to the Phase 2 generative `judge` LLM when `LLM_MODEL_DECISION` is unset. | Dedicated "System One" decision models answer dozens of binary `noul` checks in a single forward pass with calibrated probabilities, zero output tokens, ~200ms latency, and near-zero cost—while keeping `src/core/` 100% Workers-ready and never blocking users who only have Anthropic/OpenAI keys. |
| **Hybrid Evaluation Scope** | Run **parallel per-section** Decision Model calls for factual fidelity (each CV section paired only with its matched vault role + linked entries, falling back to full vault for cross-cutting sections like `summary`/`skills`) + **one whole-CV** Decision Model call for global `fuzzyRules`. | Scoping fidelity calls to a single role + its source files eliminates cross-role confusion and yields sharper calibrated probabilities, while parallel `Promise.all` keeps total turn evaluation under ~300ms. |
| **3-Band Thresholds & Direct Reviser Feedback** | Normalize every `noul` probability to `passScore ∈ [0, 1]`. Only `passScore < 0.25` (default `autoReviseThreshold`) triggers automatic revision; `0.25–0.75` becomes a `review` focus area for humans; `≥ 0.75` passes. Feed structured failure metadata directly to the `draft` reviser LLM (no extra generative prose judge pass). | Prevents over-sensitive automated loops from rewriting good prose on borderline probabilities, preserves subtle judgment calls for the human reviewer, and avoids wasting latency/tokens on an intermediate prose-critique LLM call when the reviser already has full vault context. |
| **Built-In + Customizable Fidelity Suite** | Ship a curated built-in suite of per-section factual fidelity `noul` questions (accurate dates, no job-function exaggeration, supported metrics/claims, supported skills/tools, accurate role scope) enabled by default, while allowing rulesets to override thresholds, disable individual built-ins, or add custom section-/CV-scoped `noul` rules. | Gives strong factual grounding out of the box with minimal YAML boilerplate while letting power users tune sensitivity or add domain-specific checks per ruleset. |
| **Loop Execution, Sequencing & Regression Safety** | Stateless SSE stream (`POST /api/generate`) with `AbortSignal` cancellation; run programmatic deterministic checks and Decision Model checks **together** on every valid turn; retain all turns in the UI timeline and auto-select the **best turn** via a deterministic comparator if `maxTurns` is hit without full pass. | Stateless streaming requires zero server-side job storage (100% Cloudflare Workers–compatible in Phase 6). Running both check classes together lets a single revision fix page overflow and factual issues simultaneously. Best-turn selection protects against late-turn regressions (e.g., fixing tone while overflowing `maxPages`). |
| **Strict Phase 3 vs. Phase 4 Boundary** | Keep Phase 3 strictly **automated**: display `review`-band focus areas, turn timeline, live HTML preview, and PDF export, while deferring interactive *"Revise Selected Findings"*, inline editing, chat refinement, Master History feedback, and saving to `outputs/<slug>/` to **Phase 4 CV Studio**. | Keeps Phase 3 cleanly testable and focused on the generation/evaluation engine, while designing `draftCv`, `evaluateCv`, and `reviseCv` as composable primitives that Phase 4's interactive studio plugs straight into. |

### Key Assumptions & Constraints
- **Pure-`fetch`, zero-Node core**: All new modules (`src/core/decision/`, `src/core/engine/`, `src/api/routes/rulesets.ts`, `src/api/routes/generate.ts`) contain zero `node:*` imports and never read `process.env` directly—preserving 100% Cloudflare Workers parity for Phase 6.
- **Full-context vault fits in window**: Drafting and revision continue to pass `serializeCareerVaultContext(vaultRepo)` in full rather than introducing RAG; per-section fidelity calls further reduce prompt size per decision request.
- **Decision Model API contracts**:
  - Gemini Decisions API uses `POST https://generativelanguage.googleapis.com/v1beta/decisions:create` with `x-goog-api-key` and `{ model, input, questions }` returning `{ answers, usageMetadata }`.
  - TypeSafe AI Jev uses `POST https://api.typesafe.ai/v1/systemone` with `Authorization: Bearer` and `{ model, state, questions }` returning `{ answers, usage }`.
  - Both base URLs are configurable via `.env` (`GOOGLE_DECISIONS_BASE_URL`, `TYPESAFE_BASE_URL`) to accommodate regional endpoints, proxies, or API path updates without code edits.
- **Zero-key resilience**: The Rulesets UI, Vault UI, and Template Preview continue to function cleanly with zero LLM/decision API keys configured; `POST /api/generate` fails gracefully with HTTP `503` and actionable setup guidance.
- **PDF rendering cost per turn**: Each valid turn renders the draft HTML through `PdfRenderer` once to inspect exact `pageCount`. Locally this reuses the memoized Playwright Chromium browser (~150–300ms per turn).
- **No silent disk writes during generation**: Phase 3 generation never mutates `data/career/` or `data/outputs/`. Only `usage/YYYY-MM.jsonl` (metrics-only, zero prompt PII) is appended via `UsageTracker`.

---

## 1. Objectives & Done Criteria

By the end of Phase 3:
1. **Ruleset CRUD & Starter Presets**: Users can create, edit, delete, and raw-repair `rulesets/*.yaml` via the web UI (`/rulesets`) and API (`/api/rulesets/*`). `data.example/rulesets/` ships with 3 validated starter presets (`principal-2p.yaml`, `executive-1p.yaml`, `advisory-creative.yaml`), also instantiable from the UI.
2. **Provider-Agnostic Decision Model Layer**: `src/core/decision/` implements a runtime-agnostic `DecisionModelRegistry` supporting `google-decisions` (Gemini Decisions API `gemini-decision-1`), `typesafe` (TypeSafe AI Jev), and automatic fallback to the configured generative `judge` LLM when `LLM_MODEL_DECISION` is unset. All decision calls are metered in `UsageTracker` and surfaced in `GET /api/llm/status` and `UsageDrawer`.
3. **Full-Context Structured Drafting**: `src/core/engine/drafter.ts` serializes the full career vault, target request, ruleset directives, `defaultSectionOrder`, and optional ad-hoc directives into a strict `CvDocument` via AI SDK v7 `generateText` + `Output.object({ schema: CvDocumentSchema })` using the `draft` LLM role.
4. **Hybrid Deterministic + Decision Model Evaluation**:
   - Deterministic checks validate `CvDocumentSchema`, exact rendered PDF `pageCount <= ruleset.deterministicRules.maxPages`, `requiredSections`, and optional programmatic `strictDateFidelity` against `career/roles/*.md` + `career/profile.yaml`.
   - Per-section factual fidelity checks run in parallel against matched vault sources using the built-in curated `noul` suite (overridable/extensible via ruleset), while whole-CV `fuzzyRules` evaluate qualitative criteria against the full CV + target request.
   - All decision checks classify into 3 bands (`fail < autoReviseThreshold`, `review` between `autoReviseThreshold` and `passThreshold`, `pass >= passThreshold`).
5. **Automated Multi-Turn Refinement & Streaming SSE**: `POST /api/generate` streams live turn-by-turn SSE events (`run:start` → `turn:drafting` → `turn:drafted` → `turn:evaluating` → `turn:evaluated` → `run:complete`), feeds only deterministic failures and high-confidence `fail` decision items back to the reviser LLM, honors `AbortSignal`, stops early when all auto-revise checks pass, and selects the best candidate turn if `maxTurns` is reached with remaining failures.
6. **Generate CV Web UI (`/generate`)**: Users select a ruleset, enter a target request + optional ad-hoc directives + optional template/`maxTurns` overrides, watch live streamed turn progress, switch across turns in the timeline, inspect deterministic checks alongside highlighted **Human Focus (`review`)** areas, preview the live deterministic HTML CV, and export the PDF.
7. **Phase 4 Composability**: Engine primitives (`draftCv`, `evaluateCv`, `reviseCv`) accept explicit external findings/instructions so Phase 4's CV Studio can run human-selected `review`-band revisions without refactoring Phase 3 core code.
8. **Verification**: `pnpm check`, `pnpm test` (with deterministic mocked LLM, Decision Model `fetch`, and PDF renderer tests requiring zero external API calls), and `pnpm build` all pass cleanly.

---

## 2. Dependencies & Directory Additions

### 2.1 Packages
**No new npm dependencies are required for Phase 3.**
- Decision Model adapters (`google-decisions`, `typesafe`) use Web Standard `fetch` (native in Node 26 and Cloudflare Workers).
- Structured drafting/revision and generative judge fallback reuse `ai@^7.1.4` (`generateText` + `Output.object`) already installed in Phase 2.
- SSE streaming uses Hono's built-in `streamSSE` helper from `hono/streaming` (included in `hono@^5.0.1`).
- YAML parsing/serialization reuses `yaml` already installed in Phase 1.

### 2.2 New & Updated Files

```text
tlcv/
├── .env.example                                   # Add LLM_MODEL_DECISION, TYPESAFE_API_KEY, optional base URLs
├── data.example/
│   └── rulesets/
│       ├── principal-2p.yaml                      # Existing (updated with optional maxTurns / comments if helpful)
│       ├── executive-1p.yaml                      # NEW starter preset (1-page executive summary)
│       └── advisory-creative.yaml                 # NEW starter preset (advisory / consulting / creative bio)
├── src/
│   ├── shared/
│   │   └── schemas/
│   │       ├── ruleset.ts                         # Backwards-compatible extensions: maxTurns, fidelityChecks, extended FuzzyRuleSchema
│   │       ├── usage.ts                           # Extend LlmRoleSchema ("decision") & LlmProviderIdSchema ("google-decisions", "typesafe")
│   │       ├── generation.ts                      # NEW: GenerateRequest, CheckResult, DecisionFinding, TurnSnapshot, GenerateSseEvent
│   │       └── index.ts                           # Export generation schemas & types
│   ├── core/
│   │   ├── llm/
│   │   │   ├── types.ts                           # Add DecisionRoleStatus / active evaluator mode on LlmStatus
│   │   │   ├── pricing.ts                         # Add gemini-decision-1 and typesafe/jev pricing entries
│   │   │   └── registry.ts                        # Include decision status wiring helper
│   │   ├── decision/
│   │   │   ├── types.ts                           # DecisionQuestion, DecisionRequest, DecisionAnswer, DecisionModel, DecisionRegistry
│   │   │   ├── config.ts                          # Parse LLM_MODEL_DECISION specs & provider env vars
│   │   │   ├── google-decisions.ts                # Gemini Decisions API adapter (POST .../v1beta/decisions:create)
│   │   │   ├── typesafe-jev.ts                    # TypeSafe AI Jev adapter (POST .../v1/systemone)
│   │   │   ├── judge-fallback.ts                  # Generative LLM fallback adapter wrapping llmRegistry.getModel("judge")
│   │   │   ├── registry.ts                        # createDecisionRegistry(env, llmRegistry, fetchImpl?)
│   │   │   └── index.ts                           # Barrel exports
│   │   ├── vault/
│   │   │   ├── presets.ts                         # Built-in starter ruleset preset definitions (matching data.example/rulesets/)
│   │   │   └── repository.ts                      # Add listRulesetsSafe, deleteRuleset, readRawRulesetFile, writeRawRulesetFile
│   │   └── engine/
│   │       ├── deterministic.ts                   # Schema, PDF maxPages, requiredSections, programmatic strictDateFidelity checkers
│   │       ├── source-matcher.ts                  # Deterministic matching of CV sections/roles to career/roles/*.md + linked entries
│   │       ├── fidelity.ts                        # Built-in fidelity noul suite, 3-band classifier, hybrid per-section + whole-CV runner
│   │       ├── drafter.ts                         # Full-context draftCv & reviseCv (AI SDK Output.object + UsageTracker)
│   │       ├── selector.ts                        # Deterministic selectBestTurn comparator
│   │       ├── loop.ts                            # runGenerationLoop async orchestration with callbacks & AbortSignal
│   │       └── index.ts                           # Barrel exports
│   ├── api/
│   │   ├── app.ts                                 # Wire rulesets & generate routes; optional decisionRegistry on AppDeps
│   │   └── routes/
│   │       ├── intake.ts                          # Include decision evaluator status in GET /api/llm/status
│   │       ├── rulesets.ts                        # NEW: /api/rulesets/* CRUD, raw repair, and starter presets endpoints
│   │       └── generate.ts                        # NEW: POST /api/generate (stateless SSE streaming endpoint)
│   ├── entry/
│   │   └── local.ts                               # Wire createDecisionRegistry(process.env, llmRegistry) into createApp(...)
│   └── web/
│       ├── App.tsx                                # Register /rulesets and /generate routes
│       ├── lib/
│       │   └── api.ts                             # Add rulesets CRUD helpers & SSE consumer for POST /api/generate
│       ├── components/
│       │   ├── NavBar.tsx                         # Add Rulesets & Generate nav links
│       │   ├── LlmStatusBanner.tsx                # Support draft + decision/judge evaluator status messages
│       │   ├── EvaluationPanel.tsx                # Deterministic checks, Human Focus (review) cards, Auto-Fail & Pass groups
│       │   └── TurnTimeline.tsx                   # Turn switcher pills (status, page count, cost, Best badge)
│       └── pages/
│           ├── RulesetsPage.tsx                   # NEW: Rulesets master-detail CRUD, preset picker & Raw YAML toggle
│           └── GeneratePage.tsx                   # NEW: Target request form, live SSE loop, EvaluationPanel & live CV preview/PDF
└── tests/
    ├── decision.test.ts                           # Google Decisions, TypeSafe Jev, Judge Fallback, pricing & status tests (mock fetch)
    ├── engine-checks.test.ts                      # Deterministic checkers, source-matcher, fidelity 3-band classification
    ├── engine-loop.test.ts                        # Multi-turn convergence, early stop, regression best-turn selection, abort handling
    └── api-phase3.test.ts                         # Rulesets CRUD + raw repair + presets + SSE /api/generate integration tests
```

---

## 3. Shared Schemas & Ruleset Extensions (`src/shared/schemas/`)

### 3.1 Backwards-Compatible `RulesetSchema` (`src/shared/schemas/ruleset.ts`)
Existing `rulesets/*.yaml` files (including Phase 1's `data.example/rulesets/principal-2p.yaml`) MUST continue to parse with zero changes. All new fields have sensible defaults or are optional:

```ts
export const DecisionPolaritySchema = z.enum(["positive", "negative"]);
// positive: noul close to 1.0 means PASS (e.g., "Are all dates accurate?")
// negative: noul close to 1.0 means FAIL (e.g., "Does this section exaggerate job function?")

export const RuleScopeSchema = z.enum(["cv", "section"]);

export const FuzzyRuleSchema = z.object({
  id: SlugSchema,
  description: z.string().min(1),
  criterion: z.string().min(1),
  /** Optional explicit rubric hints passed to Decision Models (e.g., Gemini Decisions criteria). */
  trueDescription: z.string().min(1).optional(),
  falseDescription: z.string().min(1).optional(),
  /** Defaults to "positive" (criterion phrased as a desired quality). */
  polarity: DecisionPolaritySchema.default("positive"),
  /** Defaults to "cv" (evaluated once against the whole CV + JD). */
  scope: RuleScopeSchema.default("cv"),
  /** Normalized passScore below this triggers automatic LLM revision. Default: 0.25 */
  autoReviseThreshold: z.number().min(0).max(1).default(0.25),
  /** Normalized passScore at or above this is a clean pass; between autoRevise and pass is "review". Default: 0.75 */
  passThreshold: z.number().min(0).max(1).default(0.75),
}).superRefine((rule, ctx) => {
  if (rule.autoReviseThreshold > rule.passThreshold) {
    ctx.addIssue({
      code: "custom",
      path: ["autoReviseThreshold"],
      message: "autoReviseThreshold must be <= passThreshold",
    });
  }
});

export const FidelityRuleOverrideSchema = z.object({
  enabled: z.boolean().optional(),
  autoReviseThreshold: z.number().min(0).max(1).optional(),
  passThreshold: z.number().min(0).max(1).optional(),
});

export const FidelityChecksConfigSchema = z.object({
  /** Enables the built-in per-section factual fidelity noul suite. Default: true */
  enabled: z.boolean().default(true),
  /** Default thresholds applied to built-in fidelity checks unless overridden per check ID. */
  defaultAutoReviseThreshold: z.number().min(0).max(1).default(0.25),
  defaultPassThreshold: z.number().min(0).max(1).default(0.75),
  /** Optional per-built-in-check overrides keyed by built-in check id (e.g. "no-job-function-exaggeration"). */
  overrides: z.record(SlugSchema, FidelityRuleOverrideSchema).optional(),
});

export const RulesetSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1).optional(),
  template: z.string().min(1).default("generic"),
  /** Default total turns (1 = draft only; 3 = initial draft + up to 2 revisions). Default: 3, range 1..6 */
  maxTurns: z.number().int().min(1).max(6).default(3),
  defaultSectionOrder: z.array(SectionOrderKeySchema).optional(),
  directives: z.string().min(1),
  deterministicRules: DeterministicRulesSchema.default({}),
  fidelityChecks: FidelityChecksConfigSchema.default({
    enabled: true,
    defaultAutoReviseThreshold: 0.25,
    defaultPassThreshold: 0.75,
  }),
  fuzzyRules: z.array(FuzzyRuleSchema).optional(),
});
```

> **Duplicate Rule ID Check**: Add a `.superRefine()` on `RulesetSchema` rejecting duplicate `id`s inside `fuzzyRules` (mirroring `CvDocumentSchema`'s duplicate custom-section check).

### 3.2 Usage Schema Extensions (`src/shared/schemas/usage.ts`)
- Extend `LlmRoleSchema` to `z.enum(["intake", "draft", "judge", "decision"])`.
- Extend `LlmProviderIdSchema` to `z.enum(["anthropic", "openai", "google", "openai-compatible", "google-decisions", "typesafe"])`.
- All existing Phase 2 `usage/YYYY-MM.jsonl` files remain 100% compatible.

### 3.3 Generation & Evaluation Schemas (`src/shared/schemas/generation.ts`)
Define strict shared Zod schemas (used by engine, API, SSE stream, and React UI):

- **`GenerateCvRequestSchema`**:
  - `rulesetId: SlugSchema`
  - `request: z.string().trim().min(1).max(50_000)` (job description, target title, or free-form prompt)
  - `adHocDirectives: z.string().trim().max(10_000).optional()`
  - `templateId: z.string().min(1).optional()` (optional per-run override of `ruleset.template`)
  - `maxTurns: z.number().int().min(1).max(6).optional()` (optional per-run override of `ruleset.maxTurns`)
- **`SectionRefSchema`**:
  - Structured anchor for both Phase 3 display and Phase 4 Studio annotations:
  - `{ kind: "cv" | "header" | "summary" | "skills" | "experience" | "earlierCareer" | "projects" | "education" | "certifications" | "custom"; index?: number; customId?: string; label: string }`
  - Example: `{ kind: "experience", index: 0, label: "Experience #1: Principal Platform Engineer at Example Widget Corp" }`
- **`DeterministicCheckResultSchema`**:
  - `id: z.enum(["schema-valid", "max-pages", "required-sections", "strict-date-fidelity"])`
  - `label: z.string()`
  - `passed: z.boolean()`
  - `message: z.string()`
  - `details: z.array(z.string()).default([])` (concrete actionable lines for the reviser LLM and UI)
- **`EvaluationBandSchema`**: `z.enum(["fail", "review", "pass"])`
- **`DecisionFindingSchema`**:
  - `id: z.string()` (unique within turn, e.g., `fidelity:experience[0]:no-job-function-exaggeration` or `fuzzy:cv:impact-first-bullets`)
  - `category: z.enum(["fidelity", "fuzzy"])`
  - `ruleId: string`
  - `question: z.string()`
  - `description: z.string()`
  - `polarity: DecisionPolaritySchema`
  - `sectionRef: SectionRefSchema`
  - `sourcePaths: z.array(z.string())` (e.g., `["career/roles/2021-example-widgets.md", "career/entries/widget-migration.md"]`)
  - `rawNoul: z.number().min(0).max(1)` (raw model probability that the question is true)
  - `passScore: z.number().min(0).max(1)` (polarity-normalized: `polarity === "positive" ? rawNoul : 1 - rawNoul`)
  - `confidence: z.number().min(0).max(1).optional()` (when reported by provider)
  - `autoReviseThreshold: z.number().min(0).max(1)`
  - `passThreshold: z.number().min(0).max(1)`
  - `band: EvaluationBandSchema`
  - `evaluatorKind: z.enum(["decision-model", "judge-fallback"])`
  - `rationale: z.string().optional()` (populated only when running in `judge-fallback` mode; omitted for zero-output-token decision models)
- **`TurnEvaluationSchema`**:
  - `pageCount: z.number().int().positive()`
  - `deterministicChecks: z.array(DeterministicCheckResultSchema)`
  - `decisionFindings: z.array(DecisionFindingSchema)`
  - `counts: { deterministicFailed: number; decisionFailed: number; decisionReview: number; decisionPassed: number }`
  - `autoRevisionNeeded: boolean` (`deterministicFailed > 0 || decisionFailed > 0`)
- **`TurnUsageSummarySchema`**:
  - `calls: number`, `inputTokens: number`, `outputTokens: number`, `totalTokens: number`, `estimatedCostUsd: number | null`, `hasUnpricedCalls: boolean`, `durationMs: number`
- **`GenerationTurnSnapshotSchema`**:
  - `turnIndex: z.number().int().min(1)` (1-based)
  - `cv: CvDocumentSchema`
  - `evaluation: TurnEvaluationSchema`
  - `usage: TurnUsageSummarySchema`
  - `revisedFromIssues: z.array(z.string())` (human-readable summary of auto-fail items fed into this revision; empty on Turn 1)
- **`GenerateSseEventSchema`** (discriminated union on `type`):
  - `run:start` — `{ runId, rulesetId, templateId, maxTurns, draftModel, evaluatorMode, evaluatorModel }`
  - `turn:drafting` — `{ turnIndex, mode: "draft" | "revise", issueCount }`
  - `turn:drafted` — `{ turnIndex, cv, draftUsage }` (enables live preview update before evaluation completes!)
  - `turn:evaluating` — `{ turnIndex, sectionCallCount, fuzzyRuleCount }`
  - `turn:evaluated` — `{ turn: GenerationTurnSnapshot }`
  - `run:complete` — `{ runId, status: "passed" | "max_turns_reached" | "aborted", bestTurnIndex: number, totalTurns: number, totalUsage: TurnUsageSummary }`
  - `run:error` — `{ message: string, code?: string, turnIndex?: number }`

---

## 4. Ruleset Management & Starter Presets

### 4.1 Starter Presets (`data.example/rulesets/` & `src/core/vault/presets.ts`)
Ship three opinionated, ready-to-use starter presets in `data.example/rulesets/` (and exported as typed constants in `src/core/vault/presets.ts` so users with a private `data/` vault can instantiate any preset from the Rulesets UI via **"New from Preset"**):

1. **`principal-2p.yaml`** (*Principal Engineer — 2-Page*, already in `data.example/`):
   - Template: `generic` (or user-editable to any of the 5 templates)
   - `maxPages: 2`, `requiredSections: ["summary", "experience"]`, `strictDateFidelity: true`, `maxTurns: 3`
   - `fuzzyRules`: `impact-first-bullets`, `no-fluff-tone`, plus `jd-alignment` (whole-CV check that key requirements in the target request are addressed honestly using real vault experience).
2. **`executive-1p.yaml`** (*Executive Summary — 1-Page*):
   - Template: `executive-navy`
   - `maxPages: 1`, `requiredSections: ["summary", "experience"]`, `strictDateFidelity: true`, `maxTurns: 3`
   - `defaultSectionOrder`: `["summary", "experience", "earlierCareer", "skills", "education"]`
   - Directives tuned for VP / Director / CTO / Head of Engineering 1-page briefs: strategic scope, org/budget/delivery outcomes, aggressive compression of older roles into `earlierCareer`, concise 2–3 bullets per recent role.
   - `fuzzyRules`: `executive-framing`, `concise-1p-density`, `jd-alignment`.
3. **`advisory-creative.yaml`** (*Advisory / Consulting / Portfolio Bio*):
   - Template: `editorial-slate`
   - `maxPages: 2`, `requiredSections: ["summary", "experience"]`, `strictDateFidelity: true`, `maxTurns: 3`
   - Directives encouraging narrative positioning, optional `customSections` (e.g., `prose` leadership philosophy, `cards` selected engagements/speaking, `keyValue` advisory domains), and tailored storytelling without exaggeration.
   - `fuzzyRules`: `advisory-positioning`, `authentic-voice`, `jd-alignment`.

### 4.2 `VaultRepository` Extensions (`src/core/vault/repository.ts`)
Mirror Phase 2's resilient career vault patterns for rulesets:
- **`listRulesetsSafe()`**: Returns `{ rulesets: RulesetRecord[]; warnings: VaultWarning[] }` sorted alphabetically by `id` without crashing if one YAML file is malformed.
- **`deleteRuleset(id: string)`**: Deletes `rulesets/<id>.yaml` (throws `VaultItemNotFoundError` if absent).
- **Raw ruleset repair (`rulesets/` allowlist)**:
  - `assertAllowedRulesetPath(path)` permitting strictly `rulesets/<slug>.yaml`.
  - `readRawRulesetFile(id)` returning raw YAML string or `null`.
  - `writeRawRulesetFile(id, rawContent)` writing the raw file and returning live Zod validation status (`{ valid: boolean; error?: string; ruleset?: RulesetRecord }`) so broken YAML can be fixed directly in the browser.
- Update `loadVaultSummary()` to surface any malformed `rulesets/*.yaml` warnings alongside `career/` warnings (preserving existing summary fields).

---

## 5. Provider-Agnostic Decision Model Layer (`src/core/decision/`)

### 5.1 Configuration & `.env` Variables
Extend `.env.example` with optional Decision Model configuration:

```dotenv
# Optional dedicated Decision Model for Phase 3 factual fidelity & fuzzy rule evaluation.
# Supported providers:
#   google-decisions:gemini-decision-1   (uses GOOGLE_GENERATIVE_AI_API_KEY)
#   typesafe:typesafe/jev-1.14           (uses TYPESAFE_API_KEY)
# When unset, Phase 3 automatically falls back to LLM_MODEL_JUDGE (or LLM_MODEL_DEFAULT)
# using structured generative evaluation.
LLM_MODEL_DECISION=

# TypeSafe AI Jev credentials (only needed when using typesafe:* decision models)
TYPESAFE_API_KEY=

# Optional endpoint overrides for proxies / gateways
# GOOGLE_DECISIONS_BASE_URL=https://generativelanguage.googleapis.com/v1beta/decisions:create
# TYPESAFE_BASE_URL=https://api.typesafe.ai/v1/systemone
```

- **Resolution Rules**:
  1. If `LLM_MODEL_DECISION` is set: parse `<provider>:<model-id>` (splitting on first `:` only, preserving colons if any).
     - `google-decisions`: requires `GOOGLE_GENERATIVE_AI_API_KEY`.
     - `typesafe`: requires `TYPESAFE_API_KEY`.
     - If `LLM_MODEL_DECISION` is explicitly set but invalid or missing its API key, surface `configured: false` with a clear `reason` (do **not** silently swallow an explicit misconfiguration—fail loudly with `503` so the user knows their decision key is missing!).
  2. If `LLM_MODEL_DECISION` is unset/empty: automatically fall back to `llmRegistry.getModel("judge")` via `GenerativeJudgeFallbackAdapter` (`evaluatorMode: "judge-fallback"`).
  3. If neither `LLM_MODEL_DECISION` nor `judge` (nor `LLM_MODEL_DEFAULT`) is configured: evaluator is `"unconfigured"` and `POST /api/generate` returns `503`.

### 5.2 Core `DecisionModel` Port (`src/core/decision/types.ts`)
Runtime-agnostic interface accepting an injected `fetch` (defaulting to global `fetch`) for deterministic unit testing and Cloudflare Workers compatibility:

```ts
export interface DecisionNoulQuestion {
  type: "noul";
  instructions: string;
  trueDescription?: string;
  falseDescription?: string;
}

export interface DecisionBatchRequest {
  /** Shared text context (e.g., source vault excerpts + written CV section). */
  context: string;
  /** Map of stable question keys → noul question definitions. */
  questions: Record<string, DecisionNoulQuestion>;
  signal?: AbortSignal;
}

export interface DecisionNoulAnswer {
  type: "noul";
  /** Calibrated probability in [0, 1] that the question statement is TRUE. */
  noul: number;
  confidence?: number;
  /** Present only when executed via generative judge fallback. */
  rationale?: string;
}

export interface DecisionBatchResult {
  answers: Record<string, DecisionNoulAnswer>;
  usage: {
    inputTokens: number;
    outputTokens: number;
    providerReportedCostUsd?: number;
    durationMs: number;
  };
  evaluatorKind: "decision-model" | "judge-fallback";
  provider: LlmProviderId;
  modelId: string;
}

export interface DecisionModel {
  readonly provider: LlmProviderId;
  readonly modelId: string;
  readonly evaluatorKind: "decision-model" | "judge-fallback";
  evaluate(request: DecisionBatchRequest): Promise<DecisionBatchResult>;
}
```

### 5.3 Adapters
1. **Gemini Decisions API (`src/core/decision/google-decisions.ts`)**:
   - Sends `POST` to `env.GOOGLE_DECISIONS_BASE_URL ?? "https://generativelanguage.googleapis.com/v1beta/decisions:create"` with headers `Content-Type: application/json` and `x-goog-api-key: <GOOGLE_GENERATIVE_AI_API_KEY>`.
   - Payload:
     ```json
     {
       "model": "gemini-decision-1",
       "input": "<context>",
       "questions": {
         "<key>": {
           "type": "noul",
           "instructions": "...",
           "criteria": {
             "true_description": "...",
             "false_description": "..."
           }
         }
       }
     }
     ```
     *(Omit `criteria` when neither `trueDescription` nor `falseDescription` is set.)*
   - Validates response with Zod (`answers[key].noul` clamped/verified in `[0, 1]`, optional `confidence`, `usageMetadata.inputTokenCount`, `outputTokenCount: 0`).
   - Throws structured `DecisionProviderError` on non-2xx HTTP responses or malformed payloads (including HTTP status & truncated error body, never leaking API keys).

2. **TypeSafe AI Jev (`src/core/decision/typesafe-jev.ts`)**:
   - Sends `POST` to `env.TYPESAFE_BASE_URL ?? "https://api.typesafe.ai/v1/systemone"` with headers `Content-Type: application/json` and `Authorization: Bearer <TYPESAFE_API_KEY>`.
   - Payload:
     ```json
     {
       "model": "typesafe/jev-1.14",
       "state": "<context>",
       "questions": {
         "<key>": {
           "type": "noul",
           "instructions": "..."
         }
       }
     }
     ```
     *(When `trueDescription` / `falseDescription` are provided, fold them concisely into `instructions` if Jev's `noul` schema does not accept nested `criteria`, keeping prompt semantics lossless across both providers.)*
   - Validates response with Zod (`answers[key].noul`, `usage.input_tokens`, `usage.output_tokens`, optional `usage.cost` mapped directly to `providerReportedCostUsd` so `UsageTracker` records exact provider cost with `costSource: "provider"`).

3. **Generative Judge Fallback (`src/core/decision/judge-fallback.ts`)**:
   - Wraps `llmRegistry.getModel("judge")` using AI SDK v7 `generateText` + `Output.object(...)`.
   - Prompts the judge model with the exact same `context` and `questions` dictionary, requesting for each question key `{ probability: number (0..1), rationale: string }`.
   - Returns `evaluatorKind: "judge-fallback"` with `noul: probability` and `rationale`, letting the entire Phase 3 evaluation & 3-band threshold pipeline run identically for users without a Gemini Decisions or TypeSafe API key.

### 5.4 Pricing & Metering Integration (`src/core/llm/pricing.ts` & `UsageTracker`)
- Add built-in static rates to `BUILTIN_MODEL_PRICING`:
  - `"gemini-decision-1": { inputPer1M: 0.1, outputPer1M: 0 }`
  - `"typesafe/jev": { inputPer1M: 0.042, outputPer1M: 0 }`
- Every Decision Model batch call records a `LlmUsageEvent` via `usageTracker.record(...)` with:
  - `role: "decision"` (or `"judge"` when using `judge-fallback`)
  - `operation: "cv-fidelity-check"` or `"cv-fuzzy-check"`
  - `provider`, `modelId`, `inputTokens`, `outputTokens`, `providerMetadata` (carrying `providerReportedCostUsd` when present), `durationMs`.
- Extend `GET /api/llm/status` response to include `roles.decision` and top-level `evaluator: { mode: "decision-model" | "judge-fallback" | "unconfigured", provider?, modelId?, reason? }` (backwards-compatible with Phase 2 callers).

---

## 6. Automated Evaluation & Refinement Engine (`src/core/engine/`)

All engine modules are 100% pure / dependency-injected (`VaultRepository`, `PdfRenderer`, `LlmRegistry`, `DecisionRegistry`, `UsageTracker`) and contain zero Node-only APIs.

### 6.1 Programmatic Deterministic Checkers (`src/core/engine/deterministic.ts`)
Runs on every generated `CvDocument`:

1. **`schema-valid`**:
   - Validates the candidate with `CvDocumentSchema.safeParse(cv)`. (Serves as a belt-and-suspenders guard and supports Phase 4 direct edits.)
2. **`max-pages`**:
   - Always renders the CV via `renderCvToHtml(cv, templateId, { showSchema: false })` → `pdfRenderer.renderHtmlToPdf(html)` to obtain exact `pageCount`.
   - If `ruleset.deterministicRules.maxPages` is defined: passes iff `pageCount <= maxPages`.
   - On failure, emits an actionable message, e.g.: `"Rendered PDF is 3 pages, exceeding the ruleset limit of 2 pages. Tighten bullet length, trim less-relevant older bullets, or compress earlier roles into earlierCareer."`
3. **`required-sections`**:
   - For each key in `ruleset.deterministicRules.requiredSections ?? []`:
     - Built-in key: checks `isSectionPopulated(cv, key)` from `src/core/templates/order.ts`.
     - Custom key (`custom:<slug>`): checks that `cv.customSections` contains an entry with `id === slug`.
   - Lists any missing section keys clearly in `details`.
4. **`strict-date-fidelity`** *(runs when `ruleset.deterministicRules.strictDateFidelity === true`)*:
   - Compares `cv.experience` items against `vaultRoles` (via `matchExperienceRoleToVault` from `source-matcher.ts`):
     - Flags any `cv.experience[i]` that matches no vault role (`"Experience #2 ('Foo Corp') does not match any role in career/roles/*.md"`).
     - For matched roles, verifies exact `startDate` and `endDate` (including `undefined` = present) and normalized `company` match; flags exact diffs (e.g., `"Experience #1 ('Example Widget Corp'): startDate '2021-01' does not match vault '2021-03'"`).
   - When `career/profile.yaml` exists, verifies `cv.header.fullName` and `cv.header.contact.email` match `profile.yaml` (case-insensitive trim).
   - Leaves softer semantic checks (title inflation, responsibility exaggeration, `earlierCareer` phrasing) to the Decision Model factual fidelity checks below.

### 6.2 Hybrid Source Matcher (`src/core/engine/source-matcher.ts`)
Pairs each generated CV section with its most relevant career vault source files so per-section Decision Model calls are tightly focused:

| CV Section | Matched Vault Sources |
| :--- | :--- |
| `header` | `career/profile.yaml` |
| `experience[i]` | Best-matching `career/roles/<id>.md` (scored by normalized company match, date overlap, and title token overlap) **plus** every `career/entries/<entryId>.md` whose `roleIds` includes `<id>` (plus `career/profile.yaml` for name/skills context). If no role matches above threshold, fall back to all `career/roles/*.md` so the decision model can confirm whether the role was invented. |
| `earlierCareer` | `career/roles/*.md` not already matched by `cv.experience` (or all roles if ambiguous). |
| `projects` | `career/entries/*.md` (especially `kind === "project"` or title/URL overlap) + all `career/roles/*.md` summaries. |
| `summary`, `skills`, `customSections[i]` | Full serialized vault context (`profile.yaml`, all `roles/*.md`, all `entries/*.md`) since these synthesize across the full career. |
| `education`, `certifications` | `career/profile.yaml` (education/certifications lists) + relevant entries if any. |

Every matched section carries explicit `sourcePaths: string[]` (e.g., `["career/roles/2021-example-widgets.md", "career/entries/widget-migration.md"]`), rendered cleanly in the UI so the user knows exactly which source files each check compared against.

### 6.3 Built-In Per-Section Factual Fidelity `noul` Suite (`src/core/engine/fidelity.ts`)
When `ruleset.fidelityChecks.enabled` is `true` (default), the following curated `noul` questions run on every populated CV section (filtered to applicable section kinds):

| Check ID | Applies To | Polarity | Question (`instructions`) | `trueDescription` / `falseDescription` |
| :--- | :--- | :--- | :--- | :--- |
| `accurate-dates` | `experience`, `earlierCareer`, `education`, `certifications`, `projects` | `positive` | Are all dates and date ranges in this CV section factually consistent with the source career files? | True: Every start date, end date, year, or range matches or accurately summarizes the source files. False: Any date is altered, extended, fabricated, or contradicts the source files. |
| `no-job-function-exaggeration` | `experience`, `earlierCareer`, `summary`, `custom` | `negative` | Does this CV section contain any unjustifiable exaggeration of job title, seniority, authority, or job function compared to the source career files? | True: The section inflates scope, leadership authority, title, or ownership beyond what the source files reasonably support. False: Framing is faithful to the candidate's actual role and scope (concise polishing is acceptable). |
| `supported-metrics-claims` | `experience`, `summary`, `projects`, `custom` | `positive` | Are all concrete metrics, numbers, scale claims, and outcomes in this CV section supported by the source career files? | True: Every number, percentage, team size, revenue/latency figure, or outcome traces back to the source files (or no specific metrics are claimed). False: One or more metrics or outcomes appear invented or materially distorted. |
| `supported-skills-tools` | `experience`, `skills`, `projects`, `summary` | `positive` | Are all technologies, tools, methodologies, and skills mentioned in this CV section supported by the source career files? | True: Every listed skill, language, framework, or platform appears in or is directly evidenced by the source files. False: Unmentioned or fabricated skills/technologies are claimed. |
| `no-invented-facts` | All sections | `negative` | Does this CV section introduce any companies, projects, awards, degrees, certifications, or factual claims that are absent from the source career files? | True: The section states concrete facts, entities, or credentials not grounded in the source material. False: All factual assertions are grounded in the source career files. |

Rulesets can override `enabled`, `autoReviseThreshold`, or `passThreshold` for any built-in check ID under `ruleset.fidelityChecks.overrides`, and can also add custom section-scoped (`scope: "section"`) or CV-scoped (`scope: "cv"`) rules in `ruleset.fuzzyRules`.

### 6.4 3-Band Classification & Hybrid Execution
For every `noul` answer returned by the Decision Model:

```ts
const passScore =
  rule.polarity === "positive" ? answer.noul : 1 - answer.noul;

const band: EvaluationBand =
  passScore < rule.autoReviseThreshold
    ? "fail"      // default: passScore < 0.25 (very high-confidence violation → auto-revise)
    : passScore < rule.passThreshold
      ? "review"  // default: 0.25 <= passScore < 0.75 (highlight for human review)
      : "pass";   // default: passScore >= 0.75 (clean pass)
```

**Execution Flow per Turn (`evaluateCv`)**:
Run in parallel via `Promise.all`:
1. **Programmatic deterministic checks** (including Playwright/`pdf-lib` PDF render for exact `pageCount`).
2. **Per-section fidelity + section-scoped `fuzzyRules` calls**: One `decisionModel.evaluate(...)` batch call per populated CV section (all sections evaluated concurrently in `Promise.all`), where `context` contains:
   - The matched vault source files (clearly delimited under `## Source Career Files`)
   - The single written CV section rendered as clean structured text (under `## Written CV Section`)
3. **Whole-CV global `fuzzyRules` call** *(when `ruleset.fuzzyRules` contains ≥ 1 rule with `scope: "cv"`)*: One `decisionModel.evaluate(...)` batch call where `context` contains:
   - Target request (JD / prompt) + ad-hoc directives
   - Ruleset directives
   - Full written CV (structured text representation)
   - Evaluated concurrently alongside the per-section calls!

> **Wall-Clock Speed**: Because deterministic PDF rendering (~200ms), all per-section decision calls (~200ms parallel), and the global fuzzy decision call (~200ms parallel) execute concurrently via `Promise.all`, an entire evaluation turn completes in well under 1 second with Gemini Decisions API or TypeSafe Jev.

### 6.5 Drafting & Revision Prompts (`src/core/engine/drafter.ts`)
Both functions use `llmRegistry.getModel("draft")`, AI SDK v7 `generateText({ model, output: Output.object({ schema: CvDocumentSchema }), ... })`, and record usage via `usageTracker.record({ role: "draft", operation: "cv-draft" | "cv-revise", ... })`:

1. **`draftCv(params)`**:
   - **System Prompt** (structured for provider prompt caching — static instructions + deterministic `serializeCareerVaultContext(vaultRepo)` first):
     - Strict factual grounding rules: use only facts, dates, companies, roles, metrics, and skills present in the Career Vault; never invent dates, titles, numbers, or technologies.
     - Schema guidance: explain `earlierCareer` compression, clarifiers (`dateNote`, `companyContext`, `note`), `customSections` kinds, and `sectionOrder` (honoring `ruleset.defaultSectionOrder` unless overridden by directives).
     - Target page budget hint: explicitly state `ruleset.deterministicRules.maxPages` (e.g., *"Target fits cleanly within 2 A4 pages"*).
   - **User Prompt**:
     - Ruleset name, description, and `ruleset.directives`
     - Target request (JD / title / prompt)
     - Optional `adHocDirectives`
     - Summary of deterministic & qualitative expectations so Turn 1 gets close on the first shot.

2. **`reviseCv(params)`**:
   - Accepts `{ vaultContext, ruleset, request, adHocDirectives, previousCv, revisionItems, customInstruction?, signal }`.
   - **Important Phase 3 Rule**: During the automated loop, `revisionItems` contains **ONLY**:
     - Failed deterministic checks (`passed === false`) with their exact details (e.g., exact PDF page count vs. `maxPages`, missing sections, exact date mismatch diffs).
     - High-confidence Decision Model `fail` findings (`band === "fail"`, i.e., `passScore < autoReviseThreshold`), formatted with:
       - Section anchor (`sectionRef.label`)
       - Matched vault source file paths (`sourcePaths`)
       - Question & criteria (`question`, `trueDescription`/`falseDescription`)
       - Calibrated probability (`rawNoul` / `passScore`)
   - **`review`-band findings (`0.25 ≤ passScore < 0.75`) are explicitly EXCLUDED from automated revision prompts** so the LLM does not churn acceptable content.
   - **Phase 4 Hook**: Because `reviseCv` simply accepts an array of `revisionItems` plus optional `customInstruction`, Phase 4's CV Studio can pass human-selected `review`-band items and user chat/inline annotations directly into `reviseCv` with zero engine refactoring!

### 6.6 Multi-Turn Loop & Best-Turn Selection (`src/core/engine/loop.ts`, `selector.ts`)

```text
Turn 1: draftCv() → emit turn:drafted → evaluateCv() → emit turn:evaluated
  │
  ├─ If !evaluation.autoRevisionNeeded → emit run:complete (status: "passed")
  ├─ If turnIndex >= maxTurns          → selectBestTurn(turns) → emit run:complete (status: "max_turns_reached")
  ├─ If signal.aborted                 → selectBestTurn(turns) → emit run:complete (status: "aborted")
  └─ Else: Turn N+1: reviseCv(only deterministic fails + decision fail-band items) → repeat
```

**Deterministic `selectBestTurn(turns)` Comparator** (`src/core/engine/selector.ts`):
Ranks candidate turns lexicographically (lower is better for failure counts, higher is better for pass score):
1. Fewest `deterministicFailed` (hard constraints like `maxPages`, schema, required sections win first)
2. Fewest `decisionFailed` (high-confidence factual/rule violations)
3. Fewest `decisionReview` (fewer borderline human-focus flags)
4. Highest mean `passScore` across all `decisionFindings`
5. Highest `turnIndex` (tie-breaker prefers the latest revision)

---

## 7. Hono API Routes (`src/api/routes/`)

### 7.1 Rulesets API (`src/api/routes/rulesets.ts`)
Mounted on `createApp(...)`:
- **`GET /api/rulesets`**: Returns `{ rulesets: RulesetRecord[], warnings: VaultWarning[] }` via `vaultRepo.listRulesetsSafe()`.
- **`GET /api/rulesets/presets`**: Returns `{ presets: StarterRulesetPreset[] }` (id + full `Ruleset` data for the 3 starter presets).
- **`GET /api/rulesets/:id`**: Returns `{ id, data }` or `404`.
- **`POST /api/rulesets`**: Body `{ id: SlugSchema, data: RulesetSchema }`. Validates `template` exists in `getTemplate(...)` (returning `400` if unknown), checks slug collision (`409`), saves `rulesets/<id>.yaml`, returns `201`.
- **`PUT /api/rulesets/:id`**: Body `RulesetSchema`. Validates `template`, ensures ruleset exists (`404`), writes updated YAML, returns `200`.
- **`DELETE /api/rulesets/:id`**: Deletes `rulesets/<id>.yaml`, returns `200` (or `404`).
- **`GET /api/rulesets/:id/raw`**: Returns `{ id, path, raw }` (works even when the YAML file is malformed, enabling in-UI repair).
- **`PUT /api/rulesets/:id/raw`**: Body `{ raw: string }`. Writes raw YAML via `vaultRepo.writeRawRulesetFile` and returns `{ id, path, valid, error?, ruleset? }`.

### 7.2 Generation SSE API (`src/api/routes/generate.ts`)
- **`POST /api/generate`**:
  - Validates JSON body against `GenerateCvRequestSchema` (`400` on invalid payload).
  - Loads ruleset via `vaultRepo.getRuleset(rulesetId)` (`404` if not found).
  - Resolves `templateId = body.templateId ?? ruleset.template` and validates via `getTemplate(templateId)` (`400` if unknown).
  - Verifies both `draft` LLM role and the active evaluator (`decision` or `judge` fallback) are configured before opening the stream — returning HTTP **`503`** JSON `{ error, missingRoles: [...] }` if either is unconfigured.
  - Verifies the career vault has at least one role (`vaultRepo.listRolesSafe()`); returns `400` with a helpful message if the vault has zero roles to draft from.
  - Opens a `text/event-stream` SSE response via Hono's `streamSSE`:
    - Wires an `AbortController` to `stream.onAbort(...)` (and `c.req.raw.signal`) so clicking **Stop** in the UI immediately cancels in-flight LLM/decision calls and terminates the loop cleanly.
    - Emits JSON-serialized `GenerateSseEvent` frames (`event: <type>`, `data: <json>`).
    - Catches mid-stream provider errors gracefully, emitting `run:error` rather than dropping the connection silently.

### 7.3 App & Local Wiring (`src/api/app.ts`, `src/entry/local.ts`)
- Add `decisionRegistry?: DecisionRegistry` to `AppDeps` (optional, defaulting to `createDecisionRegistry({}, llmRegistry)` so Phase 1–2 tests remain 100% backwards-compatible).
- Wire `createDecisionRegistry(process.env, llmRegistry)` in `src/entry/local.ts`.

---

## 8. Frontend UI (`src/web/`)

### 8.1 Navigation Updates (`NavBar.tsx` & `App.tsx`)
Update top navigation to:
1. **Vault** (`/vault`, default `/`)
2. **Brain-Dump** (`/intake/brain-dump`)
3. **Interviewer** (`/intake/interviewer`)
4. **Rulesets** (`/rulesets`) — shows amber warning badge if malformed ruleset YAML exists
5. **Generate** (`/generate`)
6. **Preview** (`/preview`)
7. **Spend Pill** + `UsageDrawer` (automatically reflects `draft`, `decision`, and `judge` calls!)

### 8.2 Rulesets Page (`src/web/pages/RulesetsPage.tsx`)
Mirrors the clean master-detail UX of `VaultPage.tsx`:
- **Top Warnings Banner**: Lists any malformed `rulesets/*.yaml` with **"Fix in Raw Editor"** action.
- **Left Sidebar**:
  - List of saved rulesets (showing `name`, `id`, template badge, `maxPages` badge, and fuzzy rule count).
  - **"+ New Ruleset"** button and **"New from Preset ▾"** menu (`Principal Engineer (2-Page)`, `Executive Summary (1-Page)`, `Advisory / Creative Bio`).
- **Right Editor**:
  - Header actions: **Save**, **Raw YAML** toggle (with live validation feedback), **Delete** (with confirmation).
  - Slug input (editable + auto-suggested on create, read-only badge `rulesets/<id>.yaml` on edit).
  - **Core Settings**: `name`, `description`, `template` dropdown (populated dynamically from `listTemplates()`), `maxTurns` (1–6), `defaultSectionOrder` (reorderable/toggleable list of built-in sections + optional `custom:<slug>` entries).
  - **Directives**: Multi-line editor for generation directives.
  - **Deterministic Rules**: `maxPages` numeric input, `requiredSections` multi-select checkboxes, `strictDateFidelity` toggle.
  - **Factual Fidelity (`noul`) Checks**: Master toggle (`enabled`), default `autoReviseThreshold` (default `0.25`) and `passThreshold` (default `0.75`) sliders/inputs, and an expandable table of the 5 built-in fidelity questions showing each question's polarity, criteria, and per-check enable/threshold overrides.
  - **Qualitative Rules (`fuzzyRules`)**: Add/edit/remove rules with `id`, `description`, `criterion`, `polarity` (`positive` / `negative`), `scope` (`cv` / `section`), optional `trueDescription` / `falseDescription`, and `autoReviseThreshold` / `passThreshold`.
- Unsaved-changes guard when switching rulesets or toggling Structured ↔ Raw YAML.

### 8.3 Generate CV Page (`src/web/pages/GeneratePage.tsx`)
Designed for transparent, inspectable automated refinement (and easy visual evolution into Phase 4's CV Studio):

1. **Top Status & Request Composer**:
   - Displays `LlmStatusBanner` if `draft` or evaluator is unconfigured; otherwise displays compact active-model pills (e.g., `Draft: anthropic/claude-sonnet-4-5` · `Evaluator: google-decisions/gemini-decision-1` or `Evaluator: judge-fallback (claude-haiku-4-5)`).
   - **Ruleset selector** (showing template, `maxPages`, and rules summary, with a quick link to edit in `/rulesets`).
   - **Target Request textarea** (paste a job description, target job title, or general prompt).
   - **Ad-hoc Directives** (collapsible/optional textarea for one-off instructions).
   - **Run Overrides** (collapsible inline controls): Template override (`listTemplates()`), Max Turns override (`1–6`).
   - Primary action: **"Generate CV"** button (switches to **"Stop Run"** calling `AbortController.abort()` while streaming).

2. **Live Turn Timeline (`TurnTimeline.tsx`)**:
   - Horizontal strip of turn pills updating live as SSE events arrive:
     - Shows `Turn 1`, `Turn 2`, ..., live spinner during drafting/evaluating, status icon (`Pass`, `Auto-Revise`, `Needs Focus`), exact PDF page count (`2/2p`), and turn cost (`~$0.021`).
     - When `run:complete` fires, highlights the auto-selected turn with a **`Best`** badge (and displays a clear banner if `status === "max_turns_reached"` or `"aborted"`).
   - Clicking any turn switches both the Evaluation Panel and the Live Preview to that turn's snapshot.

3. **Split Results Workspace**:
   - **Left Pane — `EvaluationPanel.tsx`**:
     - **Run Summary Bar**: Final status badge, exact PDF page count vs. `maxPages`, counts for Deterministic Failed / Auto-Revise Failed / **Human Focus (`review`)** / Passed, and total run token + USD cost.
     - **Deterministic Checks Card**: Pass/fail pills for `schema-valid`, `max-pages`, `required-sections`, and `strict-date-fidelity`, expanding exact details when failed.
     - **Areas Needing Human Focus (`review` band — `0.25 ≤ passScore < 0.75`)** *(amber highlighted section, expanded by default)*:
       - Grouped by CV section (`sectionRef.label`).
       - Each item displays the question, calibrated `passScore` visual bar (showing `0.25` auto-revise and `0.75` pass tick marks), raw `noul` probability, polarity, and clickable/labeled `sourcePaths` chips showing which vault files were checked.
       - Subtle footer note indicating that these items intentionally did not trigger auto-revision and will become selectively actionable in Phase 4 CV Studio.
     - **Auto-Revise Violations (`fail` band — `< 0.25`)** *(red section, expanded when non-empty)*: Shows exact violations fed back to the reviser LLM (and on Turn 2+, what the previous turn revised).
     - **Passing Checks (`pass` band — `≥ 0.75`)** *(collapsed by default with count badge, expandable to inspect every score)*.
   - **Right Pane — Live Deterministic Preview**:
     - Renders the selected turn's `CvDocument` synchronously in the browser via `renderCvToHtml` into `<iframe srcDoc={html} />` (updates immediately on `turn:drafted` before evaluation even finishes!).
     - Toolbar: active template selector (allows instant visual comparison without re-running the LLM), **Schema Overlay** toggle, and **"Download PDF"** button (`POST /api/render/pdf` displaying exact `X-Page-Count`).
     - *(Note: Saving to `outputs/<slug>/`, direct field editing, and interactive human revision are intentionally deferred to Phase 4.)*

---

## 9. Verification & Test Plan

All automated tests run via `pnpm test` with **zero live network, LLM, or Decision API calls**:

1. **Decision Model Layer Tests (`tests/decision.test.ts`)**:
   - Config parsing for `google-decisions:gemini-decision-1` and `typesafe:typesafe/jev-1.14`, missing-key error reporting, and automatic fallback to `judge` role when `LLM_MODEL_DECISION` is unset.
   - `GoogleDecisionsAdapter` with mocked `fetch`: verifies endpoint URL, `x-goog-api-key` header, `noul` + `criteria` request payload, probability/confidence parsing, `usageMetadata` extraction, and error handling on HTTP 4xx/5xx.
   - `TypeSafeJevAdapter` with mocked `fetch`: verifies `Authorization: Bearer` header, `{ model, state, questions }` payload, `answers[key].noul` parsing, and `usage.cost` → `providerReportedCostUsd` mapping (`costSource: "provider"`).
   - `GenerativeJudgeFallbackAdapter` with `MockLanguageModelV4`: verifies structured probability + rationale mapping and `evaluatorKind: "judge-fallback"`.
   - Pricing & `UsageTracker` integration: confirms `gemini-decision-1` (`$0.10/1M in, $0 out`) and `typesafe/jev` (`$0.042/1M in, $0 out` or exact provider cost) record cleanly into `usage/YYYY-MM.jsonl`.

2. **Deterministic, Source-Matcher & Fidelity Checker Tests (`tests/engine-checks.test.ts`)**:
   - Programmatic checkers: `schema-valid`, `max-pages` (passing & overflowing using mock `PdfRenderer`), `required-sections` (built-in & `custom:*`), and `strict-date-fidelity` (matching roles, catching altered `startDate`/`endDate`, unmatched invented role, profile name/email mismatch).
   - `source-matcher`: verifies `experience[i]` pairs with the right `career/roles/*.md` + linked `career/entries/*.md` and falls back cleanly when unmatched.
   - 3-band classification: verifies both `"positive"` and `"negative"` polarity normalization (`passScore < 0.25 → fail`, `0.25 <= passScore < 0.75 → review`, `passScore >= 0.75 → pass`) and per-rule ruleset threshold overrides + disabled built-in checks.
   - Hybrid runner: confirms parallel per-section fidelity calls (each receiving only its matched sources + section text) plus one whole-CV call for global `fuzzyRules`.

3. **Multi-Turn Engine Loop Tests (`tests/engine-loop.test.ts`)**:
   - **Early convergence**: Turn 1 fails `max-pages` + one `fail`-band fidelity check (`passScore = 0.12`) and has two `review`-band items (`0.55`, `0.62`); verifies Turn 2 revision prompt includes ONLY the deterministic fail + `0.12` fail (excluding both `review` items); Turn 2 passes all auto-revise checks → loop stops at Turn 2 with `status: "passed"`.
   - **Regression & best-turn selection**: Turn 1 has 0 deterministic fails / 1 decision fail; Turn 2 fixes decision fail but overflows `maxPages` (1 deterministic fail) at `maxTurns = 2` → `selectBestTurn` selects Turn 1 (`bestTurnIndex = 1`) and `status: "max_turns_reached"`.
   - **Abort handling**: Triggering `AbortController.abort()` mid-run stops the loop cleanly and emits `run:complete` with `status: "aborted"`.

4. **Phase 3 API Integration Tests (`tests/api-phase3.test.ts`)**:
   - Rulesets CRUD lifecycle (`GET`, `POST`, `PUT`, `DELETE`, `409` duplicate slug, `400` unknown template, `404` missing ruleset).
   - Raw ruleset repair (`GET/PUT /api/rulesets/:id/raw`) on an intentionally malformed YAML file and warning surfacing in `GET /api/rulesets` + `GET /api/vault/summary`.
   - `GET /api/rulesets/presets` returning all 3 validated starter presets.
   - `GET /api/llm/status` reporting `decision-model`, `judge-fallback`, and `unconfigured` evaluator modes without exposing any API keys.
   - `POST /api/generate`: `503` when `draft` or evaluator is unconfigured; `400` on empty vault or invalid payload; full `200` SSE stream with mocked `LlmRegistry`, `DecisionRegistry`, and `PdfRenderer` emitting the ordered event lifecycle (`run:start` → `turn:drafting` → `turn:drafted` → `turn:evaluating` → `turn:evaluated` → `run:complete`).

5. **Manual Smoke Check**:
   - Run `pnpm check`, `pnpm test`, `pnpm build`, and `pnpm dev`.
   - In `/rulesets`: verify starter presets load, create a new ruleset from `Executive Summary (1-Page)`, edit thresholds/rules, toggle Raw YAML to repair a deliberate typo, and delete a test ruleset.
   - In `/generate`: run a real generation against `data.example/` (or personal `data/`) with `LLM_MODEL_DRAFT` + `LLM_MODEL_DECISION=google-decisions:gemini-decision-1` (and separately verify `judge-fallback` with `LLM_MODEL_DECISION` unset):
     - Confirm live SSE turn progression, live preview updates on `turn:drafted`, deterministic PDF page counts, highlighted `review`-band human focus cards with matched source chips, PDF download, and metered spend in the navbar **Usage Drawer**.
