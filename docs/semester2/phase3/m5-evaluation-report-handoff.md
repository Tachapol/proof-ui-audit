# Phase 3 M5 Designer Evaluation Report Handoff

**Contract:** [m5-evaluation-report-contract.md](m5-evaluation-report-contract.md) (`proofui.intent-evaluation-report/1.0.0` + `proofui.evaluation-report/1.0.0`)  
**Base integration commit:** `e8be752` (`semester2/integration`, accepted Phase 3 M4)  
**Branch / Worktree:** `phase3/m5-designer-report` at `/private/tmp/proofui-phase3-m5`

M5 delivers a functional, read-only **Designer Evaluation Report MVP** reusing existing M1–M4 capture, evaluation, and policy APIs with zero new dependencies, zero dashboard redesign, zero extraction-scope expansion, and zero diff to Phase 2.1 `ProjectMapWorkspace.tsx`. Stopped cleanly before the final Phase 3 full regression suite.

## Implemented Components

### In-Dashboard Report Engine & Modal (`/intent`)
- `src/lib/intent-dashboard/report.ts` — Pure deterministic client/server engine (`proofui.intent-evaluation-report/1.0.0`) implementing fail-closed scope/pin validation (`IntentReportError`: `scope_mismatch`, `policy_not_found`, `unpublished_capture`), strictly separated `coverage.observedCapture` vs `coverage.policyEvaluation` (ambiguous and unavailable evidence are never counted as verified or conforming), observations-only mode (zero policy-violation claims when `policyVersion` is omitted), explicit `policyFindings` (`violations` and `scopedExceptions`), safe scoped screenshot references (no absolute paths or base64), approval/evidence provenance, known limitations, recommended review actions, and sanitized JSON/Markdown serializers.
- `src/components/intent/EvaluationReportDialog.tsx` — Native `<dialog closedby="any">` modal (with light-dismiss fallback) offering `Preview`, `Markdown`, and `JSON` tabs plus pinned `.md` and `.json` Blob downloads guaranteed to match the preview snapshot.
- `src/components/intent/IntentDashboardView.tsx` — Added compact `Generate Report` button (`data-testid="generate-report-btn"`) to the existing toolbar; preserved `← Studio` / `Project Map` links and M3.1/M4 layout verbatim. Auto-closes any open snapshot whenever the pinned scope changes.
- `src/components/intent/intent-dashboard.module.css` — Minimal additive report dialog styles supporting `320×640` mobile with zero horizontal overflow.

### Unified Project Report Endpoint & View (`GET /api/projects/{projectId}/report` & `/report`)
- `src/lib/project/report/{contract.ts,builder.ts,markdown.ts,api.ts}` — Reuses `buildIntentEvaluationReport` to expose aligned `ctaIntent.coverage` (`observedCapture` / `policyEvaluation`) and `ctaIntent.policyFindings` (`violations` / `scopedExceptions`).
- `src/app/api/projects/[[...parts]]/route.ts` — Additive `GET` dispatch for `parts = [projectId, 'report']`.
- `src/lib/evaluation-report/{api.ts,state.ts}`, `src/app/report/page.tsx`, `src/components/report/{EvaluationReportSession.tsx,EvaluationReportView.tsx,evaluation-report.module.css}` — Standalone read-only `/report` view with `@media print` styling.
- `src/components/project-map/ProjectMapWorkspace.tsx` — Restored byte-identical to `e8be752` (zero Phase 2.1 diff).

## Verification Matrix (All 9 Required Scenarios + Focused Checks)

| Scenario | Evidence | Result |
| --- | --- | --- |
| Observed-only report (`policyVersion: null`) | Vitest `report.test.ts` #1 + Playwright M5 + Live Copy A | `reportMode: 'observations_only'`, zero violation claims |
| Approved policy report (`v1` conforms) | Vitest `report.test.ts` #2 + Playwright M5 + Live Copy B | `4 conforms`, full approval provenance |
| Color violation (`v2` `#7B3F00`) | Vitest `report.test.ts` #3 + Playwright M5 + Live Copy B | Observed stays `equal`; `4 violations` flagged |
| Scoped exception (`v3` mobile Checkout `#315C8F`) | Vitest `report.test.ts` #4 + Playwright M5 | `1 approvedExceptions`, `1 policyViolations` (desktop) |
| Missing / ambiguous evidence | Vitest `report.test.ts` #5/#9 + Live Copy A (5-page `set_9f30137a-...`) | `6 verified / 4 ambiguous`; never counted as verified/passed |
| Historical policy selection (`v1` when `v2`/`v3` exist) | Vitest `report.test.ts` #6 + Playwright M5 + Live Copy B | Evaluates exact `v1`; never substitutes latest |
| Capture & revision mismatch | Vitest `report.test.ts` #7 + `evaluation-report/__tests__/state.test.ts` | Fails closed (`scope_mismatch` / `policy_not_found`) |
| Export consistency & hygiene | Vitest `report.test.ts` #8 + Playwright downloads + Live Copy A/B | MD/JSON match model; zero secrets, tokens, paths, or base64 |
| Source content immutability | Live Copy A & Copy B SHA-256 checks + frozen-fixture Vitest | `diff -u` empty across all original project/receipt/PNG/fixture bytes |

### Automated Checks (Inside `/private/tmp/proofui-phase3-m5`)

| Check | Result |
| --- | --- |
| `npm run typecheck` | Exit 0 |
| `npm run lint` | Exit 0 (0 new warnings; 4 inherited warnings + `next lint` deprecation) |
| `NEXT_TELEMETRY_DISABLED=1 npm run build` | Exit 0 (25/25 pages; `/intent` 23.8 kB, `/report` 11.9 kB) |
| Focused serial Vitest (`intent-dashboard`, `project/report`, `evaluation-report`, `project/intent`) with `PROOFUI_FROZEN_FIXTURE_DIR` | **12/12 files, 91 passed, 0 failed, 0 skipped** (20.34 s) |
| Playwright `tests/intent-dashboard.spec.ts` (15 existing M3/M4) + `tests/evaluation-report.spec.ts` (3) | **18/18 passed** (`127.0.0.1:3150`) |
| Playwright `tests/intent-dashboard.spec.ts -g "M5: Generate Report"` | **1/1 passed** (1.5 s, `127.0.0.1:3151`, including `320×640` mobile dialog overflow check) |

### Live Zero-Mock M4 Benchmark Smoke (`/private/tmp/proofui-m12-evidence.N7HeIX/after`)

- **Copy A (write gate OFF):** `POST .../policy-decisions` returned `403`. In Chromium `/intent`, `Generate Report` produced `4 verified / 0 ambiguous` on pair set (`set_208d529f-...`) and `6 verified / 4 ambiguous / 6 non-cohort excluded` on 5-page set (`set_9f30137a-...`). Markdown download (`6,101` bytes) and JSON download verified clean; SHA-256 immutability passed.
- **Copy B (write gate ON, random 64-hex `ownerSecret` & `bearerToken`):** Signed in, approved `v1` (`#9E3F1C`) and `v2` (`#7B3F00`). `Generate Report` reported `v2 active · 4 violations`, then after selecting historic `v1`, reported `v1 active · 4 conforms`. Zero secrets/tokens/local paths appeared in downloaded MD/JSON files; original project JSON, capture receipts, and PNGs stayed byte-identical.

## Deferred Non-Blocking Backlog

- **Server-side PDF export:** Browser print stylesheet (`@media print` on `/report`) covers MVP; add server PDF rendering only if batch PDF delivery is required.
- **Persisted report snapshots & cross-revision diffing:** Reports are generated on demand without mutating storage; archived snapshots and before/after diffs remain post-MVP.
- **Pagination of long policy histories:** Policy history summary lists all versions unpaginated (consistent with M4).
- **Phase 3 P1 interactive journeys & coordinated optimization:** Journey evaluation remains explicitly `not_evaluated` until P1 lands.
- **Multi-tenant / remote deployment & auth:** Preserves M4's trusted single-workspace local deployment assumptions.
- **Final Phase 3 full regression suite:** Intentionally not run yet per M5 instructions.
