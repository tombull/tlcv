# tlcv (`tl;cv`)

> *`tl;cv`* — Distill a decades-long career vault into tailored, print-ready CVs using full-context LLMs, deterministic layout rules, and human-in-the-loop refinement.

**tlcv** is an open-source, local-first web application (with a clean adapter boundary for optional Cloudflare Workers deployment) designed for people with long, diverse career histories. Keep your full career knowledge base as plain, human-editable Markdown and YAML files in your own **private Git repository**, and use `tlcv` to synthesize tailored web and PDF CVs on demand.

---

## Core Ideas

- **Local-First & File-Backed**: Career history lives in plain Markdown + YAML frontmatter (`profile.yaml`, `roles/*.md`, `entries/*.md`)—editable in any text editor and version-controlled in your own private repo (`./data/` or via `DATA_DIR`).
- **Low-Friction Experience Capture**: Record structured roles or fuzzy anecdotes/projects via brain-dump parsing or a conversational interviewer that helps refine missing details over time.
- **Unified Multi-Turn Refinement Loop**: Full-context LLM drafting paired with deterministic checkers (schema validity, exact PDF page count, factual date/title fidelity), fuzzy LLM-as-judge evaluations, and human-in-the-loop chat/annotations.
- **Deterministic Rendering**: LLMs produce strict structured JSON (`cv.json`); pure HTML/CSS templates render pixel-identical web previews and PDFs, supporting standard sections, clarifiers, creative custom sections, and configurable section ordering.
- **Cloudflare Workers–Ready**: Storage (`VaultStore`: Local FS ↔ Cloudflare R2) and PDF rendering (`PdfRenderer`: Playwright ↔ Cloudflare Browser Rendering) are isolated behind thin adapters.

---

## Project Documentation

- **[Project Definition](docs/project/project_definition.md)** — Goals, architectural principles, data layout, and core workflows
- **[Tech Stack](docs/project/tech_stack.md)** — TypeScript, Hono, React + Vite + Tailwind, Zod, Vercel AI SDK, Biome, Vitest, and Cloudflare Workers adapters
- **[CV Template Reference](docs/project/cv_template_example.html)** — Generic reference HTML/CSS template illustrating every mandatory and optional field in `cv.json`
- **[Implementation Phases](docs/initial_implementation/implementation_phases.md)** — Six-phase incremental roadmap
- **[Phase 1 Specification](docs/initial_implementation/phase_1/phase_1_spec.md)** — Detailed spec for foundation, schemas, vault storage, and deterministic rendering

---

## Privacy & Your Career Vault

This repository contains **only** the `tlcv` application and fictional example data (`data.example/`). Your personal career vault (`data/`) is strictly gitignored and should be kept in a separate **private Git repository** (cloned into `./data/` or referenced via `DATA_DIR`).

---

## Status

**Phase 1 is complete** — foundation, Zod schemas, local file-backed vault storage, deterministic HTML/PDF rendering (`generic` template + Playwright/pdf-lib), Hono API, and live-reloading Vite template preview are implemented and tested.

### Quick Start

```bash
pnpm install      # Install dependencies
pnpm seed         # Optional: copy data.example/ into gitignored data/
pnpm dev          # Start local API (127.0.0.1:3001) + Vite preview UI (localhost:5173)
pnpm test         # Run Vitest unit & integration test suite
pnpm check        # Run Biome lint/format check + TypeScript typecheck
```

## License

MIT — see [LICENSE](LICENSE).
