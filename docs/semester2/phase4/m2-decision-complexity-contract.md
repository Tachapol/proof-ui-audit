# ProofUI — Phase 4 / M2 Decision Complexity Metric & API Contract

**Contract version:** `proofui.user-journey/1.1.0` (backward-compatible with M1 `proofui.user-journey/1.0.0`)
**Runner version:** `journey-playwright/1.1.0` (historical M1 receipts retain `journey-playwright/1.0.0`)
**Metric ID:** `hick-inspired-decision-complexity`
**Metric version:** `hick-proxy/1.0.0`
**Base commit:** `e4ae530` (`phase4/m1-journey-runner`)
**Branch:** `phase4/m2-interaction-metrics`
**Scope:** Deterministic, pre-action decision-point evidence and Hick-inspired decision complexity proxy for the existing Checkout Journey (`jrn_checkout_v1`).

---

## 1. Metric Definition & Formula

For each declared task-relevant decision point executed immediately **before** a journey action:

$$D = \log_2(n + 1)$$

Where:
- $n$ (`eligibleChoiceCount`) is the number of **distinct, eligible, visible, enabled, actionable** choices within an unambiguously resolved task-relevant decision scope (`n >= 1`).
- $D$ (`decisionComplexityIndex`) is rounded deterministically to 4 decimal places (`Number(Math.log2(n + 1).toFixed(4))`).

### Literature Reference

- Hick, W. E. (1952). *On the rate of gain of information.* Quarterly Journal of Experimental Psychology, 4(1), 11–26. DOI: `10.1080/17470215208416600`.

### Strict Methodological Boundaries

- $D$ is an **operational structural proxy** derived solely from DOM/accessibility candidate counts in a declared task-relevant region.
- It is **NOT** measured human reaction time, **NOT** measured cognitive load, and **NOT** a validated universal usability score.
- **No invented parameters:** Zero human response probabilities, zero reaction-time coefficients ($a + b \log_2(n + 1)$ slopes/intercepts), and zero pass/fail thresholds are defined.
- **No pass/fail status:** Metric status is strictly `'observed'` (descriptive) or `'not_evaluated'` — never `'passed'` or `'failed'`.
- **No legacy contamination:** Excluded from the legacy 36-metric audit pass rate and from Phase 3 CTA intent / design policies.
- **Zero-choice guardrail:** If $n = 0$, the decision point MUST return `status: 'not_evaluated'`, `eligibleChoiceCount: 0`, `decisionComplexityIndex: null`, and `notEvaluatedReason.code: 'zero_eligible_choices'`. Zero choices must never be reported as a low-complexity success.
- **No hardcoded counts:** Expected benchmark choice counts are never hardcoded into production logic; every count is measured dynamically from the rendered Playwright DOM.

---

## 2. Task-Relevant Decision Scopes (`jrn_checkout_v1`)

Each Checkout Journey step declares an explicit, reviewable task-relevant decision region. Out-of-scope controls (header navigation, breadcrumbs, footer links, specification prose links, and controls belonging to unrelated panels) are recorded as `excluded` (`out_of_scope`) rather than counted blindly or ignored silently.

| Step | Page | Scope ID | Container Selector | Inclusion Rationale | Excluded Regions / Examples |
| ---: | --- | --- | --- | --- | --- |
| 1 | `product-detail.html` | `scope_pdp_action_cluster_v1` | `#pdp-action-cluster` | Product-level purchase and secondary action choices presented together when deciding whether to add the item to cart. | Header `<nav>`, breadcrumb link, `#pdp-glaze-select` / `#pdp-quantity-input` form inputs, hidden `#pdp-cart-feedback`, footer, `#pdp-care-link`. |
| 2 | `product-detail.html` | `scope_pdp_cart_feedback_v1` | `#pdp-cart-feedback` | Post-add confirmation region presenting follow-up navigation choices immediately after adding to cart. | Header `<nav>`, prior `#pdp-action-cluster`, breadcrumb link, footer, `#pdp-care-link`. |
| 3 | `cart.html` | `scope_cart_order_summary_v1` | `aside[aria-labelledby="cart-summary-heading"]` | Order summary action region where the shopper applies a promo action or proceeds to checkout. | Header `<nav>`, line-item quantity/remove buttons in `Selected Pieces`, non-choice text input `#cart-promo-input`, footer. |

### Scope Resolution Rules

Before collecting candidate choices:
1. Query `document.querySelectorAll(containerSelector)`.
   - `0` matches → `not_evaluated` (`decision_scope_missing`).
   - `> 1` matches → `not_evaluated` (`decision_scope_ambiguous`).
2. Verify the single resolved container is visible (`display !== 'none'`, `visibility !== 'hidden'`, `opacity !== '0'`, no `hidden` / `aria-hidden="true"` ancestor, non-zero bounding box).
   - Otherwise → `not_evaluated` (`decision_scope_hidden`).
3. If the step's target selector resolves uniquely in the DOM, verify `container.contains(targetElement)`.
   - Otherwise → `not_evaluated` (`decision_scope_ambiguous`).

---

## 3. Candidate Evidence & Inclusion / Exclusion Rules

Collected fresh from the live Playwright DOM immediately **before** executing each step action. For every candidate control (all interactive elements inside the decision scope, plus up to 50 out-of-scope `a, button, [role="button"], [role="link"]` controls for auditability), record:

- `candidateId` (deterministic per decision point + index)
- `stableElementId` (e.g., `pageId:#element-id` or canonical structural fallback)
- `selector`, `tagName`
- `accessibleName` (`aria-label` → `aria-labelledby` → normalized `textContent` → `title` → button `value`)
- `semanticRole`
- `href` (when applicable)
- `boundingBox` (`{ x, y, width, height }` in viewport-relative CSS pixels) & `inViewport`
- `visible`, `enabled`, `actionable`
- `decisionScopeId`, `inDecisionScope`
- `inclusionStatus` (`'included'` | `'excluded'`)
- `inclusionOrExclusionReason`
- `reasonDetail`
- `duplicateOfCandidateId` (when excluded as `duplicate_choice`)

### Deterministic Classification Precedence

1. **Out of scope** (`!inDecisionScope`) → `excluded` / `out_of_scope`
2. **Hidden** (`!visible`) → `excluded` / `hidden`
3. **Disabled** (`disabled` or `aria-disabled="true"` / `!enabled`) → `excluded` / `disabled`
4. **Non-choice form control** (`textbox`, `combobox`, `spinbutton`, `searchbox`, `textarea`, `checkbox`, `radio`) → `excluded` / `non_choice_control`
5. **Non-actionable** (`pointer-events: none`, `<a href="#">`, `<a>` without `href` and without `role="button"`) → `excluded` / `non_actionable`
6. **Duplicate choice** — canonical key within scope:
   - `link`: `link|${normalizedName}|${normalizedHref}`
   - `button`: `button|${normalizedName}|${normalizedActionKey}`
   - First occurrence → `included` / `eligible_choice`
   - Subsequent matching occurrences → `excluded` / `duplicate_choice` (with `duplicateOfCandidateId`)

### `not_evaluated` Reason Codes

- `decision_scope_missing` — declared decision container selector matched 0 elements.
- `decision_scope_ambiguous` — declared container matched >1 elements, or target element fell outside the container.
- `decision_scope_hidden` — declared container was not visible.
- `zero_eligible_choices` — scope resolved cleanly, but `0` distinct eligible choices remained after exclusions.
- `decision_evidence_missing` — step was not reached or live DOM collection failed.
- `historical_m1_receipt` — historical `proofui.user-journey/1.0.0` receipt collected prior to M2 (never reconstructed from screenshots).

---

## 4. Historical M1 Receipt Compatibility

- Persisted `proofui.user-journey/1.0.0` (`journey-playwright/1.0.0`) receipts remain **byte-identical** on disk.
- Decision-point evidence is **never** reconstructed from M1 screenshots or DOM assumptions.
- When M2 read endpoints inspect an M1 receipt, they materialize:
  - `decisionComplexity.availability = 'historical_m1_not_collected'`
  - `observed.coverage.evaluatedDecisionPoints = 0`
  - `observed.peakDecisionComplexity = null`
  - Per-step entries marked `status: 'not_evaluated'`, `notEvaluatedReason.code: 'historical_m1_receipt'`
- Newly executed M2 runs emit `contractVersion: 'proofui.user-journey/1.1.0'` and `runnerVersion: 'journey-playwright/1.1.0'`.

---

## 5. Read-Only M3 Frontend API Contract

All M1 endpoints remain unchanged and backward-compatible. M2 extends run reads additively and adds one dedicated evaluation endpoint:

| Endpoint | Response Summary |
| --- | --- |
| `GET /api/projects/{projectId}/journeys/manifests?revisionId=...` | Includes per-step `decisionScope` (`scopeId`, `label`, `containerSelector`, `rationale`) on each approved journey step. |
| `GET /api/projects/{projectId}/journeys/runs/{runId}?revisionId=...` | Includes `contractVersion`, `runnerVersion`, per-viewport `decisionComplexity` summary, and per-step `decisionPoint` candidate evidence. Historical M1 runs include `availability: 'historical_m1_not_collected'`. |
| `GET /api/projects/{projectId}/journeys/runs/{runId}/evaluation?revisionId=...` | **New dedicated M3 read-only view** separating: `provenance` (`projectId`, `revisionId`, `runId`, `contractVersion`, `runnerVersion`, `bundleSha256`, `historicalM1Receipt`), `observed` (per-viewport click counts, task completion, scripted timings, click budget, decision-point coverage, peak complexity, per-step indices, supporting candidate lists), `interpretation` (`isMeasuredFact: false`, `hasPolicyOrPassFailForce: false`, advisory notes), and `integrityFailures`. |

### Separation Guarantees

- Observed facts (`observed`) and qualitative notes (`interpretation`) live in strictly separate JSON objects.
- `isWcagResult: false`, `constraintsOptimization: false`, `isScriptedAutomationTiming: true`, `claimsGlobalOptimalPath: false`, `hasPassFailThreshold: false`, `includedInLegacy36MetricPassRate: false`.
