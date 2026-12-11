# Implementation Phases: tlcv (`tl;cv`)

This document breaks the implementation of **tlcv** (*`tl;cv`*, open-source on GitHub; defined in [project_definition.md](../project/project_definition.md), [tech_stack.md](../project/tech_stack.md), and [cv_template_example.html](../project/cv_template_example.html)) into six incremental phases. Each phase produces a working, testable vertical slice.

---

## Phase 1: Foundation, Schemas, Vault Storage & Deterministic Rendering
*Goal: Establish the codebase, lock down all core data schemas, and verify the end-to-end deterministic HTML + PDF rendering pipeline before introducing LLMs.*

- Project scaffolding: TypeScript, Node/pnpm, Biome, Vitest, Hono server, React + Vite + Tailwind shell, and Cloudflare Workers config skeleton (`wrangler.toml`).
- Core Zod schemas: `cv.json` (all built-in sections, clarifiers, `customSections[]`, and `sectionOrder`), master career vault frontmatter (`profile.yaml`, `roles/*.md`, `entries/*.md`), `rulesets/*.yaml`, and `outputs/*`.
- `VaultStore` port and `LocalFsVaultStore` adapter (reading/writing `./data/`) with unit tests and an example seed dataset.
- Pure deterministic HTML/CSS renderer (baseline generic template) + `PdfRenderer` port + `PlaywrightPdfRenderer` with `pdf-lib` page-count inspection.
- Minimal Hono endpoints to read a sample `cv.json`, serve the rendered HTML preview, and export/inspect the PDF.

---

## Phase 2: Career Vault UI & LLM-Assisted Experience Capture (Intake)
*Goal: Make it effortless to populate, browse, and refine 25 years of career history in both structured and fuzzy forms.*

- Provider-agnostic LLM abstraction using the Vercel AI SDK (`ai`), with per-task model configuration (`intake`, `draft`, `judge`).
- Career Vault web UI: browse/edit `profile.yaml`, `roles/*.md`, and `entries/*.md` (structured metadata forms + Markdown editor), with visibility into entries flagged `needs_refinement`.
- **Inbox / Brain-Dump Mode**: paste rough anecdotes, old CVs, or bullet lists; LLM extracts structured frontmatter + Markdown drafts and flags ambiguities for user review before saving.
- **Conversational Interviewer Mode**: chat workflow where the LLM asks targeted follow-up questions to flesh out fuzzy memories, dates, role links, and impact, then writes/updates vault files.

---

## Phase 3: Rulesets, CV Drafting & Automated Multi-Turn Refinement Loop
*Goal: Generate tailored CVs from the full career vault and automatically critique/revise them against deterministic and fuzzy rules.*

- Ruleset management (`rulesets/*.yaml`) with starter presets (e.g. 2-page technical CV, 1-page executive summary, creative/advisory CV) plus ad-hoc per-request directives.
- Full-context drafting turn: serialize `career/` vault + target request (JD, title, or generic prompt) + ruleset → strict `cv.json` via Zod-backed structured output.
- Automated evaluation & revision engine:
  - **Deterministic checkers**: schema validation, exact rendered PDF page count vs ruleset limit, factual fidelity (dates, titles, companies against `career/`), required sections.
  - **Fuzzy checkers (LLM-as-Judge)**: qualitative checks against ruleset criteria (accuracy of framing, tone/seniority alignment, JD coverage).
  - Iterative critique → revise turns up to a configurable limit, streaming turn status and feedback to the UI.

---

## Phase 4: Human-in-the-Loop CV Studio, Direct Editing & Output Persistence
*Goal: Extend the refinement loop with human review, direct inline editing, knowledge feedback, and save/reload workflows.*

- Split-pane CV Studio UI: live deterministic HTML preview (with current PDF page count & rule status) alongside review tools.
- **Loop-based human refinement**: chat instructions and inline annotations anchored to specific sections/bullets feeding into the same revision turn mechanism.
- **Direct editing**: inline editing of any field, bullet, clarifier, or `sectionOrder` directly on `cv.json`, with live re-render and deterministic re-check.
- **Master History Feedback Loop**: extract and promote newly surfaced facts or anecdotes from a CV session back into `career/`.
- **Output persistence**: save finalized CVs (`cv.json`, `request.md`, `meta.yaml`) under `outputs/<slug>/` and reload any saved CV back into the studio for further refinement.

---

## Phase 5: Additional Templates & Visual Styling Options
*Goal: Support genuinely diverse CV presentations from the same `cv.json` schema.*

- Multiple deterministic HTML/CSS templates (e.g. Classic Clean, Executive Compact, Editorial/Creative) selectable per ruleset.
- Ruleset-configurable visual tokens (density, font pairing, accent color, page margins) bounded to keep layout deterministic and print-safe.

---

## Phase 6: Cloudflare Workers Deployment Readiness
*Goal: Enable seamless deployment to Cloudflare Workers without changing core application logic.*

- `R2VaultStore` adapter implementing `VaultStore` over a Cloudflare R2 bucket.
- `CloudflareBrowserPdfRenderer` adapter implementing `PdfRenderer` via Cloudflare Browser Rendering + `pdf-lib`.
- Thin `src/entry/worker.ts` entry point serving both the Hono API and compiled React static assets via Workers Assets.
- Deployment guide covering Wrangler secrets, R2/Browser bindings, and external authn/authz (e.g. Cloudflare Access).
