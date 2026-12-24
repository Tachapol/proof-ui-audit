# Phase 3 M5 Designer Evaluation Report Contract

**Contract version:** `proofui.evaluation-report/1.0.0` (project API) · `proofui.intent-evaluation-report/1.0.0` (in-dashboard report)  
**Base integration commit:** `e8be752` (`semester2/integration`, accepted Phase 3 M4)  
**Branch / Worktree:** `phase3/m5-designer-report` at `/private/tmp/proofui-phase3-m5`  
**Scope:** Read-only, deterministic Designer Evaluation Report MVP.

The Designer Evaluation Report compiles existing accepted M1–M4 evidence — project graph structure, committed 36-metric page audits, immutable CTA intent captures, and immutable designer-approved policy versions — into:
1. An in-dashboard **Generate Report** action on `/intent` opening a pinned preview dialog (`Preview`, `Markdown`, `JSON`) with downloadable `.md` and `.json` exports (`src/lib/intent-dashboard/report.ts` + `src/components/intent/EvaluationReportDialog.tsx`).
2. A unified read-only project report endpoint (`GET /api/projects/{projectId}/report`) and `/report` web view that share the same separated `coverage.observedCapture` vs `coverage.policyEvaluation` and `policyFindings` (`violations` / `scopedExceptions`) engine.

No existing `ProjectSchema` (`2.0.0`), M1 extraction, M2 capture contract, M3 dashboard behavior, or M4 policy write gate is modified.

---

## Core Invariants

1. **Read-only compilation (`GET` only):** Compiling or exporting a report never writes to project JSON, frozen fixtures, capture receipts, PNGs, or policy storage.
2. **No unvalidated single score (`hasCollapsedCompositeScore: false`):** Dimensions remain separated with explicit coverage denominators (`applicable`, `passed`, `failed`, `needsReview`, `notEvaluated`, `notApplicable`).
3. **Strict evidence layers:** Observed measurements, inferred advisory suggestions, and designer-approved policy compliance are reported in distinct fields and sections. `ctaIntentIsWcagResult: false` and `constraintsOptimization: false` are always enforced.
4. **Explicit pinning:** `(projectId, revisionId, jobId?, captureSetId?, policyVersion?)` are always explicit. Omitting `policyVersion` **never** evaluates against `latestVersion` implicitly; policy history is still returned for reviewer visibility.
5. **No local paths or base64 artifacts:** Raw filesystem paths and base64-encoded PNG bytes never appear in JSON or Markdown outputs. Screenshot references use strictly scoped `/api/projects/{projectId}/intent/artifacts/...` handles.
6. **Deterministic compilation:** Report compilation executes zero LLM/VLM calls and sorts tokens, recommendations, and summaries deterministically.

---

## Endpoint

### `GET /api/projects/{projectId}/report`

All responses include:
- `Cache-Control: no-store`
- `X-Content-Type-Options: nosniff`

#### Query Parameters

| Parameter | Required | Validation & Behavior |
| --- | --- | --- |
| `revisionId` | No | Validated with `RevisionIdSchema`. Defaults to `project.revision.revisionId`. Returns `409 conflict` if it does not match the project's current revision. |
| `jobId` | No | Validated with `JobIdSchema`. Returns `404 not_found` if absent from the project, or `409 conflict` if `job.lockedRevisionId !== revisionId`. When omitted, `pageAudit.status` is `'not_evaluated'`. |
| `captureSetId` | No | Validated with `SetIdSchema`. Returns `404 not_found` if absent, `409 conflict` if the capture set is unpublished (`queued`, `running`, `interrupted`), or `422` if the receipt or ownership is corrupt. When omitted, `ctaIntent.status` is `'not_evaluated'`. |
| `policyVersion` | No | Positive integer (`^[1-9]\d*$`), else `400 invalid_request`. Returns `404 not_found` if absent or `422` if corrupt. **Never defaults to `latestVersion`.** When omitted, `ctaIntent.evaluation.approved` is `null`. |
| `format` | No | `'json'` (default), `'markdown'`, or `'md'`. Invalid value returns `400 invalid_request`. |
| `download` | No | `'1'` or `'true'` adds `Content-Disposition: attachment; filename="..."` on JSON responses. Markdown responses always include `Content-Disposition: attachment`. |

#### Response Formats

- **JSON (`format=json`):** `200 OK`, `Content-Type: application/json; charset=utf-8`. Body conforms to `DesignerEvaluationReportSchema` (`contractVersion: 'proofui.evaluation-report/1.0.0'`).
- **Markdown (`format=markdown` | `format=md`):** `200 OK`, `Content-Type: text/markdown; charset=utf-8`, `Content-Disposition: attachment; filename="proofui-evaluation-report-<projectId>-<revShort>.md"`. All dynamic text is escaped against HTML injection, Markdown heading/rule spoofing, and spreadsheet formula prefixes.

#### Error Envelope

Uses the existing project API envelope `{ error: { code, message, ...details } }`:

| Status & Code | Condition |
| --- | --- |
| `400 invalid_request` | Invalid `projectId`, `revisionId`, `jobId`, `captureSetId`, `policyVersion`, or `format` |
| `404 not_found` | Unknown project, job, capture set, or published policy version |
| `409 conflict` | Revision mismatch, job locked to a different revision, or capture set not yet published |
| `422 artifact_integrity_mismatch` / `capture_identity_mismatch` | Corrupt capture receipt, ownership mismatch, or corrupt policy record |
| `500 internal_error` | Unexpected server failure (sanitized message; no local paths) |

Per-slot PNG integrity failures on a published capture set return `200 OK` with the affected slot suppressed (`evaluationStatus: 'not_evaluated'`, `artifact: null`, `color.normalized: null`) and path-free entries in `ctaIntent.integrityFailures`. The immutable receipt is never mutated.

---

## Report Sections

1. **Executive Summary & Coverage** — pinned IDs, invariants, page audit coverage denominators, CTA slot summary, policy status, journey status, recommendation priority counts, integrity failure count.
2. **Project Map Overview** — page inventory, edge summary counts by kind/discovery/verification status, transition edge list, shared component clusters and drift counts.
3. **Page-Level Audit Results (36-Metric Evidence)** — selected audit job metadata and per-page metric results (`not_in_job_scope` pages are kept distinct and never counted as passed).
4. **Cross-Page CTA Intent & Approved Policy** — observed background-color tokens, per-viewport cross-page comparison, inferred advisory summary, explicit-version approved policy evaluation, slot screenshot handles, excluded non-cohort controls, and immutable policy version history.
5. **User Journey Evaluations** — explicit `'not_evaluated'` status when no journey evaluations are recorded on the revision, or projected evaluation entries when present.
6. **Prioritized Recommendations** — deterministic, unconflated findings across `evidence_integrity` (`P0`), `cta_intent_policy` (`P1`), `page_audit_wcag`, `page_audit_advisory`, and `cta_intent_advisory` (`P2`), consolidated across pages by metric ID.
7. **Scope, Disclaimers & Technical Provenance** — SHA-256 digests, contract/producer versions, explicit disclaimers, and known limitations.

---

## Out of Scope / Deferred Backlog

- Server-side PDF rendering (use browser print stylesheet for MVP).
- Stored/persisted report snapshots and cross-revision before/after diffing.
- Pagination of long policy histories.
- Multi-project comparison and multi-tenant / remote auth.
- Scripted interactive user journey execution (Phase 3 P1) and coordinated project optimization (P1).
