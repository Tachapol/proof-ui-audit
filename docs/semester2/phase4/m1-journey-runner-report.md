# ProofUI — Phase 4 / M1 Checkout Journey Runner Report

**Status:** Verified M0–M1 Vertical Slice (Ready for Review — Do Not Merge / Push / Begin M2)
**Accepted Baseline:** `semester2/integration @ 5a2e8e1`
**Branch / Worktree:** `phase4/m1-journey-runner` @ `/private/tmp/proofui-phase4-m1`
**Contract Commit:** `4d4e7f9` (`Define Phase 4 M0-M1 interactive user journey contract`)
**Contract Version:** `proofui.user-journey/1.0.0` · **Runner Version:** `journey-playwright/1.0.0`

---

## 1. Real Checkout Journey Observations (`ecommerce-bench` v1.0.0)

Executed against the verified original five-page frozen benchmark (`bundleSha256: 5308720da5104c3eae2002ab90286e216c851e4e0e86e4c8b7b9ad02695f07de`) served on ephemeral `127.0.0.1` loopback (`GET`-only, zero external requests, zero mutations).

- **Run ID:** `jrun_2293d77d-f6ca-4c6b-99da-f4aac54f7f30`
- **Browser:** Chromium `153.0.8010.12` (1 launch, `chromiumLaunchMs: 1146.87 ms`)
- **Fixture verification:** `0.79 ms`
- **Total session duration:** `2464.05 ms` (scripted automation wall time, **not** real human task time)
- **Blocked requests / mutation attempts:** `0` / `0`
- **Initial empty cart fingerprint (`state_cart_empty_v1`):** `bb6dc660f77a1ee2e3f4e52c53eb5764448ce19270f1552f2c8337b579236c49`
- **Populated cart fingerprint (1× `lc-mug-01`, `Ochre Ash`):** `3d0b463c44c62409c7eaf45bd659ef2807776e7f36121c467f975db398c222aa`

### Per-Viewport Summary

| Viewport | Status | Task Completed | Intentional Clicks | Budget (`max=3`) | Attempted / Completed / Unsuccessful | State Preserved | Non-Payment Guard | Total Scripted Duration |
| --- | --- | --- | ---: | --- | --- | --- | --- | ---: |
| `1280x800@1` | `passed` | `true` | `3` | `withinBudget: true` | `3` / `3` / `0` | `true` | `true` | `806.67 ms` |
| `320x640@1` | `passed` | `true` | `3` | `withinBudget: true` | `3` / `3` / `0` | `true` | `true` | `474.41 ms` |

### Per-Step Measurements & Bound Screenshots

| Viewport | Step | Selector & Role / Name | Destination | State Preserved | Scripted Duration | Artifact PNG (Bytes · SHA-256) |
| --- | --- | --- | --- | --- | ---: | --- |
| `1280x800@1` | `0` (initial) | — | `product-detail.html` | — | — | `88,474 B` · `febaba9290595e78fbe5249bd8b8ae86cc42da86284e8c837d6fa154bee696bb` |
| `1280x800@1` | `1` `step-add-to-cart` | `#pdp-add-to-cart` (`button` / `"Add to Cart"`) | `product-detail.html` | `true` | `195.33 ms` | `88,678 B` · `41ddae6b8a56c49bd0bbb032b2bfbe4dfb8735c68259f821ac599d07f6c1c25e` |
| `1280x800@1` | `2` `step-proceed-to-cart` | `#pdp-proceed-cart` (`link` / `"View Cart"`) | `cart.html` | `true` | `140.51 ms` | `85,550 B` · `c1cf8c75a5432be618aa7d7808fb3d7cae51a4ec1237cd1eb63dd72a11f8ad8f` |
| `1280x800@1` | `3` `step-proceed-to-checkout` | `#cart-proceed-checkout` (`link` / `"Proceed to Checkout"`) | `checkout.html` | `true` | `111.20 ms` | `83,714 B` · `4cd682fe3f0ac006fcf779350ed294eebdefe9d0c1484a0f62ed0366b0a0ffda` |
| `320x640@1` | `0` (initial) | — | `product-detail.html` | — | — | `29,453 B` · `1561b1942fd6f3671f1c272be4c8a82e4e446b74ce5eaf8ede9fdf29759e973e` |
| `320x640@1` | `1` `step-add-to-cart` | `#pdp-add-to-cart` (`button` / `"Add to Cart"`) | `product-detail.html` | `true` | `148.95 ms` | `34,327 B` · `9f953a2977e08cda45dcbc3da551ca3c631c21420b77aeb80749448d722cff46` |
| `320x640@1` | `2` `step-proceed-to-cart` | `#pdp-proceed-cart` (`link` / `"View Cart"`) | `cart.html` | `true` | `110.34 ms` | `40,164 B` · `799fff16afa0addee12c6e5373de21a2a5fc4ed5538f480a1a681127f579a8c5` |
| `320x640@1` | `3` `step-proceed-to-checkout` | `#cart-proceed-checkout` (`link` / `"Proceed to Checkout"`) | `checkout.html` | `true` | `93.17 ms` | `43,354 B` · `586a8b7b95165f543a2cf68fc9cd19f2c21e3529e8daacff86871c6c91bc6d7a` |

> Note: Desktop `cart.html` PNG (`85,550 B`, `c1cf8c75a5432be618aa7d7808fb3d7cae51a4ec1237cd1eb63dd72a11f8ad8f`) matches the accepted Phase 3 capture byte-for-byte.

---

## 2. Focused Verification Results

- **Focused serial Vitest:** `4/4` files, **`22/22` tests passed**, `0` failed, `0` skipped (`7.65 s`):
  - `src/lib/project/journey/__tests__/contract.test.ts` (`5/5`) — 6 initial metrics (no Hick's Law), schema projections, click count consistency, `not_evaluated` vs `passed` invariants, non-payment guard, viewport-artifact dimension checks.
  - `src/lib/project/journey/__tests__/runner.test.ts` (`10/10`) — real 3-click frozen benchmark at `1280x800` and `320x640`, exceeding configured click budget (`maxIntentionalClicks=2`), extra synthetic step failure without bypass, missing action (`#pdp-add-to-cart` and `#pdp-proceed-cart`), disabled action (`0` dispatched clicks), unexpected internal & blocked external destinations, mobile cart state wipe (`state_not_preserved`), Checkout goal condition failure (`missingSelectors`), missing/tampered frozen fixtures, and `AbortSignal` interruption (`not_evaluated`).
  - `src/lib/project/journey/__tests__/store-and-api.test.ts` (`3/3`) — incorrect revision & unsupported viewport rejection, full HTTP lifecycle (`GET /manifests`, `POST /runs`, idempotent replay `200`, scope conflict `409`, active conflict `409 active_journey_conflict`, `GET /runs/{runId}`, verified PNG artifact serving, zero local path leakage, strict isolation from `ProjectStore.results` and `intent/`), PNG tamper detection without mutating `receipt.json`, staging cleanup, historical provenance retention, and orphaned ledger `interrupted` recovery.
  - `src/lib/project/__tests__/project-schema.test.ts` (`4/4`) — full project schema compatibility.
- **Typecheck (`npm run typecheck`):** Exit `0`.
- **Lint (`npm run lint`):** Exit `0` (`0` new warnings; only the 4 pre-existing warnings).
- **Production build (`NEXT_TELEMETRY_DISABLED=1 npm run build`):** Exit `0` (verified in build output).
- **Protected baseline diff check (`git diff 5a2e8e1`):** Empty across `src/lib/project/intent`, `src/lib/project/report`, `src/lib/checklist`, `src/lib/report`, `src/components`, `src/lib/project-map`, `src/lib/intent-dashboard`, and `package.json`.
- **Frozen fixture integrity (before & after):** Byte-identical (`bundleSha256: 5308720da5104c3eae2002ab90286e216c851e4e0e86e4c8b7b9ad02695f07de`, `fixture-freeze.json: 7c62242d320a06f9c8af1ec35a1a26012620e73a4739ecf38aeb9e9e6f7e8121`).

---

## 3. Minimal Additive Changes & Read-Only Frontend Handoff

### Changed Existing Files (2 total)
- `src/lib/project/backend/contracts.ts`: added `active_journey_conflict: 409` and `journey_identity_mismatch: 422`.
- `src/app/api/projects/[[...parts]]/route.ts`: dispatched `resource === 'journeys'` to `handleJourneyGet` / `handleJourneyPost`.

### New Module (`src/lib/project/journey/`)
- `contract.ts` — Zod contract `proofui.user-journey/1.0.0` and API response schemas.
- `definitions.ts` — Approved Checkout Journey definition (`jrn_checkout_v1`).
- `metrics.ts` — 6 initial interaction metrics evaluator and read-only `UserJourneyManifest` / `UserJourneyEvaluation` / `EvidenceRecord` adapters.
- `runner.ts` — Loopback-isolated Playwright runner with SHA-256 verification, role/visibility/disabled guards, non-payment guard, and step-bound PNG capture.
- `store.ts` — Immutable atomic artifact store under `PROOFUI_JOURNEY_ARTIFACT_DIR` (`<root>/<projectId>/<revisionId>/<runId>/`).
- `jobs.ts` — Bounded concurrency (`max 1` active run process-wide), atomic request ledger, idempotency, interruption recovery, and `AbortController` cancellation.
- `api.ts` — Read-only manifests/runs/artifacts GET endpoints and POST run enqueue handler.

See [`m0-m1-journey-contract.md`](m0-m1-journey-contract.md#7-read-only-frontend-handoff-contract) for the full read-only handoff contract covering:
- Project Map journey overlays
- Interactive metrics inspection
- Designer evaluation report

---

## 4. Non-Blocking Limitations & Deferred Backlog (M2+)

1. **Hick's Law decision complexity (`hicks-law-decision-complexity`):** Explicitly deferred to M2 with its own metric definition; listed in `deferredMetrics`.
2. **Scripted timing vs human usability:** Recorded durations reflect headless Playwright automation (`isScriptedAutomationTiming: true`) and must not be reported as human task completion time.
3. **No global optimality claim:** Measured click counts reflect the executed approved path only (`claimsGlobalOptimalPath: false`).
4. **Checkout Journey scope only:** Additional journeys (e.g., Home → Catalog → PDP → Cart → Checkout, invalid form recovery, keyboard-only journeys, wishlist feedback checks) are deferred past M1.
5. **No frontend UI or report-route integration yet:** Read-only API endpoints are ready; Project Map overlays, interactive metrics UI, and Designer Report rendering are deferred.
6. **External frozen fixture provisioning:** Requires `PROOFUI_FROZEN_FIXTURE_DIR` pointing to the verified `ecommerce-bench-v1` directory, consistent with Phase 3.
7. **Full repository regression suite:** Not run per M0–M1 task instructions; only focused tests, typecheck, lint, and production build were executed.
8. **Synthetic 4-step end-to-end completion:** The runner enforces Checkout Journey `postCheck` enums; exceeding click budgets was verified end-to-end using `maxIntentionalClicks: 2` on the real 3-click journey, while a synthetic extra step was verified to stop and report `unsuccessfulAttempts` cleanly without bypassing. Generalizing step assertions for arbitrary multi-step journeys belongs in M2+.
