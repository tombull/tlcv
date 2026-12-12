# Potential Future Features: tlcv (`tl;cv`)

This document captures candidate features and architectural explorations beyond the initial six-phase implementation plan ([implementation_phases.md](../initial_implementation/implementation_phases.md)). Items here are intentionally deferred until the core v1 workflows are proven, so we can design them with real-world usage data.

---

## 1. General-Purpose Agentic Career Vault Management

### 1.1 Motivation & Use Cases
Phase 2's **Brain-Dump** and **Conversational Interviewer** modes are purpose-built for structured, low-friction capture and targeted refinement of individual roles and entries. Over time—especially across a 25+ year career vault—a different class of open-ended, cross-cutting maintenance and analysis tasks emerges that benefits from an interactive coding-agent-style interface:

- **Cross-vault search & bulk refactoring**: *"Find every place I mentioned Kubernetes or platform migrations across my career, standardize the terminology, add the `platform` tag, and synthesize a dedicated `skill-cluster` entry."*
- **Narrative & timeline coherence audits**: *"Does the period between 2005 and 2010 tell a consistent, coherent story? Flag date gaps, overlapping timelines, unlinked entries, or missing impact metrics."*
- **Structural reorganization**: *"Split my 6-year role at Acme Corp into two roles (Senior Engineer and Principal Engineer) and update `roleIds` on every referencing entry accordingly."*
- **Vault hygiene & gap prioritization**: *"Audit all entries marked `needsRefinement: true`, group overlapping anecdotes, and propose a prioritized list of what is worth fleshing out next."*

### 1.2 Two Complementary Implementation Paths

Because `tlcv`'s career vault is plain YAML + Markdown files with strict Zod schemas and an abstract `VaultStore` interface, this capability can be realized in two ways that complement rather than exclude each other:

#### Path A: External Coding Agent + Bundled Vault Management Skill / Instructions
Provide an open-source agent skill (`SKILL.md` / `AGENTS.md`) and a lightweight CLI validator (e.g., `pnpm vault:validate`) so users can point any coding agent (Antigravity, Claude Code, Codex, Cursor, Gemini CLI) directly at their local `./data/` career vault.

- **How it works**:
  - The skill documents the exact directory layout (`career/profile.yaml`, `career/roles/*.md`, `career/entries/*.md`), frontmatter schemas, `PartialDate` conventions, slug rules, `roleIds` referential integrity, and editorial principles (never fabricate facts/dates; preserve voice; mark uncertainties with `needsRefinement: true`).
  - The coding agent uses its native search (`rg`/`grep`), multi-file read/edit tools, and runs `pnpm vault:validate` after edits to guarantee every touched file passes `tlcv`'s Zod schemas and cross-reference checks.
  - The user reviews changes via normal `git diff` / `git commit` inside their private career vault repository.
- **Strengths**:
  - Very low build and maintenance cost (a skill + CLI check rather than a full in-app agent harness).
  - Immediately leverages frontier coding-agent tooling, context management, and Git workflows.
- **Limitations**:
  - Local-only: requires a local checkout and a coding agent; unavailable when using a remote Cloudflare Workers + R2 deployment (Phase 6) from a browser alone.

#### Path B: Built-in Web "Vault Management Agent" Interface
Add an interactive coding-agent-style workspace directly inside the `tlcv` web UI (e.g., `/vault/agent`) backed by `VaultStore`-based tools and an in-memory staging overlay.

- **How it works**:
  - **Read / Analysis tools** (runtime-agnostic over `VaultStore` + `VaultRepository`):
    - `list_vault` (manifest of all profile/roles/entries/rulesets + warnings)
    - `search_vault` (regex/keyword search across frontmatter and Markdown bodies)
    - `read_item` (full frontmatter + body of a role, entry, or profile)
    - `validate_vault` (runs Zod validation + timeline overlap/gap & dangling `roleIds` checks)
  - **Virtual-staged mutation tools** (operate on an in-memory overlay of `VaultStore`, never writing directly to disk/R2):
    - `stage_create`, `stage_patch_frontmatter`, `stage_append_body`, `stage_replace_body`, `stage_delete`, `stage_rename_slug` (with automatic `roleIds` rewiring).
  - **Review & Commit UI**:
    - Left pane: interactive multi-turn agent chat showing tool-call activity, analytical findings, and live token/cost usage (reusing Phase 2's `UsageTracker`).
    - Right pane: changed-files tree, unified diff viewer, live Zod validation status per modified file, and explicit **"Apply Selected"** / **"Discard"** controls.
- **Strengths**:
  - Works identically on **Local FS and Cloudflare Workers + R2** (no Git or terminal required).
  - Enforces schema validation, referential integrity, explicit diff review, and unified API cost monitoring/budgets inside one web experience.
- **Limitations**:
  - Higher engineering and maintenance surface (tool loop guardrails, step/cost limits, overlay conflict handling, richer diff UI).

### 1.3 Suggested Evolution Path
1. **Near-term (after Phase 2)**: Ship **Path A** first—add a `pnpm vault:validate` script (reusing `VaultRepository.loadVaultSummary()` plus dangling `roleIds` checks) and a concise vault-management `SKILL.md` in the `tlcv` repo. This unlocks arbitrary cross-vault agent workflows immediately at near-zero complexity.
2. **Later (after Phases 3–4 or alongside Phase 6)**: Re-evaluate **Path B** once real-world vault maintenance patterns are clear and remote R2 deployments make an in-browser virtual-staged agent genuinely valuable.
