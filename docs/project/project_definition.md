# Project Definition: tlcv (`tl;cv`)

## 1. Overview & Goals

**tlcv** (*`tl;cv`*, a pun on *`tl;dr`*) is an open-source, personal, local / self-hosted web application designed to distill a long, diverse career history (25+ years across many roles, skills, and domains) into tailored CVs for web display and PDF export.

Given a job description, a target job title, or a general prompt, the system combines **full-context LLM synthesis** with a **multi-turn rules and human-in-the-loop refinement loop**, feeding into a **completely deterministic rendering pipeline**.

### Publishing & Repository Separation
- **Application (`tlcv`)**: Published as an open-source GitHub repository containing the web app, schemas, rendering engine, templates, and fictional example data (`data.example/`).
- **Personal Career Vault (`data/`)**: Kept completely separate from the application repository (gitignored in `tlcv` and configurable via `DATA_DIR`), allowing each user to store and version-control their own career history in a **private GitHub repository**.

---

## 2. Core Architectural Principles

- **Personal & Local-First**: Single-user, self-hosted/local web app with no multi-user authentication overhead. All career data and outputs live on disk.
- **Human-Editable Files + Structured Metadata**: Master career data is stored as plain files (Markdown with YAML frontmatter), making it easy to inspect, edit in any text editor, and version-control in Git, while keeping key facts (dates, companies, titles, tags) strictly structured.
- **Full-Context LLM Usage**: Because a single person's entire career corpus fits comfortably within a modern LLM context window, the system leans on full-context synthesis rather than complex retrieval/RAG pipelines.
- **Unified Multi-Turn Refinement Loop**: Automated deterministic checks, fuzzy LLM-based evaluations, and human-in-the-loop feedback all operate through the same iterative critique-and-revise mechanism.
- **Strict Separation of Content and Presentation**: LLMs produce a structured CV document (`cv.json`); a completely deterministic layout engine renders that structure into web views and PDFs.
- **Provider-Agnostic LLM Layer**: Model providers and models are configurable by role (e.g., a flagship model for drafting/refinement, a faster/cheaper model for intake questions and fuzzy rule checks).

---

## 3. Data Design & On-Disk Layout

The application reads from and writes to a local workspace directory (optionally backed by a lightweight in-memory or local index for fast UI browsing and gap detection):

```text
data/
├── career/                  # Master career knowledge base
│   ├── profile.yaml         # Contact details, links, education, certifications
│   ├── roles/               # One file per job (YAML frontmatter + Markdown body)
│   │   └── 2021-example-widgets.md  # Strict metadata (company, title, dates, skills) + prose
│   └── entries/             # Loose anecdotes, projects, tech lists, achievements
│       └── migration-story.md  # Optionally linked to a role; may be fuzzy/incomplete
├── rulesets/                # Reusable CV profiles & generation directives
│   ├── principal-2p.yaml    # Template, deterministic rules, fuzzy judge criteria
│   └── executive-1p.yaml
└── outputs/                 # Saved final CVs (one folder per saved CV)
    └── example-widget-lead/
        ├── cv.json          # Final structured CV document
        ├── request.md       # Original job description / prompt + ad-hoc directives
        └── meta.yaml        # Ruleset used, timestamps, notes
```

- **Fuzzy & Incomplete Entries**: Entries in `career/entries/` do not need to be fully structured on creation. They can carry status flags (e.g., `needs_refinement: true`) so the system can prompt the user to flesh out missing dates, links, or outcomes over time.
- **Output Persistence**: Only the finalized CV for each requirement is saved (rather than full intermediate draft histories), but any saved CV can be reloaded into the refinement loop for further iteration.

---

## 4. Core Functional Workflows

### 4.1 Experience Capture & Refinement (Intake)
Capturing 25 years of experience should be low-friction and support diverse input forms (anecdotes, project write-ups, technology lists, pasted old CVs):
- **Inbox / Brain-Dump Mode**: Paste rough notes, old CVs, or bullet points. An LLM parses structured metadata, drafts files in `career/`, and flags gaps or ambiguities for later cleanup.
- **Conversational Interviewer Mode**: Chat with the system to record a memory or project. The LLM asks targeted follow-up questions (rough dates, team size, role link, measurable impact) and writes the resulting structured + prose record.
- **Direct Editing**: Browse and edit structured metadata and Markdown content directly via the web UI or on disk.

### 4.2 CV Generation & Automated Refinement Loop
To create a CV, the user provides a **target request** (job description, job title, or generic request), selects a **ruleset**, and optionally adds **ad-hoc directives**.

1. **Draft Turn**: The LLM reads the master career vault, target request, and ruleset directives, and generates a structured CV conforming to a strict schema (`cv.json`).
2. **Evaluation Turn**: A rules engine inspects the draft (and its rendered output) using two classes of checkers:
   - **Deterministic Checkers**: Programmatic validations such as exact rendered PDF page count (e.g., max 2 pages), schema validity, required sections, and factual fidelity (dates, company names, and titles matching `career/`).
   - **Fuzzy Checkers (LLM-as-Judge)**: Qualitative evaluations against ruleset criteria (e.g., *"Does this accurately reflect the source experience?"*, *"Is the framing appropriate for a senior leadership role?"*, *"Does it address the key requirements in the JD?"*).
3. **Revision Turn**: Structured feedback from failed checks is fed back to the LLM to produce a revised `cv.json`. This repeats until checks pass or a configured turn limit is reached.

### 4.3 Human-in-the-Loop Review & Editing
Once automated refinement finishes (or at any point), the user reviews the rendered CV in the web UI:
- **Loop-Based Refinement**: Provide chat-style instructions or attach inline annotations to specific sections/bullets, feeding them into the exact same turn-based revision mechanism.
- **Direct Editing**: Click into any section or bullet to edit the underlying structured CV directly, with immediate live re-rendering and deterministic rule re-checking.
- **Master History Feedback Loop**: When new career details or clarifications surface during CV refinement, the user can promote/save them back into `career/` so future CVs benefit.
- **Save & Reload**: Save the finalized CV under `outputs/` (along with its request and ruleset), with the ability to reload it later and re-enter the refinement loop.

### 4.4 Deterministic Rendering & Output Pipeline
- **Single Structured Source (`cv.json`)**: All outputs are generated purely deterministically from the structured CV schema and the selected layout template.
- **Multi-Format Output**: Produces both a **web preview** and a **downloadable PDF** with consistent layout and typography.
- **Ruleset-Driven Variety**: Different rulesets and templates can produce markedly different CV styles (e.g., 1-page executive summary, 2-page technical CV, consulting bio) while staying within the deterministic rendering pipeline.
- **Layout Introspection**: The renderer exposes measurable output properties (such as exact page count and overflow detection) back to the deterministic rules engine during refinement.

---

## 5. Intentionally Out of Scope (v1)

- Multi-user accounts, authentication, or public hosting of live recruiter CV links.
- Vector databases / RAG retrieval over career data.
- Persisting full turn-by-turn draft histories for every generated CV.
- Technology stack selection (to be defined separately in a follow-up tech stack document).
