# Phase 2 Specification: Career Vault UI & LLM-Assisted Experience Capture (Intake)

This specification covers **Phase 2** of **tlcv** (*`tl;cv`*) from [implementation_phases.md](../implementation_phases.md), building directly on the Phase 1 foundation summarized in [phase_1/implementation.md](../phase_1/implementation.md). It introduces the provider-agnostic LLM layer with built-in API cost monitoring, a full Career Vault CRUD web UI, and two unified LLM-assisted intake workflows (**Inbox / Brain-Dump Mode** and **Conversational Interviewer Mode**) backed by a shared staged-proposal review and apply flow.

---

## Executive Summary

### What Phase 2 Delivers
Phase 2 turns the Phase 1 file-backed vault into a complete personal career knowledge manager powered by optional LLM assistance:
1. **Provider-Agnostic LLM Layer + Cost Monitoring**: A runtime-agnostic Vercel AI SDK layer (`intake`, `draft`, `judge` roles) with automatic per-call token and USD cost tracking stored in monthly JSONL logs via `VaultStore` and surfaced in the UI.
2. **Career Vault Web UI**: Full CRUD for `profile.yaml`, `roles/*.md`, and `entries/*.md` with structured forms, Markdown Write/Preview, Raw Source in-UI repair for malformed files, and `needsRefinement` surfacing.
3. **Inbox / Brain-Dump Mode**: Paste raw text/Markdown or upload `.md`/`.txt` files to extract multi-item creates and merges/updates against the existing vault.
4. **Conversational Interviewer Mode**: Streaming chat (fresh or launched from any existing Role/Entry via *"Refine with Interviewer"*) that live-stages proposed vault changes via tool calls into a shared review/diff/apply panel.

### Crucial Design Decisions
| Area | Decision | Rationale |
| :--- | :--- | :--- |
| **LLM Providers & Config** | Support `anthropic`, `openai`, `google`, and `openai-compatible` (OpenRouter, Ollama, vLLM) via `.env` `provider:model` strings + `LLM_MODEL_DEFAULT` fallback. | Covers all major cloud and local models with zero UI secret handling and clean parity with Cloudflare Workers secrets in Phase 6. |
| **API Cost Monitoring** | Central `UsageTracker` over `VaultStore` logging monthly JSONL shards (`usage/YYYY-MM.jsonl`), preferring provider-reported cost → `.env` overrides → built-in pricing table → `null` (unpriced), plus optional `LLM_MONTHLY_BUDGET_USD` soft warning. | Gives immediate spend visibility across Phase 2 intake and automatically covers Phase 3–4 multi-turn CV drafting/judge loops without adding a new storage adapter or storing prompt PII. |
| **Unified Staged Proposals** | Both Brain-Dump and Interviewer emit a single `VaultChangeSet` schema supporting `create` and `update` (with `bodyMode: "append" \| "replace"`), reviewed in one shared edit + diff + selective-apply UI (`POST /api/vault/apply`). | Eliminates duplicate review UX, prevents models from accidentally truncating long files when appending new details, guarantees the LLM never silently mutates `data/career/`, and lets users inspect exact YAML/Markdown diffs before committing. |
| **Brain-Dump Inputs** | Raw text/Markdown paste + `.md`/`.txt` file upload only (200 KB cap); defer binary `.pdf`/`.docx` parsing in Phase 2. | Keeps extraction uniformly compatible across every provider/model (including text-only local models) and avoids heavy Workers-incompatible parsers. |
| **Interviewer Mechanics** | Support both fresh interviews and *"Refine with Interviewer"* from any Role/Entry; inject a **compact vault manifest** upfront + a read-only `read_vault_item` tool for on-demand full bodies, plus a side-effect-free `stage_vault_changes` tool; chat state is ephemeral in browser `localStorage` only. | Keeps multi-turn chat prompts lean and prompt-cache friendly as the vault grows while preserving full visibility into existing records, keeps `data/` clean and Git-friendly (no noisy chat transcripts committed), and unifies refinement of `needsRefinement` entries. |
| **Vault Editor & Malformed Files** | Structured metadata forms + `react-markdown` Write/Preview tabs + **Raw Source** toggle backed by resilient `list*Safe()` repository methods and `career/`-scoped raw file endpoints. | Preserves the local-first, hand-editable workflow: a single hand-edited syntax typo never crashes the app and can be fixed directly in the browser. |
| **Slugs & Role Deletion** | Auto-suggested slugs editable on create, immutable in UI after save; deleting a role displays referencing entries with an opt-in (default-on) `roleIds` cleanup toggle. | Keeps filename-derived IDs stable for Git history while preventing silent dangling references across `entries/*.md`. |

### Key Assumptions & Constraints
- **Single-user, local-first concurrency**: Monthly JSONL usage appends and multi-file `applyVaultChanges` assume a single active user (no distributed locking required).
- **Full-context fits in window**: A single person's entire `career/` vault fits comfortably in modern LLM context windows, so intake passes full vault context rather than introducing RAG.
- **Zero-key resilience**: The app boots cleanly and the entire Career Vault UI + Template Preview work without any LLM provider configured; intake endpoints fail gracefully with `503`.
- **Cloudflare Workers readiness**: `src/core/` (including `llm/`, `usage.ts`, and `intake/`) contains zero Node-only imports and never reads `process.env` directly—configuration is injected via `LlmEnv` and storage goes strictly through `VaultStore`.
- **Cost accuracy**: Unless a provider returns exact cost in `providerMetadata`, USD amounts are **estimates** derived from static per-1M-token rates (editable via `.env` overrides); token counts are always exact as reported by the provider.
- **Zod v4 compatibility**: Phase 1 pins `zod@^4.6.7`; the chosen Vercel AI SDK version must support Zod v4 natively for structured outputs and tool schemas.

---

## 1. Objectives & Done Criteria

By the end of Phase 2:
1. A runtime-agnostic LLM layer (`src/core/llm/`) powered by the **Vercel AI SDK** supports **Anthropic**, **OpenAI**, **Google Gemini**, and **OpenAI-compatible** providers (covering OpenRouter, Ollama, and local gateways) with per-task model configuration (`intake`, `draft`, `judge`) and a shared `LLM_MODEL_DEFAULT` fallback via `.env`.
2. Every LLM call is automatically metered by a `VaultStore`-backed usage & cost tracker (`usage/YYYY-MM.jsonl`) reporting token counts and estimated/provider USD cost per call, per session, and across rolling windows (today / month / all-time) in the API and UI, with an optional soft monthly budget warning.
3. The Career Vault web UI allows browsing, creating, editing, and deleting `profile.yaml`, `roles/*.md`, and `entries/*.md` via structured forms + a Markdown editor with **Write / Preview** tabs + a **Raw Source** toggle (which also enables in-UI repair of malformed files surfaced in vault warnings).
4. Entries flagged `needsRefinement: true` are surfaced prominently with filter pills, counts, and a one-click **"Refine with Interviewer"** launch action (also available on any Role or Entry).
5. **Inbox / Brain-Dump Mode** accepts pasted text/Markdown or uploaded `.md`/`.txt` files, sends full current vault context to the `intake` LLM role, and stages proposed creates and merges/updates (profile patches, multiple roles, multiple entries) with flagged ambiguities for selective review, editing, diff inspection, and commit.
6. **Conversational Interviewer Mode** provides a streaming chat workflow (fresh interviews or targeted refinement of an existing role/entry) where the LLM stages proposed vault changes via tool calls into a live side-panel using the same review/diff/apply flow, with ephemeral session state persisted only in browser `localStorage` (never written to `data/`).
7. Phase 1's live **Template Preview** remains intact and accessible via top-level navigation, and the Career Vault UI remains 100% functional even when no LLM API key is configured.
8. `pnpm check`, `pnpm test` (with deterministic mocked LLM tests requiring zero external API calls), and `pnpm build` all pass cleanly.

---

## 2. Dependencies & Directory Additions

### 2.1 New Packages
- **LLM & Streaming Chat**:
  - `ai` (Vercel AI SDK core)
  - `@ai-sdk/react` (`useChat` hook for streaming Interviewer UI)
  - `@ai-sdk/anthropic`
  - `@ai-sdk/openai`
  - `@ai-sdk/google`
  - `@ai-sdk/openai-compatible` (supports OpenRouter, Ollama, vLLM, LM Studio, etc.)
- **Frontend Markdown Preview & Diffing**:
  - `react-markdown` (safe React-rendered Markdown preview with zero `dangerouslySetInnerHTML`)
  - `diff` (lightweight pure-JS line diff for staged update previews in the proposal review UI)

> **Zod v4 Compatibility Check**: Phase 1 uses `zod@^4.6.7`. When installing `ai` and `@ai-sdk/*`, pin a release with native Zod v4 support (`ai@^5` / `ai@^6` via Standard Schema / Zod v4 integration) and verify structured output + tool parameter schemas against `zod@4.6.x` in unit tests immediately during setup.

### 2.2 New & Updated Files

```text
tlcv/
├── .env.example                            # Extended with LLM_MODEL_* & provider key vars
├── src/
│   ├── shared/
│   │   ├── slug.ts                         # Deterministic slugify + role/entry slug helpers
│   │   └── schemas/
│   │       ├── intake.ts                   # VaultChangeSet, ProposedRoleChange, ProposedEntryChange, ProfilePatch
│   │       ├── usage.ts                    # LlmUsageEvent, LlmUsageSummary, LlmCostSource
│   │       └── index.ts                    # Export intake & usage schemas and types
│   ├── core/
│   │   ├── llm/
│   │   │   ├── types.ts                    # LlmRole, LlmProviderId, LlmEnv, LlmRegistry, LlmStatus
│   │   │   ├── config.ts                   # Parse provider:model strings, pricing overrides, budget config
│   │   │   ├── pricing.ts                  # Static per-1M-token USD pricing table & cost estimator
│   │   │   ├── usage.ts                    # VaultStore-backed monthly JSONL UsageTracker & aggregator
│   │   │   └── registry.ts                 # Runtime-agnostic AI SDK provider/model factory
│   │   ├── intake/
│   │   │   ├── context.ts                  # Full-context & compact-manifest career vault serializers for prompts
│   │   │   ├── normalize.ts                # Slug sanitization, collision safety, bodyMode resolution, ambiguity → needsRefinement
│   │   │   ├── brain-dump.ts               # Structured extraction runner (generateText + Output.object / generateObject)
│   │   │   └── interviewer.ts              # Streaming interview prompt, read_vault_item & stage_vault_changes tools, stream runner
│   │   └── vault/
│   │       └── repository.ts               # Add safe list, raw career file I/O, role references, delete cleanup, applyChanges
│   ├── api/
│   │   ├── app.ts                          # Wire vault CRUD, raw, apply, llm status/usage, and intake routes
│   │   └── routes/
│   │       ├── vault.ts                    # /api/vault/* routes
│   │       └── intake.ts                   # /api/llm/status, /api/llm/usage, /api/intake/*
│   ├── entry/
│   │   └── local.ts                        # Pass createLlmRegistry & UsageTracker into createApp(...)
│   └── web/
│       ├── App.tsx                         # App shell with top navigation & lightweight URL router
│       ├── lib/
│       │   ├── api.ts                      # Typed fetch helpers for /api/vault/*, /api/llm/*, /api/intake/*
│       │   └── router.ts                   # Lightweight History API pathname + search-params hook
│       ├── components/
│       │   ├── NavBar.tsx                  # Vault | Brain-Dump | Interviewer | Preview + refinement & spend pills
│       │   ├── UsageDrawer.tsx             # LLM token/cost summary, role/model breakdown & recent calls drawer
│       │   ├── MarkdownEditor.tsx          # Write / Preview tabs (react-markdown)
│       │   ├── TagListInput.tsx            # Reusable chip editor for skills, tags, links
│       │   ├── DiffViewer.tsx              # Line-level unified diff viewer for staged updates
│       │   ├── ProposalReviewPanel.tsx     # Shared staged VaultChangeSet editor, diff preview & Apply button
│       │   └── LlmStatusBanner.tsx         # Helpful setup guidance when intake LLM is unconfigured
│       └── pages/
│           ├── VaultPage.tsx               # Profile, Roles, Entries browser/editor + Warnings/Raw repair
│           ├── BrainDumpPage.tsx           # Paste + .md/.txt upload → ProposalReviewPanel
│           ├── InterviewerPage.tsx         # Split-pane streaming chat + live ProposalReviewPanel
│           └── TemplatePreviewPage.tsx     # Existing Phase 1 live preview (moved to /preview)
└── tests/
    ├── llm.test.ts                         # Config parsing, fallback resolution, pricing, usage ledger, status redaction
    ├── vault-phase2.test.ts                # Safe list, raw I/O guards, slugs, role refs, applyChanges
    ├── intake.test.ts                      # Context serializer, brain-dump & interviewer with mock models
    └── api-phase2.test.ts                  # Hono API integration tests for all new routes
```

---

## 3. Provider-Agnostic LLM Layer (`src/core/llm/`)

### 3.1 Runtime-Agnostic Design
To keep `src/core/` 100% Cloudflare Workers–compatible (Phase 6), `src/core/llm/` **never reads `process.env` directly**. Instead, `createLlmRegistry(env)` accepts a plain `LlmEnv` record (`Record<string, string | undefined>`), passed from `process.env` in `src/entry/local.ts` (and Workers `env` bindings in Phase 6).

### 3.2 Environment Variables & Model Syntax
Per-task roles are `LlmRole = "intake" | "draft" | "judge"`. Models are configured using `<provider>:<model-id>` syntax:

```dotenv
# Default model used when a role-specific override is unset
LLM_MODEL_DEFAULT=anthropic:claude-sonnet-4-5

# Optional per-role overrides
LLM_MODEL_INTAKE=anthropic:claude-haiku-4-5
LLM_MODEL_DRAFT=anthropic:claude-sonnet-4-5
LLM_MODEL_JUDGE=anthropic:claude-haiku-4-5

# Provider credentials (configure only the provider(s) you use)
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
GOOGLE_GENERATIVE_AI_API_KEY=

# OpenAI-compatible provider (e.g. OpenRouter, Ollama, LM Studio, vLLM)
OPENAI_COMPATIBLE_BASE_URL=
OPENAI_COMPATIBLE_API_KEY=
OPENAI_COMPATIBLE_NAME=openai-compatible

# Optional cost monitoring settings
# Soft monthly USD budget threshold for UI warnings (never blocks requests)
LLM_MONTHLY_BUDGET_USD=
# Optional JSON map overriding USD per 1M tokens:
# e.g. {"openai-compatible:llama3.2:latest":{"inputPer1M":0,"outputPer1M":0}}
LLM_PRICING_OVERRIDES_JSON=
```

### 3.3 Supported Providers & Resolution Rules
1. Supported `<provider>` prefixes:
   - `anthropic` → `@ai-sdk/anthropic` (`createAnthropic({ apiKey })`) — requires `ANTHROPIC_API_KEY`.
   - `openai` → `@ai-sdk/openai` (`createOpenAI({ apiKey })`) — requires `OPENAI_API_KEY`.
   - `google` → `@ai-sdk/google` (`createGoogleGenerativeAI({ apiKey })`) — requires `GOOGLE_GENERATIVE_AI_API_KEY`.
   - `openai-compatible` → `@ai-sdk/openai-compatible` (`createOpenAICompatible({ name, baseURL, apiKey })`) — requires `OPENAI_COMPATIBLE_BASE_URL` (`OPENAI_COMPATIBLE_API_KEY` optional, since local Ollama often needs no key).
2. Model string parsing splits on the **first** `:` only (`provider:modelId`), preserving colons inside model IDs (e.g. `openai-compatible:llama3.2:latest` or `openai-compatible:anthropic/claude-sonnet-4:free`).
3. Role lookup resolves `LLM_MODEL_<ROLE>` → fallback `LLM_MODEL_DEFAULT`.
4. **Graceful Unconfigured State**:
   - Server startup succeeds even if no `LLM_MODEL_*` or API key is configured.
   - `registry.getModel(role)` throws a typed `LlmNotConfiguredError` (mapped to HTTP `503 Service Unavailable` with an actionable message) if the role has no model spec or the selected provider is missing its required key/base URL.
   - `registry.getStatus()` returns a safe public summary (zero secrets):
     ```ts
     export interface LlmRoleStatus {
       role: LlmRole;
       configured: boolean;
       provider?: LlmProviderId;
       modelId?: string;
       reason?: string; // e.g. "Missing ANTHROPIC_API_KEY" or "No LLM_MODEL_INTAKE or LLM_MODEL_DEFAULT set"
     }
     ```
5. **Testability**: `createApp` accepts `llmRegistry: LlmRegistry` via `AppDeps`, allowing unit/API tests to inject a mock registry returning deterministic `MockLanguageModel` instances without touching the network.

### 3.4 LLM Usage & API Cost Monitoring (`src/core/llm/pricing.ts`, `src/core/llm/usage.ts`)
Because `tlcv` sends full career vault context on intake calls (and will execute multi-turn draft/judge/revise loops in Phases 3–4), every LLM invocation is centrally metered from Phase 2 onward.

1. **Event Schema (`src/shared/schemas/usage.ts`)**:
   ```ts
   export const LlmUsageEventSchema = z.object({
     id: z.string().min(1),
     timestamp: z.iso.datetime(),
     role: z.enum(["intake", "draft", "judge"]),
     operation: z.string().min(1), // e.g. "brain-dump", "interviewer-turn"
     provider: z.enum(["anthropic", "openai", "google", "openai-compatible"]),
     modelId: z.string().min(1),
     inputTokens: z.number().int().nonnegative(),
     outputTokens: z.number().int().nonnegative(),
     cachedInputTokens: z.number().int().nonnegative().optional(),
     totalTokens: z.number().int().nonnegative(),
     estimatedCostUsd: z.number().nonnegative().nullable(),
     costSource: z.enum(["provider", "estimated", "unknown"]),
     durationMs: z.number().int().nonnegative(),
   });
   ```
   - Usage records contain **metrics and metadata only**—never prompt text, responses, or personal career data.

2. **Cost Resolution Order (`pricing.ts`)**:
   1. **Provider-reported cost (`costSource: "provider"`)**: If `providerMetadata` returned by the AI SDK includes an exact numeric cost (e.g., OpenRouter usage cost), record it directly.
   2. **User `.env` override (`costSource: "estimated"`)**: Look up exact `<provider>:<modelId>` or `<modelId>` in `LLM_PRICING_OVERRIDES_JSON` (`{ inputPer1M, outputPer1M, cachedInputPer1M? }`). Allows users to price custom/new models or explicitly mark local Ollama models as `0`.
   3. **Built-in pricing table (`costSource: "estimated"`)**: Match against a maintained static table of common Anthropic, OpenAI, and Google Gemini models (matching exact ID or versioned prefix, e.g., `claude-sonnet-4-5-*`), calculating:
      - `((inputTokens - cachedInputTokens) * inputPer1M + cachedInputTokens * cachedInputPer1M + outputTokens * outputPer1M) / 1_000_000`.
   4. **Fallback (`costSource: "unknown"`)**: Set `estimatedCostUsd: null` while still recording exact token counts and setting `hasUnpricedCalls: true` in summaries so the UI clearly notes that total spend excludes unpriced models.

3. **Persistence via `VaultStore` (`usage.ts`)**:
   - `UsageTracker` writes newline-delimited JSON records through the existing `VaultStore` port to monthly shard files: `usage/YYYY-MM.jsonl` (e.g., `usage/2026-12.jsonl`).
   - Reusing `VaultStore` keeps cost tracking **100% compatible with both Local FS and Cloudflare R2 (Phase 6)** without introducing a new storage port.
   - Kept outside `career/` (users version-controlling `./data/` in a private Git repo can add `usage/` to `./data/.gitignore` if they prefer not to track usage logs in Git; `VaultRepository.loadVaultSummary()` ignores `usage/`).
   - Malformed lines in a JSONL shard are skipped defensively rather than breaking aggregation.

4. **Automatic Recording & Rolling Aggregation**:
   - **Brain-Dump**: Records a usage event upon completion of structured generation and returns `usage: LlmUsageEvent` directly in the HTTP response.
   - **Interviewer**: Records a usage event inside `streamText`'s `onFinish` callback (accumulating across any multi-step tool calls in a single turn) and attaches the event to the streamed assistant message via Vercel AI SDK `messageMetadata` so the chat UI updates per-turn and cumulative session cost in real time.
   - **Summaries**: `usageTracker.getSummary(range: "today" | "month" | "all", now?: Date)` aggregates:
     - `totalCalls`, `inputTokens`, `outputTokens`, `cachedInputTokens`, `totalTokens`, `estimatedCostUsd`, `hasUnpricedCalls`
     - Breakdowns: `byRole`, `byModel` (`<provider>:<modelId>`), and `byOperation`
     - `recentEvents` (latest 50 calls, newest first)
     - `budget`: `{ monthlyLimitUsd?: number, monthSpendUsd: number, percentUsed?: number, status: "ok" | "warning" | "exceeded" | "unset" }` (`warning` at `>= 80%`, `exceeded` at `>= 100%` of `LLM_MONTHLY_BUDGET_USD`; strictly informational—never blocks requests).

---

## 4. Resilient Vault Repository, Slugs & Reference Integrity

### 4.1 Slug Generation & Immutability (`src/shared/slug.ts`)
- `slugify(input: string): string` — lowercases, strips accents/diacritics, replaces non-alphanumeric runs with `-`, trims leading/trailing `-`, truncates cleanly, and guarantees a valid `SlugSchema` match (falling back to `"item"` if empty).
- `suggestRoleSlug(startDate: string, company: string): string` — produces `<YYYY>-<slugify(company)>` (e.g. `"2021-03"`, `"Example Widget Corp"` → `"2021-example-widget-corp"`).
- `suggestEntrySlug(title: string): string` — produces `<slugify(title)>`.
- `ensureUniqueSlug(baseSlug: string, existingIds: ReadonlySet<string>): string` — appends `-2`, `-3`, etc. if `baseSlug` already exists.
- **Immutability Policy**: Slugs are auto-suggested and user-editable on creation before first save, then immutable via the UI after creation (users can still rename files on disk in Git if ever desired).

### 4.2 Resilient Repository Extensions (`src/core/vault/repository.ts`)
Phase 1's `listRoles()` and `listEntries()` throw on the first malformed file. Phase 2 adds resilient counterparts and raw access while keeping Phase 1 methods intact:

1. **Safe Listing**:
   - `listRolesSafe(): Promise<{ roles: RoleRecord[]; warnings: VaultWarning[] }>` — parses each `career/roles/*.md` individually, sorting valid roles newest-first by `startDate` (`comparePartialDatesDesc`, tie-breaking by `id`) and collecting per-file `VaultWarning`s for malformed files.
   - `listEntriesSafe(): Promise<{ entries: EntryRecord[]; warnings: VaultWarning[] }>` — parses each `career/entries/*.md` individually, returning valid entries + per-file `VaultWarning`s.
   - `getProfileSafe(): Promise<{ profile: Profile | null; warning?: VaultWarning }>` — returns `null` + structured warning if `career/profile.yaml` is malformed rather than throwing 500.
2. **Raw Career File Read / Write (In-UI Malformed File Repair)**:
   - `readRawCareerFile(relPath: string): Promise<string | null>`
   - `writeRawCareerFile(relPath: string, content: string): Promise<{ valid: boolean; warning?: VaultWarning }>`
   - Strict allowlist guard: `relPath` must match exactly `career/profile.yaml`, `career/roles/<valid-slug>.md`, or `career/entries/<valid-slug>.md` (reusing `SlugSchema` + path segment validation). Any other path is rejected with `400`.
   - `writeRawCareerFile` writes the raw file and immediately validates it against the corresponding schema, returning `{ valid: true }` or `{ valid: false, warning }` so the user sees live validation feedback while repairing broken YAML/frontmatter.
3. **Role References & Delete Cleanup**:
   - `findEntriesReferencingRole(roleId: string): Promise<Array<{ id: string; title: string }>>` — scans valid entries whose `frontmatter.roleIds` contains `roleId`.
   - `deleteRole(id: string, options?: { cleanReferences?: boolean }): Promise<{ cleanedEntryIds: string[] }>` — deletes `career/roles/<id>.md`; when `cleanReferences` is `true`, updates each referencing entry to remove `id` from `roleIds` (omitting `roleIds` if the resulting array is empty).
4. **Batch Apply (`applyVaultChanges`)**:
   - Takes a validated `ApplyVaultChangesRequest` (the user's approved subset of a `VaultChangeSet`), applies profile update (merging or replacing cleanly), creates/updates roles, and creates/updates entries.
   - Resolves `bodyMode` deterministically for updates (`"append"` concatenates the new Markdown block onto the existing file's body separated by a blank line; `"replace"` replaces the entire body).
   - Validates create-vs-update preconditions (e.g. rejects `"create"` if target ID already exists unless explicitly confirmed/overridden, and validates all payloads against Zod before writing any file) and returns `{ applied: { profileUpdated, rolesCreated, rolesUpdated, entriesCreated, entriesUpdated }, summary }`.

---

## 5. Unified Staged Proposal Schema & Vault Context Serialization

Both **Inbox / Brain-Dump** and **Conversational Interviewer** operate on the exact same staged proposal contract so the user gets one consistent review, edit, diff, and apply experience.

### 5.1 Staged Proposal Schemas (`src/shared/schemas/intake.ts`)

```ts
export const ProfilePatchSchema = ProfileSchema.partial();

export const ProposedProfileChangeSchema = z.object({
  summary: z.string().min(1),
  patch: ProfilePatchSchema,
  ambiguities: z.array(z.string().min(1)).optional(),
});

export const BodyModeSchema = z.enum(["replace", "append"]).default("replace");

export const ProposedRoleChangeSchema = z.object({
  action: z.enum(["create", "update"]),
  id: SlugSchema,
  frontmatter: RoleFrontmatterSchema,
  bodyMode: BodyModeSchema,
  body: z.string(),
  rationale: z.string().min(1),
  ambiguities: z.array(z.string().min(1)).optional(),
});

export const ProposedEntryChangeSchema = z.object({
  action: z.enum(["create", "update"]),
  id: SlugSchema,
  frontmatter: EntryFrontmatterSchema,
  bodyMode: BodyModeSchema,
  body: z.string(),
  rationale: z.string().min(1),
  ambiguities: z.array(z.string().min(1)).optional(),
});

export const VaultChangeSetSchema = z.object({
  profileUpdate: ProposedProfileChangeSchema.optional(),
  roles: z.array(ProposedRoleChangeSchema).default([]),
  entries: z.array(ProposedEntryChangeSchema).default([]),
  notes: z.string().optional(),
});
```

- **Profile Merge Semantics**: Applying `profileUpdate.patch` deterministically merges top-level scalar fields (`fullName`, `email`, `phone`, `location`, `note`) where present in `patch`, and appends/deduplicates array fields (`links`, `education`, `certifications`, `skills` — merging skill items by matching `category` case-insensitively) when an existing `profile.yaml` exists, OR creates a complete `profile.yaml` if none exists yet (requiring `fullName` and `email` before commit). The UI shows the resulting merged `profile.yaml` YAML diff before applying.
- **`bodyMode` Semantics (`"append"` vs. `"replace"`)**:
  - For `action: "create"`, `bodyMode` is always normalized to `"replace"`.
  - For `action: "update"`, `"append"` lets the LLM add new achievements, context, or follow-up details to an existing role/entry without regenerating (or accidentally truncating) dozens of lines of existing Markdown prose. `"replace"` is used when rewriting, reorganizing, or removing obsolete notes (e.g., removing a resolved `## Notes to Refine` block).
  - The UI resolves the effective final body (`existing.body + "\n\n" + proposed.body` when `"append"`) for `DiffViewer` so the user always previews the exact resulting file before applying.

### 5.2 Career Vault Context Serializers (`src/core/intake/context.ts`)
Provides two deterministic serializers over the safe repository methods (`getProfileSafe`, `listRolesSafe`, `listEntriesSafe`), both placing static vault context at the front of the system prompt (maximizing provider prompt caching) and briefly listing any malformed file paths from `warnings[]` so the LLM does not propose duplicates for temporarily broken files:

1. **`serializeCareerVaultContext(repo)` (Full Context — used by Brain-Dump)**:
   - Serializes the full `profile.yaml` summary, every valid role (metadata + full Markdown body), every valid entry (metadata + full Markdown body), and reference lists of valid `roleIds` and `ENTRY_KINDS`.
   - Allows single-shot Brain-Dump extraction to detect duplicate anecdotes/bullets, resolve `roleIds`, and spot factual conflicts in one LLM round-trip.
2. **`serializeCareerVaultManifest(repo)` (Compact Index — used by Interviewer)**:
   - Serializes the `profile.yaml` summary plus a compact manifest of every valid role (`id`, `company`, `title`, `startDate`–`endDate`, `skills`, `tags`) and every valid entry (`id`, `title`, `kind`, `roleIds`, `dateFuzzy`, `needsRefinement`, `tags`) **without** dumping every entry's full Markdown body on every turn.
   - Keeps multi-turn Interviewer conversations fast and inexpensive even as a 25-year vault grows to 100+ detailed entries; the Interviewer fetches full bodies on demand via `read_vault_item` whenever it needs to inspect or update an existing file (and receives the target record's full body upfront when launched via *"Refine with Interviewer"*).

### 5.3 Proposal Normalizer (`src/core/intake/normalize.ts`)
Runs deterministically on every LLM-produced `VaultChangeSet` before returning it to the client:
1. Sanitizes every proposed `id` via `slugify` (falling back to `suggestRoleSlug` / `suggestEntrySlug`).
2. Enforces create/update consistency against existing IDs:
   - If `action === "create"` and `id` already exists in the vault, rewrites `id` via `ensureUniqueSlug` so creates never silently clobber existing records.
   - If `action === "update"` and `id` does not exist in the vault, downgrades `action` to `"create"`.
3. Forces `bodyMode = "replace"` on any item whose final `action` is `"create"`.
4. Drops invalid `roleIds` on entries unless they reference either an existing role ID or a role `id` being created in the same `VaultChangeSet` (noting any dropped link in `ambiguities[]`).
5. Ensures any entry with non-empty `ambiguities[]` defaults `frontmatter.needsRefinement = true` (unless the user explicitly clears it during review).

---

## 6. Intake Workflows

### 6.1 Inbox / Brain-Dump Mode (`src/core/intake/brain-dump.ts`)
- **Inputs**:
  - Raw text/Markdown pasted into a large editor, OR drag-and-drop / file picker for `.md` and `.txt` files (read client-side via `file.text()`, with a `200 KB` limit enforced on both client and server).
  - Optional short **context hint** field (e.g., *"My old 2020 CV — merge into existing roles where matching"* or *"Rough notes from a project war story"*).
- **Extraction Pipeline**:
  - Uses `llmRegistry.getModel("intake")` with Zod-backed structured output (`VaultChangeSetSchema`) and the serialized full career vault context.
  - System prompt instructs the model to:
    - Never invent dates, metrics, titles, or employers not supported by the input or existing vault.
    - Prefer `action: "update"` when input clearly expands an existing role or entry (using `bodyMode: "append"` when adding net-new bullets/sections so existing prose is preserved verbatim, or `bodyMode: "replace"` when reorganizing/rewriting), and `action: "create"` for genuinely distinct roles/entries.
    - Extract structured frontmatter (`startDate`/`endDate` as `YYYY` or `YYYY-MM`, `company`, `title`, `skills`, `tags`, `roleIds`, `kind`, `dateFuzzy`) cleanly into YAML fields while placing narrative achievements/context into the Markdown body.
    - Flag missing dates, unclear role attribution, or vague impact statements in `ambiguities[]` and set `needsRefinement: true` on incomplete entries (optionally adding a `## Notes to Refine` section in the body).
- **Review & Commit Flow**:
  - Renders the returned `VaultChangeSet` inside the shared `ProposalReviewPanel`:
    - Each proposed item (Profile update, each Role, each Entry) has an approval checkbox (checked by default), an action badge (`Create` / `Update`), any `ambiguities[]` highlighted in amber callouts, and an expandable editor to tweak frontmatter fields, slug (for creates), or Markdown body before saving.
    - For `Update` items (and Profile updates), displays a line-level diff (`DiffViewer`) comparing the current file on disk against the proposed serialized YAML/Markdown.
    - Clicking **"Apply Selected to Vault"** calls `POST /api/vault/apply`, writes only the checked items, refreshes the vault summary, and offers direct links to open any created/updated record in the Vault UI.

### 6.2 Conversational Interviewer Mode (`src/core/intake/interviewer.ts`)
- **Two Entry Points**:
  1. **Fresh Interview** (`/intake/interviewer`): start an open-ended conversation with quick-start suggestion chips (*"Capture a past role"*, *"Record a project or architecture story"*, *"Log a failure / lesson learned"*, *"Brainstorm achievements for a role"*).
  2. **Targeted Refinement** (`/intake/interviewer?refine=entry:<id>` or `?refine=role:<id>`): launched via **"Refine with Interviewer"** from any Role or Entry in the Vault UI (especially `needsRefinement: true` entries). Pre-loads that specific record as the focus target so the interviewer opens by referencing its specific gaps (e.g., `dateFuzzy`, missing `roleIds`, or `## Notes to Refine` bullets) and asks targeted follow-up questions.
- **Streaming & Tools (`read_vault_item` + `stage_vault_changes`)**:
  - Endpoint `POST /api/intake/interview` uses Vercel AI SDK `streamText` returning the standard UI message stream (`toUIMessageStreamResponse()`), consumed by `@ai-sdk/react`'s `useChat`.
  - System prompt starts with the static compact vault manifest (`serializeCareerVaultManifest`) for prompt-cache efficiency, followed by the full content of the optional targeted item (if refining) and any currently staged proposal summary.
  - Exposes two strictly read-only / side-effect-free tools (never writing to disk):
    1. **`read_vault_item`**: accepts `{ kind: "profile" | "role" | "entry", id?: string }` and returns the full frontmatter + Markdown body of that record from `VaultRepository` so the model can inspect existing prose on demand before referencing or updating it.
    2. **`stage_vault_changes`**: accepts a `VaultChangeSetSchema` payload (including `bodyMode: "append" | "replace"` on updates) representing the latest proposed vault additions/updates. The server normalizes it via `normalizeChangeSet(...)` and returns the normalized `VaultChangeSet` as the tool result (never writing to disk).
  - Interviewer prompting rules:
    - Ask **1–2 concise, high-signal follow-up questions per turn** (rough dates, role link, team/scope, measurable outcome, lessons learned) rather than overwhelming the user with a long questionnaire.
    - Call `read_vault_item` before proposing a `"replace"` update on an existing record whose full body is not already in context; prefer `bodyMode: "append"` when purely adding new details to an existing role/entry.
    - Call `stage_vault_changes` as soon as enough concrete detail exists to form a useful draft, and update the staged draft incrementally as the user answers follow-ups or requests tweaks.
    - When refining a `needsRefinement: true` entry and all gaps have been answered, propose setting `needsRefinement: false` in the staged update (and removing any resolved `## Notes to Refine` bullets via `bodyMode: "replace"`).
- **Split-Pane UI & Ephemeral Session Persistence**:
  - **Left pane**: Streaming chat transcript with Markdown-formatted assistant messages, inline compact badges when the assistant stages/updates a draft, and message composer.
  - **Right pane**: Live `ProposalReviewPanel` hydrated from the latest `stage_vault_changes` tool output, allowing the user to inspect diffs, edit any field directly, and click **"Apply Selected to Vault"** at any time (and continue chatting if they want to record another item).
  - **Session Persistence**: Chat messages, active target (`role:<id>` / `entry:<id>`), and current staged proposal are saved to browser `localStorage` (keyed by `tlcv:interviewer:session:v1`) so accidental reloads don't lose work. Never persisted to `data/`. A **"New Interview"** button clears the session (with confirmation if unapplied staged changes exist).

---

## 7. Phase 2 Hono API (`src/api/`)

`createApp({ vaultRepo, pdfRenderer, llmRegistry, usageTracker, dataDir })` preserves all Phase 1 routes (`/api/health`, `/api/vault/summary`, `/api/outputs/:slug`, `/api/render/html`, `/api/render/pdf`) and adds:

### 7.1 LLM Status & Usage
| Method & Path | Request | Response |
| :--- | :--- | :--- |
| `GET /api/llm/status` | — | `200` `{ roles: Record<LlmRole, LlmRoleStatus> }` (never leaks API keys) |
| `GET /api/llm/usage` | Optional `?range=today\|month\|all` (default `month`) | `200` `LlmUsageSummary` (totals, `byRole`, `byModel`, `byOperation`, `recentEvents[]`, `budget`) |

### 7.2 Career Vault CRUD & Raw Access
| Method & Path | Request | Response |
| :--- | :--- | :--- |
| `GET /api/vault/profile` | — | `200` `{ profile: Profile \| null, warning?: VaultWarning }` |
| `PUT /api/vault/profile` | `Profile` JSON | `200` `{ profile }` (`400` on Zod error) |
| `GET /api/vault/roles` | — | `200` `{ roles: Array<RoleRecord & { linkedEntryCount: number }>, warnings: VaultWarning[] }` |
| `GET /api/vault/roles/:id` | — | `200` `{ role: RoleRecord, referencingEntries: Array<{ id, title }> }` (`400` invalid slug, `404` not found) |
| `POST /api/vault/roles` | `{ id, frontmatter, body }` | `201` `{ role }` (`400` validation error, `409` slug already exists) |
| `PUT /api/vault/roles/:id` | `{ frontmatter, body }` | `200` `{ role }` (`400` validation error, `404` if role does not exist) |
| `DELETE /api/vault/roles/:id` | `?cleanReferences=true\|false` | `200` `{ deleted: true, cleanedEntryIds: string[] }` (`404` if not found) |
| `GET /api/vault/entries` | Optional `?needsRefinement=true&kind=...&roleId=...` | `200` `{ entries: EntryRecord[], warnings: VaultWarning[] }` |
| `GET /api/vault/entries/:id` | — | `200` `{ entry: EntryRecord }` (`400` invalid slug, `404` not found) |
| `POST /api/vault/entries` | `{ id, frontmatter, body }` | `201` `{ entry }` (`400` validation error, `409` slug already exists) |
| `PUT /api/vault/entries/:id` | `{ frontmatter, body }` | `200` `{ entry }` (`400` validation error, `404` if entry does not exist) |
| `DELETE /api/vault/entries/:id` | — | `200` `{ deleted: true }` (`404` if not found) |
| `GET /api/vault/raw` | `?path=career/...` | `200` `{ path, content }` (`400` disallowed path, `404` not found) |
| `PUT /api/vault/raw` | `{ path, content }` | `200` `{ path, valid, warning? }` (`400` disallowed path) |
| `POST /api/vault/apply` | `{ profile?: Profile, roles?: Array<{ action, id, frontmatter, bodyMode?, body }>, entries?: Array<{ action, id, frontmatter, bodyMode?, body }> }` | `200` `{ applied, summary }` (`400` validation error, `409` create-slug collision) |

### 7.3 Intake Routes
| Method & Path | Request | Response |
| :--- | :--- | :--- |
| `POST /api/intake/brain-dump` | `{ text: string (1..200_000 chars), filename?: string, hint?: string }` | `200` `{ changeSet: VaultChangeSet, existing: { profile, rolesById, entriesById }, usage: LlmUsageEvent }` (`400` invalid input, `503` LLM unconfigured) |
| `POST /api/intake/interview` | `{ messages: UIMessage[], target?: { kind: "role" \| "entry", id: string }, currentProposal?: VaultChangeSet }` | `200` Vercel AI SDK UI message stream with per-turn `usage` attached in `messageMetadata` (`400` invalid payload, `503` LLM unconfigured) |

> Note: `GET /api/vault/summary` (from Phase 1) should also be extended with `needsRefinementCount: number` (backwards-compatible additive field) so the global navbar badge can display the count cheaply without fetching all entry bodies.

---

## 8. Web UI Architecture (`src/web/`)

### 8.1 Navigation & Routing (`App.tsx`, `lib/router.ts`)
- Persistent top navigation bar (`NavBar.tsx`) with four primary views plus a live spend indicator:
  1. **Vault** (`/vault`, also default for `/`) — shows an amber pill badge when `needsRefinementCount > 0` or `warnings.length > 0`.
  2. **Brain-Dump** (`/intake/brain-dump`).
  3. **Interviewer** (`/intake/interviewer`).
  4. **Template Preview** (`/preview`) — renders Phase 1's `TemplatePreviewPage` unchanged.
  5. **Spend Pill** (right side of navbar): displays current month estimated LLM spend (e.g. `Month: $0.42`, turning amber at `>= 80%` or red at `>= 100%` of `LLM_MONTHLY_BUDGET_USD`). Clicking opens **`UsageDrawer.tsx`**, showing range tabs (`Today` / `This Month` / `All Time`), total tokens and estimated USD, breakdowns by role and model, a recent-calls table, and a clear indicator whenever unpriced models are present.
- Lightweight client-side History API router (`useRoute()` hook listening to `popstate` + `navigate(path)`) with zero extra router dependencies; Vite dev server already serves `index.html` fallback for SPA paths.

### 8.2 Career Vault Page (`VaultPage.tsx`)
- **Top Warnings Banner**: If `warnings.length > 0`, lists each malformed file path + validation error with a **"Fix in Raw Editor"** button that opens that file directly in Raw Source mode.
- **Three Sub-Views** (left sidebar or sub-tabs):
  1. **Profile (`profile.yaml`)**:
     - Structured form for `fullName`, `email`, `phone`, `location`, `note`, plus dynamic list editors for `links`, `skills` (category + items), `education`, and `certifications`.
     - If `profile.yaml` does not exist yet, shows a clean empty-state form to create it.
     - **Raw Source** toggle to edit raw YAML directly.
  2. **Roles (`roles/*.md`)**:
     - Master-detail layout: left list sorted newest-first showing `title`, `company`, formatted `startDate – endDate`, and linked entry count, plus **"+ New Role"** button.
     - Right editor:
       - Header actions: **Save**, **Raw Source** toggle, **"Refine with Interviewer"**, **Delete**.
       - On create: editable `Slug (filename)` input auto-populated from `suggestRoleSlug(startDate, company)` until the user edits it manually. On edit: read-only slug badge (`career/roles/<id>.md`).
       - Structured frontmatter fields: `company`, `title`, `startDate`, `endDate`, `dateNote`, `location`, `companyContext`, `note`, `skills` (`TagListInput`), `tags` (`TagListInput`).
       - Body: `MarkdownEditor` with **Write / Preview** tabs.
       - Linked entries footer listing entries referencing this role (clickable to jump to them).
       - **Delete Role Dialog**: lists every entry currently referencing the role ID, with a checked-by-default checkbox: *"Remove this role link from N referencing entries"*.
  3. **Entries (`entries/*.md`)**:
     - Master-detail layout with search box, **Needs Refinement** toggle pill (showing count), `kind` filter dropdown, and `roleId` filter dropdown, plus **"+ New Entry"** button.
     - Right editor:
       - Header actions: **Save**, **Raw Source** toggle, **"Refine with Interviewer"**, **Delete**.
       - Editable auto-generated slug on create; read-only badge on edit.
       - Structured frontmatter fields: `title`, `kind` dropdown (`ENTRY_KINDS`), `needsRefinement` toggle switch, `roleIds` multi-select picker (showing `company — title (id)`), `dateFuzzy`, `url`, `tags` (`TagListInput`).
       - Body: `MarkdownEditor` with **Write / Preview** tabs.
- Unsaved-changes guard when switching items or toggling between Structured and Raw Source modes.

### 8.3 Brain-Dump Page (`BrainDumpPage.tsx`)
- Displays `LlmStatusBanner` if the `intake` role is not configured (showing which `.env` variable to set).
- Input card:
  - Large textarea for pasting raw notes, anecdotes, or old CVs.
  - Drag-and-drop zone + file picker accepting `.md` and `.txt` files (populates or appends to the input with filename recorded).
  - Optional context hint input.
  - **"Extract Drafts"** submit button with clear loading state.
- Results area: displays a subtle micro-badge showing the extraction's token count & estimated cost (e.g. `4,210 in / 1,180 out · ~$0.018`), followed by the shared `ProposalReviewPanel` with all extracted items, ambiguity callouts, inline editors, diffs against current vault files, and **"Apply Selected to Vault"**.

### 8.4 Interviewer Page (`InterviewerPage.tsx`)
- Displays `LlmStatusBanner` if the `intake` role is not configured.
- **Target Banner** (when launched via `?refine=entry:<id>` or `?refine=role:<id>`): shows which vault item is being refined with a link back to the Vault item and a **"Start Fresh Interview"** button.
- **Split-Pane Layout**:
  - **Left Pane (Chat)**: Streaming chat powered by `useChat` against `POST /api/intake/interview`, quick-start prompt buttons when empty, a live session token/cost counter in the chat header (summed from assistant `messageMetadata.usage`), auto-scroll, stop-generation button, and **"New Interview"** reset button.
  - **Right Pane (Staged Proposal)**: Live `ProposalReviewPanel` showing whatever `VaultChangeSet` the assistant has staged via `stage_vault_changes`, updating automatically as the conversation progresses, with full inline editing, diff preview, and **"Apply Selected to Vault"**.

---

## 9. Verification & Test Plan

All automated tests run via `pnpm test` with **zero live network/LLM calls**:

1. **LLM Layer, Pricing & Usage Tests (`tests/llm.test.ts`)**:
   - `parseModelSpec` handles valid specs, colons inside model IDs (e.g. `openai-compatible:llama3.2:latest`), and rejects unknown providers or malformed strings.
   - Role resolution (`intake` / `draft` / `judge`) falls back to `LLM_MODEL_DEFAULT`.
   - Missing API keys / missing base URL produce `configured: false` in `getStatus()` (never exposing key values) and throw `LlmNotConfiguredError` in `getModel()`.
   - Instantiating each supported provider (`anthropic`, `openai`, `google`, `openai-compatible`) succeeds with mock env vars.
   - Cost calculation precedence: provider-reported cost overrides `.env` `LLM_PRICING_OVERRIDES_JSON`, which overrides the built-in pricing table (including cached input tokens), falling back to `estimatedCostUsd: null` (`costSource: "unknown"`) for unknown models.
   - `UsageTracker` writes monthly JSONL shards (`usage/YYYY-MM.jsonl`) via `VaultStore`, skips malformed lines defensively, aggregates `today` / `month` / `all` summaries (`byRole`, `byModel`, `byOperation`), and computes soft budget status (`ok` / `warning` / `exceeded` / `unset`).
2. **Vault Repository Phase 2 Tests (`tests/vault-phase2.test.ts`)**:
   - `slugify`, `suggestRoleSlug`, `suggestEntrySlug`, and `ensureUniqueSlug` determinism and edge cases.
   - `listRolesSafe` / `listEntriesSafe` / `getProfileSafe` return valid records + structured `VaultWarning`s when a malformed file exists alongside valid files.
   - `readRawCareerFile` / `writeRawCareerFile` enforce strict `career/` allowlist (rejecting `../`, `rulesets/`, `outputs/`, invalid slugs) and report validation status on save.
   - `findEntriesReferencingRole` and `deleteRole(id, { cleanReferences: true | false })` preserve or clean up `roleIds` cleanly.
   - `applyVaultChanges` creates/updates profile, roles, and entries atomically, resolves `bodyMode: "append"` vs. `"replace"` cleanly against existing bodies, and rejects duplicate create slugs.
3. **Intake & Context Tests (`tests/intake.test.ts`)**:
   - `serializeCareerVaultContext` and `serializeCareerVaultManifest` deterministically serialize `data.example/` (including role IDs, `needsRefinement` entries, and malformed file warnings), with the manifest omitting full bodies.
   - `normalizeChangeSet` sanitizes slugs, disambiguates create collisions, downgrades missing update targets, forces `bodyMode: "replace"` on creates, drops invalid `roleIds`, and sets `needsRefinement: true` when ambiguities exist.
   - `runBrainDump` with an injected mock `LanguageModel` returns a validated, normalized `VaultChangeSet` (covering both `"append"` and `"replace"` updates).
   - `runInterviewStream` with an injected mock `LanguageModel` streams assistant text, invokes `read_vault_item` to inspect an existing record on demand, and invokes `stage_vault_changes` returning normalized staged changes without mutating disk.
4. **API Integration Tests (`tests/api-phase2.test.ts`)**:
   - Full CRUD lifecycle for `profile`, `roles`, and `entries` (including `409` duplicate slug on `POST`, `404` on missing `PUT`/`DELETE`, `400` on invalid payload, and `cleanReferences=true` on role `DELETE`).
   - `GET/PUT /api/vault/raw` repair workflow for an intentionally malformed Markdown file.
   - `POST /api/vault/apply` applying a multi-item staged proposal.
   - `GET /api/llm/status`, `GET /api/llm/usage` (rolling aggregations after mocked calls), and `503` responses on `/api/intake/*` when LLM is unconfigured; `200` responses (including recorded `usage`) when backed by a mock `LlmRegistry`.
5. **Manual Smoke Check**:
   - Run `pnpm check`, `pnpm test`, `pnpm build`, and `pnpm dev`.
   - Verify Vault UI loads `data.example/` (or personal `data/`), edits Profile/Roles/Entries, displays `multi-region-failure.md` under the **Needs Refinement** filter, repairs a deliberately broken YAML file via Raw Source mode, and confirms `/preview` still renders and exports PDFs.
   - With a configured provider key in `.env`, test Brain-Dump (both text paste and `.md` file drop) and Interviewer (both fresh interview and **"Refine with Interviewer"** on `multi-region-failure.md`), confirming diffs, inline edits, selective apply, and live token/cost reporting in both the inline badges and the navbar **Usage Drawer** (and that `usage/YYYY-MM.jsonl` is populated cleanly without prompt text).
