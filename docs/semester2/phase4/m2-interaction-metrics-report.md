# ProofUI — Phase 4 / M2 Interaction Metrics & Decision Complexity Report

**Status:** Verified M2 Backend & Evidence Implementation (Do Not Merge / Push / Start M4)
**Base Commit:** `e4ae530` (`phase4/m1-journey-runner`)
**Contract Commit (for M3 frontend):** `400282d` (`Define Phase 4 M2 decision-complexity metric and API contract`)
**Branch / Worktree:** `phase4/m2-interaction-metrics` @ `/private/tmp/proofui-phase4-m2`
**Contract Version:** `proofui.user-journey/1.1.0` · **Runner Version:** `journey-playwright/1.1.0`
**Metric:** `hick-inspired-decision-complexity` (`hick-proxy/1.0.0`), $D = \log_2(n + 1)$, Hick (1952) DOI `10.1080/17470215208416600`

---

## 1. Real Checkout Journey Decision-Point Measurements (`ecommerce-bench` v1.0.0)

Executed against the verified original five-page frozen benchmark (`bundleSha256: 5308720da5104c3eae2002ab90286e216c851e4e0e86e4c8b7b9ad02695f07de`) on ephemeral `127.0.0.1` loopback (`GET`-only, `0` blocked requests, `0` mutation attempts, `1` Chromium launch, `fixtureVerificationMs: 0.92 ms`, `chromiumLaunchMs: 637.68 ms`, `sessionMs: 2504.44 ms`).

- **Run ID:** `jrun_fb1d4db0-baf6-494b-94a8-e764d4c6b5c8`

### Per-Viewport Summary

| Viewport | Journey Status | Task Completed | Intentional Clicks | Total Scripted Duration | Decision-Point Coverage | Peak Step | Peak $n$ | Peak $D = \log_2(n+1)$ |
| --- | --- | --- | ---: | ---: | --- | --- | ---: | ---: |
| `1280x800@1` | `passed` | `true` | `3` | `1016.15 ms` | `3 / 3` (`1.00`) | Step 1 (`step-add-to-cart`) | `6` | `2.8074` |
| `320x640@1` | `passed` | `true` | `3` | `782.64 ms` | `3 / 3` (`1.00`) | Step 1 (`step-add-to-cart`) | `6` | `2.8074` |

### Per-Step Eligible Candidates, Exclusions & Complexity Indices

| Step | Decision Scope | Eligible $n$ | $D = \log_2(n+1)$ | Included Candidates (`selector` · `role` · `name`) | In-Scope Excluded | Out-of-Scope Recorded | Scripted Step Time (`1280` / `320`) |
| ---: | --- | ---: | ---: | --- | --- | ---: | --- |
| 1 `step-add-to-cart` | `scope_pdp_action_cluster_v1` (`#pdp-action-cluster`) | `6` | `2.8074` | `#pdp-add-to-cart` (`button` `"Add to Cart"`), `#pdp-buy-sample-btn` (`button` `"Reserve Studio Box"`), `#pdp-gift-order-btn` (`button` `"Express Gift Wrap"`), `#pdp-save-wishlist` (`button` `"Save to Wishlist"`), `#pdp-compare-btn` (`button` `"Compare Glazes"`), `#pdp-ask-potter-btn` (`button` `"Ask the Potter"`) | `0` | `8` | `144.32 ms` / `110.36 ms` |
| 2 `step-proceed-to-cart` | `scope_pdp_cart_feedback_v1` (`#pdp-cart-feedback`) | `1` | `1.0000` | `#pdp-proceed-cart` (`link` `"View Cart"`) | `0` | `13` | `131.64 ms` / `85.45 ms` |
| 3 `step-proceed-to-checkout` | `scope_cart_order_summary_v1` (`aside[aria-labelledby="cart-summary-heading"]`) | `2` | `1.5850` | `#cart-apply-promo-btn` (`button` `"Apply"`), `#cart-proceed-checkout` (`link` `"Proceed to Checkout"`) | `1`: `#cart-promo-input` (`textbox`, `non_choice_control`) | `10` | `130.34 ms` / `99.15 ms` |

### Desktop vs Mobile Bounding Box Spot-Check (Live Run)

- Step 1 `#pdp-add-to-cart`: `1280x800` at `(667, 593, 119.86×44)` vs `320x640` at `(33, 1001.8, 119.86×44)` (stacked vertical layout; identical 6 eligible choices).
- Step 2 `#pdp-proceed-cart`: `1280x800` at `(684, 751, 107.7×44)` vs `320x640` at `(50, 713.8, 107.7×44)`.
- Step 3 `#cart-proceed-checkout`: `1280x800` at `(667, 446, 500×44)` vs `320x640` at `(33, 978.5, 254×44)`.

> **Interpretation separation:** All `D` indices are descriptive `status: 'observed'` operational proxies only (`hasPassFailThreshold: false`, `isMeasuredHumanReactionTime: false`, `isMeasuredCognitiveLoad: false`, `includedInLegacy36MetricPassRate: false`).

---

## 2. Verification Summary

- **Focused serial Vitest:** `5/5` files, **`29/29` tests passed**, `0` failed, `0` skipped (`12.08 s`):
  - `src/lib/project/journey/__tests__/decision-complexity.test.ts` (`7/7`) — pure $D=\log_2(n+1)$ math & zero-choice rejection, real frozen benchmark `n=6, 1, 2`, hidden/disabled exclusion & `n=0 → not_evaluated` (`zero_eligible_choices`), duplicate choice deduplication (`duplicate_choice` + `duplicateOfCandidateId`), out-of-scope header nav exclusion, ambiguous/missing decision scope (`decision_scope_ambiguous`, `decision_scope_missing`), responsive desktop `n=6` vs mobile `n=4`, historical M1 (`1.0.0`) receipt preservation (`historical_m1_not_collected`, byte-identical on disk, zero screenshot reconstruction), and wrong-revision `404` ownership check.
  - `src/lib/project/journey/__tests__/runner.test.ts` (`10/10`)
  - `src/lib/project/journey/__tests__/store-and-api.test.ts` (`3/3`)
  - `src/lib/project/journey/__tests__/contract.test.ts` (`5/5`)
  - `src/lib/project/__tests__/project-schema.test.ts` (`4/4`)
- **Typecheck (`npm run typecheck`):** Exit `0`.
- **Lint (`npm run lint`):** Exit `0` (`0` new warnings; 4 pre-existing warnings).
- **Frozen fixture integrity (before & after):** Byte-identical (`bundleSha256: 5308720da5104c3eae2002ab90286e216c851e4e0e86e4c8b7b9ad02695f07de`, `fixture-freeze.json: 7c62242d320a06f9c8af1ec35a1a26012620e73a4739ecf38aeb9e9e6f7e8121`).
- **Scope check (`git diff e4ae530 --stat`):** Strictly confined to `docs/semester2/phase4/` and `src/lib/project/journey/`. Zero edits to `src/lib/project/schema.ts`, Phase 3 modules, legacy 36-metric pipeline, or frontend components.

---

## 3. Known Limitations

1. **Operational proxy only:** $D = \log_2(n + 1)$ does not account for visual salience, grouping/chunking, label clarity, reading order, or user familiarity, and is not calibrated against human reaction times or cognitive load.
2. **Declared static scopes:** Task-relevant decision scopes are manually defined per Checkout Journey step; visual salience competing from outside the container (e.g., sticky banners) is recorded under `out_of_scope` rather than weighted into $D$.
3. **Deduplication heuristic:** Buttons without distinct `data-action`/`formaction`/`name`/`type` attributes sharing the same accessible name are treated as duplicates; genuinely distinct same-label buttons require disambiguating attributes or accessible names.
4. **Historical M1 receipts:** Receipts collected under `proofui.user-journey/1.0.0` intentionally return `availability: 'historical_m1_not_collected'` without reconstructing evidence from screenshots.
5. **No M3 UI or M4 report integration:** Read-only endpoints (`GET .../runs/{runId}` and `GET .../runs/{runId}/evaluation`) are ready for M3 frontend consumption; no UI was built and M4 was not started.
