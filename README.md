# ProofUI Audit PoC

A research proof-of-concept for **Evidence-Based UX/UI Optimization with Designer-in-the-Loop Validation**.

This tool provides deterministic, WCAG-informed measurements for five selected criteria and two pilot advisory metrics, presents grouped evidence-based issue cards, offers an interactive Visual Canvas Overlay with zero-gutter live viewport rendering, multi-role AI critique in Critique Studio, in-browser automated remediation in the Component Sandbox, and structured designer review decisions — all without claiming full WCAG conformance.

## Scope

### Five WCAG 2.2-Informed Criteria:
1. **Text Contrast** (SC 1.4.3) — 4.5:1 normal text, 3:1 large text
2. **Non-text Contrast** (SC 1.4.11) — 3:1 UI components and graphical objects
3. **Target Size** (SC 2.5.8) — 24×24 CSS px minimum
4. **Reflow** (SC 1.4.10) — No 2D scrolling at 320 CSS px
5. **Text Spacing** (SC 1.4.12) — Content resilience under WCAG spacing overrides

All audit criteria use a deterministic tri-state status: `pass`, `candidateFail`, or `needsReview`.

### Two Pilot Advisory Metrics:
1. **Touch Target Spacing** — Nearest neighbor distance (8 px threshold) and overlap detection using real pointer hit-areas.
2. **Heading Hierarchy** — Sequential heading depth and skip detection (e.g. H2 → H4) with parent component context.

Advisory findings are surfaced with human-readable language (e.g. *Email field and Continue button overlap distance: 0 px*) and an explicit **Project advisory** badge.

## Core Features & Subsystems

- **Home Project Dashboard & Context-Aware Workspace (`/`)**:
  - **Home Dashboard**: Displays saved projects with live HTML thumbnails, color-coded 3-tier pass-rate badges (`>= 80%` green, `60–79%` yellow, `< 60%` red) reflecting `Approved → Best → Baseline` (or project-wide Overall pass rate for multi-page sites), pin/rename/search controls, and dual IndexedDB + `localStorage` persistence.
  - **Context-Aware Input & Batch Summary**: Supports folder/file upload (HTML/CSS/JS/images) and direct HTML paste, AI `Auto-generate context` (`Product Goal`, `Target Audience`, `Brand Keywords`, `Theme Colors`), input locking while auditing, and **Multi-Page Summary** (`Overall` vs `Selected Page`, `Pages Overview` sorted worst-first, Markdown/JSON/HTML export).
- **36-Metric Self-Audit & Interactive Studio (`/`)**:
  - Evaluates **36 deterministic metrics** (18 UX + 18 UI across 6 pillars: 7 `audit-rule` + 29 `dom-check`) rendered via Playwright at Desktop (`1280×800`) and Mobile (`320×640`).
  - **Choose Metrics**: Dynamically syncs with the active iteration (`activeSnapshot`), pre-selects `Fail` checks while keeping `Needs Review` items gated behind explicit **Confirm for fix**, supports drag-and-drop reprioritization, and provides **Optimization Goal** quick presets (including *Preserve Layout & Brand*).
  - **Interactive Canvas & Design Inspector**: Supports `Split` / `Slider` / `After` previews, outline-only element highlighting that preserves original backgrounds, auto-scroll to highlighted elements, automatic `320px` Mobile Reflow viewport switching & restore, **Metrics Score** UX/UI breakdown (`Hide N/A`), **Goal Alignment**, multimodal **VLM Visual Review**, **Gate 1 Check** rejection details, multi-round continuation (`Iteration 1, 2, 3...`), and `AbortController`-backed cancellation when switching projects/pages.
  - **Two AI Optimization Modes**:
    - **Targeted Patch**: Structured JSON patches (CSS rules, attributes, tag renames via Cheerio) with incremental Gate 1 progress checks and up to 2 feedback-guided retries.
    - **Full Redesign**: Self-contained HTML/CSS rewrites protected by **SVG/Base64/Font Asset Lock** (`lockHtmlAssets`), **Light/Dark Surface Polarity Lock**, deterministic **Content-Loss Guard**, and immediate early stopping on no improvement.
- **Controlled Calibration Fixtures (`/fixtures`)**: 12 paired inspection cases (`UI-01` to `UI-12`) pairing known defects side-by-side with passing references across Contrast, Target Size, Reflow, and Text Spacing.
- **AI Observability & Telemetry (`/ai` & `/api/ai/status`)**: Live model health checks (`gpt-6-luna`, `qwen3.8-27b`, `gemini-2.5-flash`), masked gateway & retry configuration summary, reliability/token/cost cards, and filterable `.proofui-data/ai-logs.json` request/fallback logs (`All`, `Errors / 429`, `Fallbacks`, Export JSON, Clear Logs).
- **Multi-Role Critique Studio (`/studio`) & Component Sandbox (`/sandbox`)**: Multi-perspective AI design critique and isolated CSS remediation playground from earlier PoC exploration.
- **Research & Pilot Benchmarks (`docs/research/`)**: Standardized UI-01 through UI-12 benchmark test cases, expert rubric & blind evaluation protocol, and PostgreSQL knowledge base schema proposal (`docs/KNOWLEDGE_BASE.md`).

## Prerequisites

- **Node.js** >= 18
- **npm** >= 9

## Setup

```bash
# Install dependencies
npm install

# Install Playwright browsers (required for auditing and E2E tests)
npx playwright install chromium
```

## Development

```bash
# Start the development server on port 3123
npm run dev
```

Open [http://localhost:3123](http://localhost:3123) in your browser. The default view presents the local fixture selector for immediate use without an external URL.

## Commands

| Command | Description |
|---|---|
| `npm run dev` | Start development server (port 3123) |
| `npm run build` | Production build |
| `npm start` | Start production server (port 3123) |
| `npm run typecheck` | TypeScript strict mode check |
| `npm run lint` | ESLint check |
| `npm run test` | Run Vitest unit tests |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run test:e2e` | Run Playwright E2E tests |

## Production Build

```bash
npm run build
npm start
```

## Environment Variables

| Variable | Required | Description |
|---|---|---|
| `CPE_API_KEY` / `LLM_API_KEY` | No | API key for the OpenAI-compatible LLM/VLM gateway. All AI stages (JSON Patch, Full Redesign, VLM Judge, Goal Alignment, Context Detection) default to **`gpt-6-luna`** and automatically fall back to **`qwen3.8-27b`** when unavailable or rate-limited. |
| `CPE_API_BASE_URL` / `LLM_BASE_URL` | No | OpenAI-compatible gateway base URL (defaults to `https://gateway.ai.cpe.kmutt.ac.th/v1`, or auto-routes `xpl_`-prefixed keys to `https://api.experientiallabs.ai/v1`). |
| `CPE_MODEL` / `LLM_MODEL` / `VLM_MODEL` | No | Override primary text/vision gateway model (default: `gpt-6-luna`, fallback: `qwen3.8-27b`). |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | No | Optional secondary Google Gemini API key and model override (default: `gemini-2.5-flash`). When no AI provider is configured, deterministic rules and templates remain available. |

Copy `.env.example` to `.env.local` and configure as needed.

## Local Fixtures

The default first-run experience uses local fixture pages that demonstrate all five criteria with pass, candidateFail, and needsReview cases. No external network access is required.

Available fixture categories:
- **Target Size** — Buttons and links at various dimensions
- **Contrast** — Normal text, large text, UI components, complex backgrounds
- **Reflow** — Fluid layout, fixed overflow, essential 2D tables, nested scrolling
- **Text Spacing** — Fluid containers, fixed-height clipping, horizontal clipping, obscured controls

## Workflow

1. **Select Target**: Choose a public website URL, local test fixture, or paste an HTML/CSS code snippet.
2. **Execute Audit**: Headless Chromium evaluates the 5 WCAG criteria and 2 pilot metrics across Desktop (1440px), Mobile (375px), and Reflow (320px).
3. **Inspect Evidence**: View prioritized findings on the URL-first audit dashboard (`?runId=...`) and inspect pins with zero-gutter live viewport rendering on the **Visual Canvas Overlay**.
4. **Multi-Role AI Critique**: Open Critique Studio (`/studio`) to run multi-agent design evaluations across UX, Design System, Accessibility, and Product Management perspectives.
5. **Component Remediation**: Jump directly into the **Component Sandbox** (`/sandbox`) to generate fixes, run automated in-browser re-audit verification, and check for layout regressions.
6. **Record Review Dispositions**: Assign review status (**Confirmed Issue**, **False Positive**, **Needs Review**, **Accepted Risk**) with reviewer rationale, separate from Edit Scope or Reprioritize actions.
7. **Export & Report**: Generate complete JSON and Markdown audit reports containing verified measurements, screenshot evidence, sandbox iteration proof, and full decision trails.

## Architecture

- **Next.js 15 (App Router)** with TypeScript strict mode
- **Playwright** for headless browser execution, subpixel DOM geometry, and runtime screenshots
- **Zod** for schema validation at all network and data boundaries
- **Vitest** for fast unit and integration testing (331 tests across 38 suites)
- **Playwright E2E** with 7 aligned Chromium spec files (30 tests) in `tests/`
- **Local JSON Storage** with atomic file writing (`.proofui-data/`)
- **Lucide Icons** for consistent accessible iconography

## Documentation

- [`docs/STUDIO.md`](docs/STUDIO.md) — Critique Studio workflow and multi-role AI design debate reference
- [`docs/REQUIREMENTS.md`](docs/REQUIREMENTS.md) — Complete requirements checklist
- [`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md) — Phased execution plan
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) ([ภาษาไทย](docs/ARCHITECTURE.th.md)) — System architecture, use case, and user flow diagrams
- [`docs/DECISIONS.md`](docs/DECISIONS.md) — Technical and architectural decision log
- [`docs/KNOWLEDGE_BASE.md`](docs/KNOWLEDGE_BASE.md) — PostgreSQL editorial design knowledge catalog proposal
- [`docs/research/pilot-metrics.md`](docs/research/pilot-metrics.md) — Pilot advisory metrics specification
- [`docs/research/pilot-freeze-workflow.md`](docs/research/pilot-freeze-workflow.md) — Pilot benchmark freeze and validation workflow
- [`docs/METRICS.md`](docs/METRICS.md) ([English](docs/METRICS.en.md)) — Comprehensive metrics and measurement reference

## License

This is a research prototype. No license is specified.

## Issue review dispositions

Issue cards support an independent review status: **Confirmed Issue**, **False
Positive**, **Needs Review**, or **Accepted Risk**. Accepted risk acknowledges a
real issue that remains unfixed; it does not mark the automated check as passed.
Every new issue review requires a rationale and a self-reported reviewer/risk
approver name. This PoC has no authenticated reviewer identity.

Review transitions are appended to the decision log and included in JSON and
Markdown exports. Editing recommendations and reprioritizing preserve the review
status. Existing accept/reject events remain readable as confirmed issue/false
positive; legacy actions without a reviewer are not attributed to an earlier
reviewer. Candidate fix approval remains separate from issue review.

Run `npm run test:e2e` to execute the 7 aligned Playwright E2E specs (30 tests in `tests/`) covering contrast, target size, reflow, text spacing, decision persistence, pilot metrics, and report export without requiring an external AI provider.
