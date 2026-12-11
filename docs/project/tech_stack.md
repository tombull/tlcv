# Tech Stack: tlcv (`tl;cv`)

This document defines the technology stack for **tlcv** (*`tl;cv`*), matching the requirements in [project_definition.md](./project_definition.md). The stack is optimized for a **simple, zero-friction local developer experience** while remaining cleanly deployable to **Cloudflare Workers** by isolating environment-specific concerns behind two small adapters. **tlcv** is published as an open-source GitHub repository, while each user's personal career vault (`data/`) is intended to live in a separate **private GitHub repository** (pointed to via `DATA_DIR` or cloned into `./data/`).

---

## 1. Core Stack Summary

| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| **Language** | **TypeScript** (end-to-end) | First-class on both Node and Cloudflare Workers (V8 isolates); shared strict types across API, schemas, renderer, and UI. |
| **Local Runtime & Package Manager** | **Node.js (LTS) + pnpm** | Familiar, fast, reliable local workflow with strict dependency management. |
| **Linting & Formatting** | **Biome** | Single fast tool for linting, formatting, and import sorting with minimal config. |
| **Backend / API** | **Hono** | Lightweight, Web Standards–based router built for Cloudflare Workers that runs identically on Node (`@hono/node-server`). |
| **Frontend UI** | **React + Vite + Tailwind CSS** | Fast local HMR, rich interactive UI for direct inline editing, annotations, and chat; compiles to static assets servable by Hono / Workers Assets. |
| **Schema & Validation** | **Zod** | Single source of truth for `cv.json`, YAML frontmatter, and ruleset schemas; integrates directly with structured LLM outputs. |
| **LLM Abstraction** | **Vercel AI SDK (`ai`)** | Provider-agnostic (Anthropic, OpenAI, Google Gemini, OpenRouter, Ollama), Workers-compatible, with Zod-backed structured output and streaming chat. Supports per-task model configuration (`draft`, `judge`, `intake`). |
| **Markdown & YAML Parsing** | **`yaml` (eemeli) + lightweight frontmatter parser** | Pure JavaScript with no native Node bindings—works identically locally and in Workers. |
| **Deterministic CV Renderer** | **Pure HTML/CSS templates** (Hono JSX or React `renderToStaticMarkup`) | Pure function `(cv, templateConfig) => html` with self-contained print CSS (`@page`), completely isolated from app UI styling. |
| **PDF Generation & Page Counting** | **Playwright (local)** / **Cloudflare Browser Rendering (Workers)** + **`pdf-lib`** | Renders the exact same HTML/CSS to PDF for pixel-identical web and PDF output. `pdf-lib` (pure JS) inspects the PDF buffer to report exact page count to the deterministic rules engine. |
| **Testing** | **Vitest** | Fast unit and integration testing for schemas, deterministic checkers, and storage adapters. |
| **Authn / Authz** | **External** | Intentionally omitted from application code. Bound to `localhost` locally; protected by Cloudflare Access or a reverse proxy if deployed. |

---

## 2. Local ↔ Cloudflare Workers Abstraction

Application logic (Hono routes, refinement loop, deterministic/fuzzy checkers, LLM orchestration, and HTML rendering) is **100% runtime-agnostic**. Only two interfaces vary between local and cloud deployments, wired up in thin entry points (`src/entry/local.ts` vs `src/entry/worker.ts`):

### 2.1 Storage Adapter (`VaultStore`)
All reads and writes to `career/`, `rulesets/`, and `outputs/` go through a minimal async path-based interface:

```ts
export interface VaultStore {
  list(prefix: string): Promise<string[]>;
  read(path: string): Promise<string | null>;
  write(path: string, content: string): Promise<void>;
  delete(path: string): Promise<void>;
}
```

- **Local (`LocalFsVaultStore`)**: Reads and writes plain files directly under `./data/` using `node:fs/promises`, preserving full human-editability and Git workflows.
- **Cloudflare Workers (`R2VaultStore`)**: Maps the exact same logical paths (`career/roles/...`, `rulesets/...`, `outputs/...`) to object keys in a **Cloudflare R2** bucket.

### 2.2 PDF Renderer Adapter (`PdfRenderer`)
```ts
export interface PdfRenderResult {
  pdf: Uint8Array;
  pageCount: number;
}

export interface PdfRenderer {
  renderHtmlToPdf(html: string): Promise<PdfRenderResult>;
}
```

- **Local (`PlaywrightPdfRenderer`)**: Uses a local headless Chromium instance via Playwright to print the HTML to PDF, then inspects page count with `pdf-lib`.
- **Cloudflare Workers (`CloudflareBrowserPdfRenderer`)**: Uses the **Cloudflare Browser Rendering** Workers binding (`@cloudflare/puppeteer` or Browser Rendering API) to print the exact same HTML to PDF, then inspects page count with `pdf-lib`.

---

## 3. High-Level Repository Layout

```text
tlcv/
├── data/                    # Gitignored local career vault (separate private Git repo)
├── data.example/            # Committed fictional sample vault for previews & tests
├── docs/
│   ├── project/             # Project definition, tech stack, reference template
│   └── initial_implementation/  # Phase plan & per-phase specs
├── src/
│   ├── shared/              # Zod schemas (cv.json, rulesets, frontmatter) & shared types
│   ├── core/                # Runtime-agnostic domain logic
│   │   ├── llm/             # Provider-agnostic AI SDK wrapper & per-role model config
│   │   ├── engine/          # Draft → Evaluate (deterministic + fuzzy) → Revise loop
│   │   ├── templates/       # Pure HTML/CSS deterministic CV templates
│   │   └── ports/           # VaultStore & PdfRenderer interfaces
│   ├── adapters/            # Local FS / R2 stores & Playwright / CF Browser PDF renderers
│   ├── api/                 # Hono routes (vault CRUD, intake, generation, refinement, render)
│   ├── entry/               # Thin local (Node) and Cloudflare Workers entry points
│   └── web/                 # React + Vite + Tailwind frontend
├── biome.json
├── wrangler.toml            # Cloudflare Workers config (R2 + Browser Rendering bindings)
└── package.json
```

---

## 4. Configuration & Secrets

- **Local**: `.env` file for LLM provider API keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, etc.), model-per-role mappings, and `DATA_DIR=./data`.
- **Cloudflare Workers**: Wrangler secrets for API keys, environment variables for model mappings, and native bindings for R2 (`VAULT_BUCKET`) and Browser Rendering (`BROWSER`).
