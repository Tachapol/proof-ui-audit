# Phase 3 M2 CTA Intent API Contract

**Contract version:** `proofui.cta-intent/1.0.0`
**Workflow action mapping version:** `workflow-map/1.0.0`
**Baseline:** M1 accepted commit `70407fd756f67c43a1547f3b9dc4f8f223e60608` (`cta-dom/1.0.2`)

This document finalizes the HTTP API and data contracts for M2 backend implementation and M3 frontend integration. Existing project audit routes, 36-metric evaluation, `ProjectSchema` (`2.0.0`), and the M1 capture engine remain unchanged.

- All responses carry `Cache-Control: no-store`.
- Raw local filesystem paths and base64-encoded PNGs never appear in JSON responses.
- Every evaluation output explicitly sets `isWcagResult: false` and `constraintsOptimization: false`.
- Designer decisions write immutable policy history only; they never edit HTML/CSS, fixture hashes, capture receipts, or project revisions.

---

## 1. Workflow Action Mapping (`workflow-map/1.0.0`)

Resolves M1 review item **Medium M1** without mutating or relabeling historical M1 receipts (`cta-dom/1.0.0`, `cta-dom/1.0.1`, `cta-dom/1.0.2`).

M1 stores generic native actions (`navigate`, `submit`, `button_action`). M2 enriches read responses with canonical workflow actions via a versioned, deterministic table keyed by `(cohort, route, browserRole, nativeAction)`:

| Cohort | Route | Browser role | M1 `nativeAction` | Canonical `workflowAction` |
| --- | --- | --- | --- | --- |
| `checkout_progression` | `/cart.html` | `link` | `navigate` | `navigate_to_checkout` |
| `checkout_progression` | `/checkout.html` | `button` | `submit` | `submit_test_reservation` |
| `catalog_entry` | `/index.html` | `link` | `navigate` | `browse_collection` |
| `product_selection` | `/products.html` | `link` | `navigate` | `view_product_detail` |
| `product_actions` | `/product-detail.html` | `button` | `button_action` | `product_page_action` |

Any combination outside this table returns `workflowAction: null`. Action meaning is never inferred from color, label, or CSS class. `checkout_progression` comparison strictly enforces that `/cart.html` is `link` + `navigate` + `navigate_to_checkout` and `/checkout.html` is `button` + `submit` + `submit_test_reservation`.

---

## 2. Endpoints

All routes live under `/api/projects/{projectId}/intent/...` and validate ownership against the specified `projectId` and explicit `revisionId`.

### 2.1 `POST /api/projects/{projectId}/intent/capture-sets`
Schedules a bounded frozen-fixture capture set for the locked revision.

Request body (strict JSON):
```json
{
  "revisionId": "rev_...",
  "idempotencyKey": "unique-key-8-to-128-chars",
  "pageIds": ["page_cart", "page_checkout"],
  "stateId": "state_cart_default_v1",
  "viewports": [
    { "width": 1280, "height": 800, "deviceScaleFactor": 1 },
    { "width": 320, "height": 640, "deviceScaleFactor": 1 }
  ],
  "renderMode": "frozen_original_http"
}
```
Optional `verifiedPairCaptureSetId` is required when requesting all 5 frozen pages (`mode: 'all'`).

Both capture modes require the locked revision to contain the original five benchmark pages. Pair mode still captures only Cart and Checkout. Import the full original bundle and use the page IDs from that locked revision. Ordinary project imports support smaller page sets. A rejected prerequisite creates no capture record and starts no browser. Existing idempotent replays and historical reads retain their original scope.

Behavior and status codes:
- `202 Accepted` (+ `Location` header): new capture set queued and started asynchronously.
- `200 OK` (+ `Location` header): idempotent replay with matching `idempotencyKey` and identical canonical scope hash (preserves `captureSetId` across completed, running, partial, failed, or interrupted runs).
- `400 invalid_request`: malformed body, unsupported `renderMode` (e.g. `sandbox_snippet`), duplicate `pageIds`/`viewports`, unknown page IDs, or unsupported page subset.
- `404 not_found`: unknown project or missing `verifiedPairCaptureSetId`.
- `409 conflict`: `revisionId` does not match the locked project revision, `idempotencyKey` reused with a different scope, or `verifiedPairCaptureSetId` is not a verified four-slot Cart+Checkout pair.
- `409 active_capture_conflict`: another intent capture session is already active (details include `activeCaptureSetId` and `Location`).
- `413 payload_too_large`: request exceeds body limit (16 KiB).
- `422 frozen_revision_prerequisite`: the locked revision is missing a required page, its bytes or ownership fail validation, or a requested ID does not identify the validated benchmark page. The error includes the canonical `filename` and `reason` (`missing_page` or `invalid_page`).
- `503 frozen_fixture_unavailable` / `503 frozen_fixture_integrity_mismatch`: frozen fixture gate failed before launch (no local paths exposed).
- `500 internal_error`: capture admission could not be persisted. The server releases the reservation without starting a capture. After storage recovers, retry the same request with the same idempotency key. If the ledger rename already published the request, the replay returns `200` with its original set ID and `interrupted` status. Use a new key to explicitly request a fresh capture in that case.

Within the single-server deployment, capture admission checks the idempotency key and active capture after any preceding admission has finished publishing or released its reservation.

### 2.2 `GET /api/projects/{projectId}/intent/capture-sets?revisionId={revisionId}`
Lists capture sets pinned to the exact `revisionId`.
- Returns `200 OK` with `{ contractVersion, projectId, revisionId, state: 'empty' | 'available', captureSets: [...] }`.
- Empty list means no capture set exists for that exact `(projectId, revisionId)` pair; never resolves to another revision.

### 2.3 `GET /api/projects/{projectId}/intent/capture-sets/{captureSetId}?revisionId={revisionId}`
Returns capture-set lifecycle status, summary counts, slot observations (enriched with `workflowAction`, `nativeAction`, `workflowMappingVersion`), scoped artifact URLs, and per-slot integrity failures. Resolves M1 review item **Low L1**.

Lifecycle states: `queued`, `running`, `completed`, `partial`, `failed`, `interrupted`.
- If a capture was interrupted before atomic receipt publication, status is `interrupted` and zero half-pair observations are published.
- If a published receipt exists but an individual PNG is missing, corrupt, wrong length, or dimension-mismatched:
  - `receipt.json` is never mutated.
  - The affected observation is returned with `evaluationStatus: 'not_evaluated'`, `artifact: null`, and `color.normalized: null`, with raw diagnostic `color.computed` retained when present. Its `reason.code` is `screenshot_missing` for absent storage and `artifact_integrity_mismatch` for an unreadable or invalid artifact.
  - The entry in `integrityFailures` carries `code: 'artifact_integrity_mismatch'` and the specific `reasonCode`. Detail, list and evaluation responses use the same path-free diagnostic text. Raw filesystem exceptions go to server logs.
- Status codes: `200 OK`, `400 invalid_request`, `404 not_found`, `422 artifact_integrity_mismatch` / `422 capture_identity_mismatch` (for corrupt receipt or ownership mismatch).

### 2.4 `GET /api/projects/{projectId}/intent/artifacts/{artifactId}?revisionId={revisionId}&captureSetId={captureSetId}&captureId={captureId}`
Serves raw verified PNG bytes strictly scoped to `(projectId, revisionId, captureSetId, captureId, artifactId)`.
- `200 OK`: `Content-Type: image/png`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `ETag: "<sha256>"`.
- `404 not_found`: any ownership/scope mismatch (prevents cross-project, cross-revision, cross-set, or cross-capture substitution).
- `422 artifact_integrity_mismatch`: the receipt identifies a PNG that is missing or fails the read or integrity checks. The error includes path-free `message` and `reasonCode` (`screenshot_missing` or `artifact_integrity_mismatch`). Receipt-level errors retain their existing codes.

### 2.5 `GET /api/projects/{projectId}/intent/evaluations?revisionId={revisionId}&captureSetId={captureSetId}[&policyVersion={n}]`
Evaluates an explicit capture set with strict separation of **observed**, **inferred**, and **approved** layers.
- Omitted `policyVersion`: observed/advisory evaluation only (`approved: null`).
- Explicit `policyVersion`: loads that exact immutable policy version (`404` if unknown). Never resolves historical requests through a mutable latest pointer.
- Always compares separately per exact viewport (`1280x800@1` and `320x640@1`). A desktop capture never completes a missing mobile slot.
- Unrelated cohorts/roles (e.g. `index.html`, `products.html`, `product-detail.html`) are returned under `excludedSlots` with `exclusionReason: 'outside_approved_cohort'` and `excludedCount`.

Outcomes:
- `observed.outcome`: `not_evaluated` | `equal` | `difference_needs_review`
- `approved.outcome` (only when applicable approved policy exists): `not_evaluated` | `conforms` | `approved_exception` | `policy_violation`
- `effectiveOutcome`: `approved.outcome` when an applicable approved policy was evaluated; otherwise `observed.outcome`.
- Note: Two equal observed CTA fills that both differ from an applicable approved `targetColor` yield `observed.outcome: 'equal'` AND `approved.outcome: 'policy_violation'`.

Status codes: `200 OK`, `400 invalid_request`, `404 not_found`, `409 conflict` (capture set not yet published), `422 artifact_integrity_mismatch` / `422 capture_identity_mismatch`.

### 2.6 `GET /api/projects/{projectId}/intent/policy-decisions`
Returns immutable policy version history `{ contractVersion, projectId, latestVersion, versions: [...] }` (`200 OK`, `404` if project unknown).

### 2.7 `GET /api/projects/{projectId}/intent/policy-decisions/{policyVersion}`
Returns one exact immutable policy version (`200 OK`, `400` if invalid version integer, `404` if absent).

### 2.8 `POST /api/projects/{projectId}/intent/policy-decisions`

For the current owner session, required evidence and policy write behavior, see the [M4 policy API contract](m4-policy-api-contract.md). The M2 behavior below is historical.

Policy writes are disabled by default. Every action returns `403 policy_writes_disabled` unless the operator sets the server-only `PROOFUI_INTENT_POLICY_WRITES_ENABLED=1` after M4 authorization. The server checks this gate before authentication, request body validation, and storage access. A valid bearer token alone cannot enable the endpoint. While disabled, use the existing read endpoints for observed and advisory results and for explicit policy history and versions.

When enabled, the endpoint records a new immutable policy version. The server assigns the actor:
- When `PROOFUI_INTENT_AUTH_TOKEN` is configured, requests must send `Authorization: Bearer <token>` or receive `401 unauthorized`.
- `decidedBy`/`approvedBy` comes from `PROOFUI_INTENT_REVIEWER_ID` (default `'local-designer'`); client-supplied `approvedBy`, `decidedBy`, `policyVersion`, or `approvedAt` are rejected with `400 invalid_request`.

Supported `action` values:
1. `standardize`: creates an `approved` rule with explicit `targetColor` (`#RRGGBB`), `applicableRevisionIds`, and required non-optional `scope` (`pageIds`, `elementKeys`, `browserRoles`, `stateIds`, `viewports` — each either explicit non-empty list or literal `'all'`). Resets `exceptions: []`.
2. `approve_scoped_exception`: requires an approved prior rule matching `ruleId`; `allowedColor` must differ from `targetColor`; `applicableRevisionIds` and `scope` must be subsets of the rule; rejects any overlapping exception across all 6 dimensions with `409 conflict`. Appends immutable exception carrying the new `policyVersion`.
3. `keep_pending_review`: records `status: 'pending_review'` with `rule: null` and `exceptions: []`.

Every referenced `evidenceRefs` entry is validated against `IntentCaptureStore.inspect`: missing set/observation returns `404`, corrupt referenced artifact returns `422 artifact_integrity_mismatch`.

Status codes: `201 Created` (+ `Location`), `400 invalid_request`, `401 unauthorized`, `403 policy_writes_disabled`, `404 not_found`, `409 conflict`, `413 payload_too_large`, `422 artifact_integrity_mismatch`.

---

## 3. Error Envelope

```json
{
  "error": {
    "code": "artifact_integrity_mismatch",
    "message": "Human-readable description without local paths."
  }
}
```

Error codes and HTTP statuses:
- `invalid_request` -> `400`
- `unauthorized` -> `401`
- `policy_writes_disabled` -> `403`
- `not_found` -> `404`
- `conflict` -> `409`
- `active_capture_conflict` -> `409`
- `payload_too_large` -> `413`
- `artifact_integrity_mismatch` -> `422`
- `capture_identity_mismatch` -> `422`
- `frozen_revision_prerequisite` -> `422`
- `internal_error` -> `500`
- `frozen_fixture_unavailable` -> `503`
- `frozen_fixture_integrity_mismatch` -> `503`

---

## 4. M3 Frontend Integration Guidelines

- Pin every read and displayed view to explicit `(projectId, revisionId, captureSetId, policyVersion)` identifiers.
- Ignore delayed responses whose identifiers do not match the currently selected view.
- Render **observed**, **inferred**, and **approved** sections separately; never display an observed difference or inferred suggestion as a policy violation or WCAG failure.
- Distinguish empty (`state: 'empty'`), partial (`status: 'partial'` or slot `needs_review` / `not_evaluated`), integrity error (`integrityFailures` / `422`), and request failure states cleanly.
- Render screenshots solely from the server-provided scoped `artifact.href`. Never construct filesystem paths or inline base64 strings.
- Keep ordinary 36-metric project audit UI, counts, and job selection separate from intent capture sets.
