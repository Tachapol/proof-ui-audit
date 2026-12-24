# ProofUI Phase 4 / M5 Independent Acceptance

**GO for Phase 4.** Reviewed on 2026-12-25 (Asia/Bangkok).

The focused gates and controlled full regression passed. The candidate is accepted for owner review. Integration requires explicit owner approval.

## Candidate and ancestry

| Verification target | Value |
| --- | --- |
| Application commit | `e3dc6e28e79105ae3f154d919cae71f728c000bb` |
| M4 verified implementation | `1e1d938d84304e3e9ef2d9c8ac576824e0d7ca84` |
| Focused production build ID | `P8vNsyHEGjSYFS3XAUuM_` |
| Final regression build ID | `RMSDAgzf7iM0D2hy6Mk53` |
| Isolated acceptance branch | `phase4/final-acceptance` |
| Runtime | macOS arm64, Node 22.19.0, npm 10.9.3, Next.js 15.5.25, locked npm install |

The candidate started with a clean worktree. Each commit below is an ancestor of the next. The Git diff from M4 implementation to its handoff contains only the handoff document.

| Milestone | Commit |
| --- | --- |
| Accepted Phase 3 integration | `5a2e8e1` |
| Phase 4 M0 | `4d4e7f9` |
| M1 runner | `e4ae530` |
| M2 contract | `400282d` |
| M2 implementation | `776c10a` |
| M3 Project Map | `0cdcdaa` |
| M4 implementation | `1e1d938` |
| M4 handoff | `e3dc6e2` |

The baseline diff confirms the benchmark manifest, legacy 36-metric engine, Phase 3 intent and policy modules, and canonical harness match the accepted Phase 3 tree. The production test servers used the default disabled policy-write gate. The primary checkout and both protected branch tips were verified against their starting state. [M0–M1 contract](m0-m1-journey-contract.md), [M1 verification](m1-journey-runner-report.md), [M2 contract](m2-decision-complexity-contract.md), [M2 verification](m2-interaction-metrics-report.md), [M4 handoff](m4-interactive-report-handoff.md).

## Stage 1 focused acceptance

Focused serial Vitest discovered 44 tests in 7 files. The first execution reported 43 passes and 1 failure with zero skips. The journey store/API lifecycle case timed out at its existing 5,000 ms deadline. An unchanged single-file diagnostic rerun passed all 3 cases, with the lifecycle case taking 2,624 ms. The first failure remains in the record. Host sampling for the rerun is retained. [Initial log](/private/tmp/proofui-phase4-final-evidence/focused-vitest.log), [Diagnostic rerun](/private/tmp/proofui-phase4-final-evidence/focused-timeout-diagnosis.log), [Diagnostic host log](/private/tmp/proofui-phase4-final-evidence/focused-timeout-diagnosis-host.jsonl).

All 7 discovered Chromium scenarios across 3 specs passed with zero skips, early returns, retries or flaky results. Three supplemental production API scenarios also passed. The primary benchmark used the real production build, real API routes, the original frozen HTML and actual Chromium interactions. Test-only projection and UI fixtures cover edge cases that require controlled failure states. [Chromium results](/private/tmp/proofui-phase4-final-evidence/focused-playwright-summary.json), [Supplemental scenarios](/private/tmp/proofui-phase4-final-evidence/focused-live-api.log).

| Gate | Observation |
| --- | --- |
| 1–3. Designer execution and safe completion | From Project Map → Journey → Open Journey Report, the explicit button submitted a run for both viewports. Both completed the goal after 3 dispatched clicks. The guard was verified, confirmation stayed hidden, and blocked mutation attempts were 0. Each viewport recorded 3 attempted, 3 completed and 0 unsuccessful actions. |
| 4–5. Decision complexity and decision regions | Each step carried a scoped pre-action decision point. Candidate lists and fingerprints agreed across the evaluation API and report JSON. Recomputing from included candidates reproduced `6 / 1 / 2` and `2.8074 / 1.0000 / 1.5850` at both viewports. |
| 6–7. State transitions and inspection | The Map showed one same-page state loop and two route edges. The inspector opened the before screenshot, rendered all 6 step-1 candidate boxes, and showed the 320×640 artifact on mobile. The live after-screenshot bytes matched the recorded SHA-256 values. |
| 8. Historical pinning | An explicit original run and mobile viewport stayed selected after a newer run completed and after a browser reload. |
| 9. Preview and exports | Both downloaded JSON files deep-equaled the preview response. Both Markdown exports retained scope, timing, step measurements, outcome and screenshot evidence from the same preview snapshot. Downloading issued zero additional report requests. |
| 10. Evidence degradation | The real two-click-budget run reached Checkout in three clicks and returned a failed scripted outcome. The incomplete projection kept unreached steps unavailable and zero-choice complexity null. A production server without the fixture directory returned `503 frozen_fixture_unavailable` with an empty run list. Missing and corrupted PNGs each suppressed their artifact links with a distinct reason. Real M1 receipt replay retained its action traces and verified screenshot references with zero evaluated decision points. |
| 11. Scope and outcome | Existing acceptance cases rejected cross-project, wrong-revision, missing-run, partial-pin and absent-viewport requests. Goal completion, click-budget failure, decision evidence and artifact status remained separately visible. |
| 12. Mutations and export hygiene | The zero-mock browser run recorded exactly two explicit launch POSTs and zero other browser mutations after project import. Project and receipt digests stayed stable through report reads and downloads. The inspected exports and public fault responses contained zero local filesystem paths, credential markers or embedded PNG data. |

The authentic historical M1 run `jrun_87d982ae-5c49-44bb-bd46-08896bd6af07` was generated using the M1 production build at `e4ae530`. The candidate read a disposable copy of its project, receipt and PNGs. Its decision evidence was `historical_m1_not_collected`, and the selected screenshot digest was verified from the public artifact endpoint. Missing and invalid PNG checks used only the disposable copy. The archived receipt and PNG digests matched before and after. [M1 provenance and hashes](/private/tmp/proofui-phase4-final-evidence/m1-source/source-digests.json), [Candidate compatibility responses](/private/tmp/proofui-phase4-final-evidence/m1-compatibility/reports.json), [Unavailable fixture response](/private/tmp/proofui-phase4-final-evidence/unavailable-fixture/response.json).

## Real frozen benchmark

| Provenance | Value |
| --- | --- |
| Benchmark | Loom & Clay `ecommerce-bench` v1.0.0, five original HTML files |
| Project | `prj_564c8d41-8b72-4dd2-b5e8-d142179f22c5` |
| Locked revision | `rev_9e341f64-cd82-4423-ba42-4920b06e6781` |
| Completed run | `jrun_661b77cb-1f8b-415d-9d47-deae05ebea38` |
| Over-budget run | `jrun_924cb5e3-9291-40c3-abe1-a0cec2693e98` |
| Producer | `journey-playwright/1.1.0`, `proofui.user-journey/1.1.0`, manifest `1.0.0` |

| Journey viewport | Task outcome | Clicks | Non-payment guard | Scripted duration | Decision coverage |
| --- | --- | ---: | --- | ---: | --- |
| `1280x800@1` | Passed and reached Simulated Checkout | 3 | Verified | 778.34 ms | 3 of 3 |
| `320x640@1` | Passed and reached Simulated Checkout | 3 | Verified | 1,047.56 ms | 3 of 3 |

| Step and observed transition | Decision scope | Included choices | Excluded in scope / out of scope | n | D |
| --- | --- | --- | --- | ---: | ---: |
| 1. Add to Cart. Product Detail stayed on the same route and changed cart state. | `#pdp-action-cluster` | Add to Cart, Reserve Studio Box, Express Gift Wrap, Save to Wishlist, Compare Glazes, Ask the Potter | 0 / 8 | 6 | 2.8074 |
| 2. View Cart. Product Detail navigated to Cart and preserved the item. | `#pdp-cart-feedback` | View Cart | 0 / 13 | 1 | 1.0000 |
| 3. Proceed to Checkout. Cart navigated to Simulated Checkout and preserved the item. | `aside[aria-labelledby="cart-summary-heading"]` | Apply, Proceed to Checkout | 1 / 10. Promo code input was a non-choice control. | 2 | 1.5850 |

Header navigation was recorded out of scope. Each included candidate was enabled, visible and actionable within its declared scope. Step 1 had different desktop/mobile geometry and the same eligible set. The values come from the stored candidate evidence and the independent recomputation of `log2(n + 1)`. [Benchmark observations](/private/tmp/proofui-phase4-final-evidence/focused-benchmark.json).

### Representative screenshots

| Screenshot | Dimensions | Evidence |
| --- | --- | --- |
| Designer report with desktop journey pin | 1440×900 UI capture, benchmark viewport 1280×800 | [Desktop PNG](/private/tmp/proofui-phase4-final-evidence/representative/report-desktop.png) |
| Designer report with mobile journey pin | 320×640 UI and benchmark viewport | [Mobile PNG](/private/tmp/proofui-phase4-final-evidence/representative/report-mobile.png) |
| Project Map journey summary | 1440×900 UI capture | [Map PNG](/private/tmp/proofui-phase4-final-evidence/representative/project-map-desktop.png) |

The screenshot hashes are in the [benchmark observations](/private/tmp/proofui-phase4-final-evidence/focused-benchmark.json) and [representative screenshot manifest](/private/tmp/proofui-phase4-final-evidence/representative/sha256.txt). The screenshots and test outputs are retained as local evidence.

## Stage 2 controlled regression

The gates ran sequentially on the exact candidate. The canonical harness used one disposable production server and one Chromium worker per scenario, with the existing assertions and deadlines. Playwright 1.63.0 used Chromium 153.0.8010.12.

| Gate | Result |
| --- | --- |
| TypeScript | `npm run typecheck` passed. |
| Lint | `npm run lint` passed with four inherited warnings and the Next lint deprecation notice. |
| Production build | `npm run build` passed, generating 25 of 25 pages. |

| Suite | Files | Discovered | Executed | Passed | Failed | Skipped | Early returns | Retries | Flaky | Harness time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Full serial Vitest | 65 | 523 | 523 | 523 | 0 | 0 | 0 | 0 | 0 | 1 min 19 s |
| Full isolated Chromium | 12 | 78 | 78 | 78 | 0 | 0 | 0 | 0 | 0 | 12 min 21 s including cleanup probe |

Vitest used the canonical scenario runner with the original Studio session copied into the disposable working directory and verified by SHA-256. Its real-session assertions passed. The missing-fixture warning and early-return branch were absent. The lifecycle case that timed out during Stage 1 also passed here under its original deadline. [Vitest discovery and results](/private/tmp/proofui-phase4-final-evidence/full-vitest/summary.json), [Vitest log](/private/tmp/proofui-phase4-final-evidence/full-vitest/vitest.log).

| Chromium spec | Discovered / passed |
| --- | ---: |
| `contrast-rules.spec.ts` | 1 / 1 |
| `decision-workflow.spec.ts` | 1 / 1 |
| `evaluation-report.spec.ts` | 3 / 3 |
| `intent-dashboard.spec.ts` | 16 / 16 |
| `interactive-journey-report.spec.ts` | 2 / 2 |
| `journey-dashboard.spec.ts` | 2 / 2 |
| `pilot-metrics.spec.ts` | 13 / 13 |
| `project-map.spec.ts` | 25 / 25 |
| `reflow-and-spacing.spec.ts` | 7 / 7 |
| `reflow-integration.spec.ts` | 6 / 6 |
| `report-export.spec.ts` | 1 / 1 |
| `target-size-slice.spec.ts` | 1 / 1 |

The cleanup probe queued a real audit, observed it running, requested cancellation and observed a cancelled terminal state. The full Chromium run plus probe recorded 2 cleanup cancellation requests and terminal job counts of 5 cancelled, 13 completed. All scenario listeners closed, the harness-owned process check found zero survivors, and every runtime directory was removed. The Vitest and focused runtime directories were also removed. [Canonical Chromium summary](/private/tmp/proofui-phase4-final-evidence/full-playwright-summary.json), [Vitest scenario](/private/tmp/proofui-phase4-final-evidence/full-vitest/scenario.json).

The final regression build reproduced the same three included-choice counts and the verified Checkout guard at both viewport sizes. [Final-build benchmark observations](/private/tmp/proofui-phase4-final-evidence/full-benchmark.json).

Host sampling covered 8 logical CPUs and 8 GiB RAM. The Vitest run yielded 17 samples, with peak one-minute load 7.53, peak sampled CPU 81%, and minimum free memory 125 MiB. Chromium yielded 268 samples, with peak one-minute load 22.11, peak sampled CPU 100%, and minimum free memory 62 MiB. [Vitest telemetry](/private/tmp/proofui-phase4-final-evidence/full-vitest/host.jsonl), [Chromium run manifest](/private/tmp/proofui-phase4-final-evidence/proofui-controlled-4O4lHJ/run.json).

## Evidence integrity

| Frozen input | SHA-256 |
| --- | --- |
| Tracked and local `fixture-freeze.json` | `7c62242d320a06f9c8af1ec35a1a26012620e73a4739ecf38aeb9e9e6f7e8121` |
| `index.html` | `b5d9b8a3e780782be4a121f0446e53a9e68a4dbad56b7cf1e2137033b4bddffa` |
| `products.html` | `62a1435e0cf609b01d4926fb0e4733df7c4c303d110c29f9639bf0161c7cdbc0` |
| `product-detail.html` | `4d6c7daf338ed28b737fc8ab2fc720a55fa51250065db4574cf66d92f24d1e7f` |
| `cart.html` | `d4ec3f9f2120f15f7c59fd776ffe873e167eb133337c18d3317a566f468ef64b` |
| `checkout.html` | `28113eb5d921fde0c3dcd5b6aba7108c203389ef8e961cf321144ee66d3a2678` |
| Ordered bundle | `5308720da5104c3eae2002ab90286e216c851e4e0e86e4c8b7b9ad02695f07de` |
| Separate ground truth | `e8fe6325987070e1d32624f07a559682d3c7f9b9cf412730a882db8c4d59c836` |

The complete before and after manifests match byte-for-byte. The original Studio input was 30,070 bytes with SHA-256 `525951c49c1085d3e942e4100a2c7ac5518704fdfac6dbf5172e31ff7245f218`. The primary checkout status and protected tips match their starting values. [Before manifest](/private/tmp/proofui-phase4-final-evidence/integrity-before.json), [After manifest](/private/tmp/proofui-phase4-final-evidence/integrity-after.json).

All 13 preserved Phase 3 evidence files match the prior acceptance hashes and the final recheck. All 48 files in the historical M4 archive match their pre-review hashes, and the archived report exports and evaluations agree on benchmark scope and step values. The 11 files from the M1 replay archive match the recorded hashes, including 8 PNGs whose hashes also appear in the original M1 report. [Historical M4 checks](/private/tmp/proofui-phase4-final-evidence/historical-m4-benchmark.json), [M1 archive verification](/private/tmp/proofui-phase4-final-evidence/m1-source/archived-verification.json).

## Research limits and non-blocking backlog

- Scripted duration measures browser automation. Human task time requires timing participants performing the task.
- The Hick-inspired decision complexity index describes eligible choices in the declared DOM scope. Human cognitive load and reaction time require separate participant measurements. The index carries no pass/fail threshold.
- The click budget is a configurable study target. Claims about the path are limited to the approved executed sequence.
- The legacy 36-metric pass rate derives solely from page-audit results. WCAG, CTA intent and approved design policy retain their existing evaluation semantics.
- The MVP implements Checkout. Historical selection covers runs on the current locked revision. Exported screenshot links depend on the original artifact store.
- Cross-revision archives, durable screenshot bundles, and additional scripted journeys remain follow-up work. Original Studio and frozen HTML inputs require local provisioning for a fully exercised clean-checkout verification.
