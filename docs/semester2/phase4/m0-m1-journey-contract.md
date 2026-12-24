# ProofUI — Phase 4 / M0–M1 Interactive User Journey Contract

**Contract version:** `proofui.user-journey/1.0.0`
**Runner version:** `journey-playwright/1.0.0`
**Accepted baseline:** `semester2/integration @ 5a2e8e1`
**Target branch:** `phase4/m1-journey-runner`
**Scope:** Deterministic scripted Checkout Journey (`jrn_checkout_v1`) for the verified original five-page `ecommerce-bench` v1.0.0 benchmark.

---

## 1. Architecture Audit & Reusable Infrastructure

Rather than introducing a separate audit platform, Phase 4 M0–M1 reuses the existing project schema, storage, revision ownership, frozen fixture gates, and Playwright loopback isolation patterns:

| Existing Module / Artifact | Reuse Role | Changes |
| --- | --- | --- |
| `src/lib/project/ids.ts` | Stable IDs (`ProjectIdSchema`, `RevisionIdSchema`, `PageNodeIdSchema`, `StateNodeIdSchema`, `JourneyIdSchema`, `JourneyEvalIdSchema`, `EvidenceIdSchema`, `Sha256HexSchema`, `createDeterministicId`, `ProvenanceSchema`) | None (read-only import) |
| `src/lib/project/schema.ts` | `ProjectGraph`, `UserJourneyManifestSchema`, `UserJourneyEvaluationSchema`, `EvidenceRecordSchema`, `ProjectJobRecord` (projected via read-only adapters) | None (read-only import) |
| `src/lib/project/backend/store.ts` | `ProjectStore` locked-revision ownership verification and serialized `update()` locking (called with `changed: false` during atomic receipt publish) | None (read-only import) |
| `src/lib/project/backend/http.ts` | `json`, `parse`, `parseBody`, `respond` HTTP helpers | None (read-only import) |
| `src/lib/project/intent/fixtures.ts` | `loadFrozenFixtures`, `verifyFixtureBytes`, `manifest`, `fixtureRoute`, `sha256`, `FrozenFixtureError` | None (read-only import) |
| `src/lib/project/intent/store.ts` | `frozenRevisionSlots`, `FrozenRevisionPageError`, `pngDimensions` | None (read-only import) |
| `src/lib/project/intent/contract.ts` | Prescribed `viewports` (`1280x800@1`, `320x640@1`), `ViewportSchema`, `ScopeSchema`, `defaultScreenshotLimit` | None (read-only import) |
| `src/lib/project/backend/contracts.ts` | HTTP error mapping | **Minimal additive:** `active_journey_conflict: 409`, `journey_identity_mismatch: 422` |
| `src/app/api/projects/[[...parts]]/route.ts` | Node.js project API router | **Minimal additive:** dispatch `resource === 'journeys'` to `handleJourneyGet` / `handleJourneyPost` |
| `src/lib/project/journey/*` | Isolated journey contract, definitions, metrics, runner, immutable artifact store, bounded job manager, and HTTP handlers | **New module** |

### Storage Isolation

Journey runs and step screenshots persist under an isolated root (`PROOFUI_JOURNEY_ARTIFACT_DIR`, defaulting to `<project-data-dir>/../journeys`):

```text
<journey-root>/<projectId>/journey-requests.json
<journey-root>/<projectId>/<revisionId>/<runId>/receipt.json
<journey-root>/<projectId>/<revisionId>/<runId>/<viewportKey>/<artifactId>.png
```

Journey results are strictly separated from:
- Legacy 36-metric page audit coverage (`ProjectStore.results` and `ProjectGraph.pages[*].coverage`).
- Phase 3 intent captures (`<intent-root>/...`).
- Approved design policies (`<intent-root>/.../policy/...`).

Historical runs retain their original `projectId`, `revisionId`, `bundleSha256`, `servedContentSha256`, `viewport`, `stateFingerprint`, `runnerVersion`, and `contractVersion` provenance.

---

## 2. Checkout Journey Definition (`jrn_checkout_v1`)

| Field | Value |
| --- | --- |
| Journey ID | `jrn_checkout_v1` (benchmark ref: `journey-checkout-v1`) |
| Manifest Version | `1.0.0` |
| Name | `Product Detail to Simulated Checkout` |
| Goal | Add Kiln-Glazed Stoneware Mug from Product Detail and reach Simulated Checkout without submitting a reservation or payment. |
| Start Page | `product-detail.html` |
| Start URL | `/fixtures/ecommerce-bench/product-detail.html?sku=lc-mug-01&reset=1&seed=empty` |
| Initial State ID | `state_cart_empty_v1` |
| Initial State Verification | `window.__PROOFUI_BENCH__.getState()` equals `{ version: "1.0.0", items: [], promoCode: "", shippingMethod: "standard", lastOrderId: null }`, `#nav-cart-count` is `"0"`, `#pdp-title` is `"Kiln-Glazed Stoneware Mug"`, `#pdp-cart-feedback` is hidden |
| Viewports | Exact `1280x800@1` and `320x640@1` (verified via `window.innerWidth`, `window.innerHeight`, `window.devicePixelRatio`) |
| Render Mode | `frozen_original_http` (verified static bytes served on ephemeral `127.0.0.1` loopback, `GET` only) |
| Default Click Budget | `maxIntentionalClicks = 3` (configurable study target, not a universal usability requirement) |

### Approved Journey Steps

1. **`step-add-to-cart`** (on `product-detail.html`):
   - Action: `click` `#pdp-add-to-cart`
   - Expected role & accessible name: `button`, `"Add to Cart"`
   - Navigation expected: `false` (remains on `/fixtures/ecommerce-bench/product-detail.html`)
   - Post-action verification: `#nav-cart-count === "1"`, state contains `1 × lc-mug-01` (`glaze: "Ochre Ash"`), `lastOrderId === null`, `#pdp-cart-feedback` visible, `#pdp-proceed-cart` visible.
2. **`step-proceed-to-cart`** (on `product-detail.html`):
   - Action: `click` `#pdp-proceed-cart`
   - Semantic action label: `"Proceed to Cart"`
   - Expected role & accessible name: `link`, `"View Cart"`
   - Navigation expected: `true` → `/fixtures/ecommerce-bench/cart.html`
   - Post-action verification: served HTML SHA-256 matches frozen `cart.html`, state preserved (`1 × lc-mug-01`, `lastOrderId === null`), `#nav-cart-count === "1"`, `#cart-items-container` contains `.lc-cart-row[data-sku="lc-mug-01"]` and `"Kiln-Glazed Stoneware Mug"`, `#cart-proceed-checkout` visible.
3. **`step-proceed-to-checkout`** (on `cart.html`):
   - Action: `click` `#cart-proceed-checkout`
   - Expected role & accessible name: `link`, `"Proceed to Checkout"`
   - Navigation expected: `true` → `/fixtures/ecommerce-bench/checkout.html`
   - Post-action verification: served HTML SHA-256 matches frozen `checkout.html`, state preserved (`1 × lc-mug-01`, `lastOrderId === null`), `#nav-cart-count === "1"`.

> **Note:** The runner never navigates directly via `page.goto()` to bypass a failed interaction. On the first failed step or aborted execution, the run stops immediately and records the actual final state and reason code.

### Goal Condition (Checkout Arrival)

All of the following must hold upon reaching Checkout:
- Final pathname is `/fixtures/ecommerce-bench/checkout.html` (served bytes SHA-256 verified).
- Required visible selectors: `#checkout-test-mode-notice`, `#checkout-form`, `#checkout-summary`, `#checkout-submit-btn`.
- `#checkout-line-items` contains `"Kiln-Glazed Stoneware Mug"`.
- Cart state preserves `1 × lc-mug-01` (`Ochre Ash`).
- **Non-payment guard:** `lastOrderId === null`, `#checkout-confirmation` is NOT visible, `0` non-GET requests (mutations) occurred, and `#checkout-submit-btn` is never clicked.

---

## 3. Intentional Click Counting & Action Accounting

Observed counts are computed dynamically from executed `stepTraces` — never hardcoded:

| Field | Operational Definition |
| --- | --- |
| `actionAttempted` | Runner attempted to inspect/execute the step. |
| `actionDispatched` | Target existed uniquely, was visible, was enabled, matched expected semantic role, and Playwright dispatched the real click. |
| `actionCompleted` | `actionDispatched === true` AND post-action destination, served-bytes, and state-transition checks all passed. |
| `intentionalClickCount` | Count of steps where `actionType === 'click' && actionDispatched === true`. |
| `attemptedActions` | `{ clicks, formEntries, navigations, total }` across steps where `actionAttempted === true`. |
| `completedActions` | `{ clicks, formEntries, navigations, total }` across steps where `actionCompleted === true`. |
| `unsuccessfulAttempts` | Separate array recording every step where `actionAttempted && !actionCompleted`, with `stepNumber`, `stepId`, `selector`, `expectedRole`, reason `code`, `detail`, and `attemptedAt`. |

### Configurable Click Budget

- Default for `jrn_checkout_v1`: `maxIntentionalClicks = 3`.
- Callers may supply any positive integer override per run.
- Explicit metadata flags on every evaluation:
  - `isConfigurableStudyTarget: true`
  - `isUniversalUsabilityRequirement: false`
  - `claimsGlobalOptimalPath: false`
- If `taskCompleted === true` and `intentionalClickCount > maxIntentionalClicks`, `taskCompleted` remains `true`, `configurable-click-budget` fails (`click_budget_exceeded`), and `overallStatus` is `'failed'`.

---

## 4. Failure vs `not_evaluated` Semantics

### Failure Codes (`overallStatus: 'failed'`, `taskCompleted: false` except `click_budget_exceeded` where `taskCompleted: true`)

- `action_missing` — selector absent or matches multiple elements.
- `action_not_visible` — target element is hidden.
- `action_disabled` — element is disabled (`disabled` or `aria-disabled="true"`).
- `action_role_mismatch` — semantic role does not match approved step (`button` vs `link`).
- `action_click_failed` — Playwright click threw after pre-checks passed.
- `state_transition_failed` — post-action DOM/state change did not occur as specified.
- `state_not_preserved` — cart item or quantity was lost or corrupted across navigation.
- `unexpected_destination` — navigation stayed on source page, landed on wrong route, or targeted a blocked external URL.
- `goal_condition_failed` — Checkout arrival criteria (selectors, product summary, state) failed.
- `click_budget_exceeded` — task completed, but measured clicks exceeded configured `maxIntentionalClicks`.
- `non_payment_guard_violated` — reservation submitted, confirmation displayed, or unauthorized mutation request attempted.

### `not_evaluated` Codes (`overallStatus: 'not_evaluated'`, `taskCompleted: null`)

- `frozen_fixture_unavailable` — `PROOFUI_FROZEN_FIXTURE_DIR` missing, relative, or missing page files.
- `frozen_fixture_integrity_mismatch` — page byte length, SHA-256, or bundle SHA-256 mismatch.
- `revision_ownership_mismatch` — project/revision mismatch, unlocked revision, or mismatched content manifest.
- `viewport_mismatch` — requested or rendered viewport does not match exact `1280x800@1` or `320x640@1`.
- `initial_state_unverified` — documented initial empty cart state could not be established or verified.
- `served_bytes_mismatch` — served HTTP response body SHA-256 differs from verified manifest.
- `browser_launch_failed` — Playwright Chromium failed to launch.
- `execution_interrupted` — execution cancelled via `AbortSignal` or process interruption prior to publication.
- `execution_timeout` — bounded viewport or step deadline exceeded.
- `artifact_integrity_mismatch` — PNG screenshot invalid, wrong dimensions, oversize, or digest mismatch.
- `journey_identity_mismatch` — stored receipt ownership or provenance failed validation.

---

## 5. Initial Interaction Metrics (M1)

Computed purely from executed Playwright measurements:

1. `scripted-task-completion` — boolean goal arrival under non-payment guard (or `not_evaluated`).
2. `intentional-click-count` — measured dispatched click count (`attempted`, `dispatched`, `completed`, `unsuccessful` reported separately).
3. `configurable-click-budget` — comparison of measured clicks against configured `maxIntentionalClicks`.
4. `per-step-scripted-duration` — high-resolution milliseconds for each executed step (`isScriptedAutomationTiming: true`).
5. `total-scripted-journey-duration` — total wall milliseconds for the scripted viewport journey (`isScriptedAutomationTiming: true`).
6. `action-and-destination-integrity` — count of unsuccessful attempts, blocked requests/mutations, and unexpected destinations.

**Explicit boundaries:**
- Scripted automation timing MUST NOT be interpreted as real human task completion time.
- Executed path results DO NOT claim global optimality or shortest possible path.
- **Deferred to M2:** Hick's Law decision complexity (`hicks-law-decision-complexity`) is explicitly excluded from M1 and listed in `deferredMetrics`.

---

## 6. Execution Safety Guarantees

- Only verified local benchmark bytes matching `fixture-freeze.json` are served on an ephemeral `127.0.0.1:0` `GET`-only HTTP server (`Cache-Control: no-store`, strict `Host` & pathname allowlist).
- Playwright `context.route('**/*', ...)` aborts all external origins, non-`GET` methods, and unknown paths; `context.routeWebSocket` closes all WebSockets; `serviceWorkers: 'block'`, `acceptDownloads: false`.
- Bounded concurrency: max `1` active journey run process-wide (`globalThis.proofuiJourneyActiveRuns`), serialized admission, bounded per-step and per-viewport deadlines, deterministic cleanup of browser, context, and HTTP server in `finally`.
- Forbidden submit selectors (`#checkout-submit-btn`) are unconditionally blocked from execution.
- No arbitrary user-supplied scripts, no unrestricted browser navigation, no LLM/VLM calls.

---

## 7. Read-Only Frontend Handoff Contract

No frontend UI is implemented in M0–M1. Downstream UI surfaces should consume these read-only endpoints under `/api/projects/{projectId}/journeys`:

| Endpoint | Purpose | Key Consumers |
| --- | --- | --- |
| `GET /api/projects/{projectId}/journeys/manifests?revisionId=...` | Approved journey definitions resolved to revision `pageId`s (start page, steps, click budget, goal criteria). | Project Map overlays, Designer report |
| `GET /api/projects/{projectId}/journeys/runs?revisionId=...` | Lists persisted and active/interrupted journey runs for a revision. | Project Map overlays, Metrics inspector, Designer report |
| `GET /api/projects/{projectId}/journeys/runs/{runId}?revisionId=...` | Full run receipt with per-viewport `overallStatus`, `taskCompleted`, `intentionalClickCount`, `clickBudget`, `attemptedActions`, `completedActions`, `unsuccessfulAttempts`, `stepTraces`, `goalVerification`, `interactionMetrics`, `integrityFailures`, and scoped `artifactUrl` handles. | Project Map overlays, Metrics inspector, Designer report |
| `GET /api/projects/{projectId}/journeys/runs/{runId}/artifacts/{artifactId}?revisionId=...` | Serves integrity-verified PNG step screenshots (`Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `ETag: "<sha256>"`). | Interactive metrics inspector, Designer report |
| `POST /api/projects/{projectId}/journeys/runs` | Enqueues a bounded scripted run (`revisionId`, `journeyId`, `viewports`, `idempotencyKey`, optional `maxIntentionalClicks`, optional `captureScreenshots`). Returns `202` (new) or `200` (idempotent replay), `409` on active/scope conflict, `503` on missing/corrupt frozen fixtures. | Trigger / runner integration |

### Consumer Display Rules

- **Project Map Journey Overlays:** Overlay `stepTraces` in order using `expectedPageId` → `actualAfterPathname`, display actual measured `intentionalClickCount` vs configured `maxIntentionalClicks` per viewport (`1280x800@1`, `320x640@1`), visually distinguish `passed`, `failed`, and `not_evaluated`, and never mix journey edges with statically inferred sitemap depth.
- **Interactive Metrics Inspection:** Present all 6 metrics alongside `isScriptedAutomationTiming: true`, `isConfigurableStudyTarget: true`, `isUniversalUsabilityRequirement: false`, and `claimsGlobalOptimalPath: false`. Show `unsuccessfulAttempts` separately from `completedActions`. Label Hick's Law as deferred (`M2`).
- **Designer Evaluation Report:** Keep journey evaluations strictly separate from legacy 36-metric page audits, Phase 3 CTA intent captures, and approved design policies. Never collapse dimensions into a composite score. Render `integrityFailures` prominently when present and suppress broken screenshot slots without manufacturing replacements.
