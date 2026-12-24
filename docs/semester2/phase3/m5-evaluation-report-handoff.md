# Phase 3 M5 Designer Evaluation Report Handoff

**Contract:** [m5-evaluation-report-contract.md](m5-evaluation-report-contract.md) (`proofui.evaluation-report/1.0.0`)  
**Base integration commit:** `e8be752` (`semester2/integration`, accepted Phase 3 M4)  
**Branch / Worktree:** `phase3/m5-designer-report` at `/private/tmp/proofui-phase3-m5-report`

M5 delivers the read-only **Designer Evaluation Report MVP** compiling existing M1–M4 records (project graph, committed 36-metric page audits, immutable CTA intent captures, and immutable designer-approved policy versions) into a web deliverable (`/report`) and downloadable JSON/Markdown exports. M1–M4 foundations, `ProjectSchema` (`2.0.0`), M1 extraction, and M4's default-off write gate (`PROOFUI_INTENT_POLICY_WRITES_ENABLED`) remain untouched.

## Implemented Components

### Backend (`src/lib/project/report/` & Route)
- `src/lib/project/report/contract.ts` — Zod schema and TypeScript types (`proofui.evaluation-report/1.0.0`) enforcing `hasCollapsedCompositeScore: false`, `isReadOnly: true`, `constraintsOptimization: false`, and `ctaIntentIsWcagResult: false`.
- `src/lib/project/report/builder.ts` — Pure deterministic compiler aggregating:
  - Project Map pages, edge summaries, and shared component clusters;
  - Committed per-page 36-metric results (keeping out-of-scope pages marked `not_in_job_scope`);
  - Distinct Observed tokens, Inferred advisory summaries, and explicit-version Approved policy compliance via existing `evaluateCaptureSet` / `toApiObservation`;
  - Unconflated prioritized recommendations across `evidence_integrity` (`P0`), `cta_intent_policy` (`P1`), `page_audit_wcag`, `page_audit_advisory`, and `cta_intent_advisory` (`P2`);
  - Explicit `not_evaluated` user journey status when no journey evaluations exist on the revision.
- `src/lib/project/report/markdown.ts` — Deterministic Markdown generator reusing `escapeHtml`, `sanitizeMarkdownProse`, `safeCodeFence`, and `safeInlineCode` to neutralize HTML tags, heading/rule spoofing, and spreadsheet formulas with zero local paths or base64 PNGs.
- `src/lib/project/report/api.ts` — `GET /api/projects/{projectId}/report` handler supporting `revisionId`, `jobId`, `captureSetId`, `policyVersion` (explicit only — never auto-selects `latestVersion`), `format` (`json` | `markdown` | `md`), and `download`. Sets `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`.
- `src/app/api/projects/[[...parts]]/route.ts` — Additive `GET` dispatch for `parts = [projectId, 'report']`.

### Frontend (`/report`, `src/lib/evaluation-report/`, `src/components/report/`)
- `src/lib/evaluation-report/api.ts` — Strict scope-bound client validating pinned identifiers, invariants, and same-origin artifact handles (reusing M3/M4 guards).
- `src/lib/evaluation-report/state.ts` — Pure reducer preserving authoritative URL pins, explicit user clears, sequence guards against stale responses, and never auto-selecting `policyVersion`.
- `src/app/report/page.tsx` — Server page wiring URL query params (`project`, `revision`, `job`, `captureSet`, `policyVersion`).
- `src/components/report/{EvaluationReportSession.tsx,EvaluationReportView.tsx,evaluation-report.module.css}` — Semantic 7-section report UI with responsive scrollable tables, native `<details>` disclosures, reused `AnnotatedScreenshot` / `ScreenshotInspectorDialog`, `@media print` rules, and JSON/Markdown export links.
- Minimal additive `Report` links added to `src/components/intent/IntentDashboardView.tsx` and `src/components/project-map/ProjectMapWorkspace.tsx`.

## Verification Evidence

All checks ran inside `/private/tmp/proofui-phase3-m5-report`.

| Check | Result |
| --- | --- |
| `npm run typecheck` | Exit 0 |
| `npm run lint` | Exit 0 (0 new warnings; 4 inherited warnings + existing `next lint` deprecation) |
| `NEXT_TELEMETRY_DISABLED=1 npm run build` | Exit 0 (25/25 pages; `/report` 11.8 kB) |
| Final serial Vitest (`src/lib/project/report/__tests__/`, `src/lib/evaluation-report/__tests__/`, `src/lib/project/intent/__tests__/`, `src/lib/intent-dashboard/__tests__/`) with `PROOFUI_FROZEN_FIXTURE_DIR=/Users/mysteriouz/Projects/proof-ui-audit/artifacts/fixtures/ecommerce-bench-v1` | **11/11 files, 82 passed, 0 failed, 0 skipped** (10.26 s) |
| Isolated Playwright `tests/evaluation-report.spec.ts` (production build, `127.0.0.1:3146`) | **3/3 passed** (2.1 s) |
| Isolated Playwright `tests/intent-dashboard.spec.ts` (production build, `127.0.0.1:3145`) | **15/15 passed** |
| Targeted Playwright `tests/project-map.spec.ts -g "zero mobile overflow\|imports five pages"` (production build, `127.0.0.1:3147`) | **3/3 passed** (13.4 s) |

## Live Zero-Mock Smoke & Immutability

Executed against the fresh production build on `127.0.0.1:3146` using a disposable copy of accepted M1.2 evidence (`/private/tmp/proofui-m12-evidence.N7HeIX/after`) with `PROOFUI_INTENT_POLICY_WRITES_ENABLED` unset:

- `GET /api/projects/prj_2ba5e08f-4114-4b58-8af1-cbf791668e6d/report?revisionId=rev_ecae3951-30c7-4eb4-9c0f-7e1e7af88b15&captureSetId=set_208d529f-58f2-402c-90ad-57cd8fe735ad` → `200 OK` (`status: 'completed'`, 4 slots, `hasCollapsedCompositeScore: false`, `ctaIntentIsWcagResult: false`, `policyVersion: null`, zero local paths/base64).
- Same query with `&format=markdown` → `200 OK` (7,878 bytes, `text/markdown; charset=utf-8`, `Content-Disposition: attachment`, zero local paths).
- Default-off M4 write gate: `POST .../intent/policy-decisions` → `403 policy_writes_disabled`.
- Live Chromium `/report` render: real `#9E3F1C` token displayed, `imgStats: { total: 4, broken: 0 }`, `consoleErrors: 0`, `pageErrors: 0`.
- Byte-for-byte SHA-256 check across all copied `projects/` and `intent/` files before and after all reads/exports/renders: `diff -u` empty (**zero mutations**).

## Deferred Non-Blocking Backlog

- **Server-side PDF export:** Browser print stylesheet (`@media print`) covers MVP; add server PDF generation only if automated batch PDF delivery is needed.
- **Persisted report snapshots & cross-revision diffing:** Current reports compile on demand (`GET`); immutable report archival and before/after revision comparisons remain post-MVP.
- **Pagination of long policy histories:** Policy history is currently returned unpaginated (consistent with M4).
- **Phase 3 P1 interactive user journeys & coordinated optimization:** Journey evaluations show explicit `not_evaluated` until P1 journey execution lands; before/after optimization sections follow P1 coordinated optimization.
- **Multi-tenant / remote deployment & auth:** Preserves M4's trusted single-workspace local deployment assumptions.
