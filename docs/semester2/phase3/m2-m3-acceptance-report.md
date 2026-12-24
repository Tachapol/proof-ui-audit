# ProofUI Phase 3 final M2/M3 combined acceptance

**GO for Phase 3 M2/M3 at `9f997a97fbfedbf17a121ba32f1032a2bfd58deb`.** The approved stability pass completed 66 of 66 isolated Chromium tests with zero retries or skips. The six targeted findings, full serial Vitest, and production integration are covered by the verified prior evidence. Owner approval remains required before integration.

| Review input | Value |
| --- | --- |
| Previous combined NO-GO | `4c92f8fbf897149888ddc18fb125dddf5279a2c7` |
| Reviewed code | `9f997a97fbfedbf17a121ba32f1032a2bfd58deb` |
| Verification branch | `phase3/m2-m3-release-verification` |
| Isolated worktree | `/private/tmp/proofui-phase3-release-verification` |
| Production build ID | `bGeF3efuar6Gg5J9qwLs4` |

The candidate includes accepted M1 `70407fd`, M2 `f7c8b94`, M3.1 through `94b23bf`, backend remediation `36cdf91`, and capture pinning `75a1d80`. The prior combined report left the frozen-revision admission and artifact-path findings open. [Prior NO-GO](/private/tmp/proofui-phase3-final-acceptance/docs/semester2/phase3/m2-m3-acceptance-report.md) · [Remediation evidence](/private/tmp/proofui-phase3-medium-evidence/green-results.json)

## Verification results

The targeted gates ran first. The live blocker checks used isolated Next development servers and real project, intent, and PNG responses. The subsequent full suites and live integration used the same fresh production build. Each full Chromium scenario had a separate loopback origin, data directory, and browser profile. [Canonical harness](../controlled-integration-verification.md)

| Gate | Passed and exercised | Failed | Skipped | Optional early returns | Retries | Flaky |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Focused Vitest across five files | 33 | 0 | 0 | 0 | 0 | 0 |
| Targeted Chromium dashboard | 11 | 0 | 0 | 0 | 0 | 0 |
| Targeted live checks | 10 | 0 | 0 | 0 | 0 | 0 |
| Full serial Vitest across 54 files | 451 | 0 | 0 | 0 | 0 | 0 |
| Original full isolated Chromium pass | 65 | 1 | 0 | 0 | 0 | 0 |
| Stage 1 focused Chromium runs | 3 | 0 | 0 | 0 | 0 | 0 |
| Stage 2 full isolated Chromium pass | 66 | 0 | 0 | 0 | 0 | 0 |
| Fresh production integration checks | 3 | 0 | 0 | 0 | 0 | 0 |

`npm run typecheck`, `npm run lint`, and `npm run build` each exited 0. Lint retained four inherited warnings in AuditInput, StudioCanvas, VisualCanvasOverlay, and PilotMetricsFixture, plus the `next lint` deprecation notice. The full Vitest run took 49.31s. Its real frozen API tests executed. All 11 intent dashboard scenarios passed in the original full Chromium run. The separate cleanup probe cancelled its outstanding audit job. The 67 Chromium runtimes were removed, and all 67 loopback listeners closed. [Build](/private/tmp/proofui-phase3-release-evidence.0npnCl/build.log) · [Lint](/private/tmp/proofui-phase3-release-evidence.0npnCl/lint.log) · [Vitest log](/private/tmp/proofui-phase3-release-evidence.0npnCl/serial-vitest/vitest.log) · [Vitest diagnostics](/private/tmp/proofui-phase3-release-evidence.0npnCl/vitest-diagnostics.json) · [Chromium summary](/private/tmp/proofui-phase3-release-evidence.0npnCl/playwright-summary.json)

## Original intermittent Chromium failure

- `project-map.spec.ts:561` — renders a 50-page dense graph with aggregated edges, list filtering, and zero mobile overflow (M2). [Failure log](/private/tmp/proofui-phase3-release-evidence.0npnCl/proofui-controlled-4tsBaO/36/playwright.log) · [Page snapshot](/private/tmp/proofui-phase3-release-evidence.0npnCl/proofui-controlled-4tsBaO/36/playwright-artifacts/project-map-renders-a-50-p-89da9-nd-zero-mobile-overflow-M2--chromium/error-context.md) · [Host samples](/private/tmp/proofui-phase3-release-evidence.0npnCl/proofui-controlled-4tsBaO/36/host.jsonl)

`#pm-page-jump` failed the existing 5,000 ms visibility assertion after reload of the routed 50-page, 50,000-edge workspace. The captured accessibility snapshot still showed “Loading Project Map workspace”. The host began this scenario at 14.65 one-minute load on eight logical CPUs. The prior combined build passed the same scenario at 3.30 load. The remediation diff leaves the Project Map test, frontend, and lockfile byte-identical to that baseline. Host contention is a plausible contributor. The failed run has no request trace, so its loading delay and root cause remain unresolved.

The one-test diagnostic rerun passed in 5.7 seconds on the same build with the original assertions and timeouts. It started at 3.48 one-minute load. The full pass recorded one failure and zero automated retries. [Diagnostic rerun](/private/tmp/proofui-phase3-release-evidence.0npnCl/playwright-diagnostic.log) · [Rerun host samples](/private/tmp/proofui-phase3-release-evidence.0npnCl/proofui-controlled-808KbR/01/host.jsonl)

## Approved stability verification

Stage 1 passed the affected scenario three times on the same production build. The page-jump control appeared 2.07 s, 1.06 s, and 1.41 s after reload started. The intercepted workspace and graph responses each carried about 21.4 MB, and the view left loading after both HTTP 200 responses completed. The traced runs showed no application race. The cause of the original intermittent failure remains uncertain. [Stage 1 diagnosis](/private/tmp/proofui-phase3-chromium-stability.aaEXEo/stage-1-diagnosis.md) · [Trace timings](/private/tmp/proofui-phase3-chromium-stability.aaEXEo/trace-timings.json)

After Joe approved Stage 2, the canonical harness ran the full Chromium suite once on the preserved build. Each scenario used one worker, zero automated retries, the original assertions and timeouts, and its own loopback origin and project storage. The recorded run lasted **7m 35s**. The harness recorded 188 host samples on 8 logical CPUs and 8 GiB RAM. Peak one-minute load was 18.58, and peak sampled CPU utilization was 96%. The lowest sampled free-page total was 93 MiB. [Stage 2 manifest](/private/tmp/proofui-phase3-chromium-stage2.6QUbTj/proofui-controlled-YJJdlp/run.json) · [Run summary](/private/tmp/proofui-phase3-chromium-stage2.6QUbTj/stage2-summary.json) · [Per-test results](/private/tmp/proofui-phase3-chromium-stage2.6QUbTj/stage2-case-results.json)

The harness recorded 67 ready, idle workers before verification. The cleanup probe cancelled 1 unfinished audit. Independent checks confirmed 67 closed listeners and 67 removed runtimes. The Stage 2 inputs and output fingerprints matched for the production build, original fixture bytes, and historical receipts. [Harness output](/private/tmp/proofui-phase3-chromium-stage2.6QUbTj/playwright.log) · [Build and evidence fingerprints](/private/tmp/proofui-phase3-chromium-stage2.6QUbTj/inputs-after.json) · [Frozen input and receipt fingerprints](/private/tmp/proofui-phase3-chromium-stage2.6QUbTj/frozen-after.json)

The 50-page reload scenario recorded **passed** in 2.28 s of test execution during Stage 2. The scenario started at 8.67 one-minute load. [Scenario log](/private/tmp/proofui-phase3-chromium-stage2.6QUbTj/proofui-controlled-YJJdlp/36/playwright.log)

## Studio session provenance

The optional color attribution test used the existing local session `71156839-ec1f-4510-8baf-d15c16707f35.json` from `.proofui-data/studio/` in the primary ProofUI checkout. A single 30,070-byte copy was installed at the same relative location in the disposable Vitest runtime. The source and copy matched before and after the run. A verification-only setup hook recorded **six original assertion calls** and the Vitest result for that exact test passed. The runtime and copy were removed after verification. The session SHA-256 was `525951c49c1085d3e942e4100a2c7ac5518704fdfac6dbf5172e31ff7245f218`. [Provenance](/private/tmp/proofui-phase3-release-evidence.0npnCl/studio-provenance.json) · [Assertion trace](/private/tmp/proofui-phase3-release-evidence.0npnCl/studio-assertions.json)

## Closure of the original findings

| Finding | Verification |
| --- | --- |
| H1 · Policy writes | The server gate was unset. Both the unauthenticated request and the request with the valid disposable bearer token returned `403 policy_writes_disabled`. The live history remained empty and the policy directory was absent. Focused tests covered each write action and compared existing policy index and version bytes before and after denial. |
| H2 · Admission recovery | Deterministic fault tests exercised a failed temporary ledger write and a failed directory sync after rename. Before rename, the same key recovered once. After rename, the original key replayed the published ID in `interrupted` state and a fresh key started one runner. The live pre-rename fault returned 500 with no Location. With storage restored in the same process, duplicate submissions returned 202 and 200 for one set, a contender returned 409 with the winning Location, and terminal replay returned 200. The winning pair verified 4/4. |
| H3 · Capture pinning | A real 404 left the pinned ID authoritative on load, Refresh, and reload with zero observations, comparisons, or images shown until explicit selection. The dashboard rejected foreign detail and evaluation envelopes, a foreign nested observation, a foreign screenshot handle, and late responses from a prior selection. |
| Medium 1 · Frozen revision prerequisite | Cart and Checkout alone imported with 201. Capture returned `422 frozen_revision_prerequisite` with no Location, capture record, active reservation, ledger, or runner invocation. The deterministic test also rejected an invalid non-pair page. The corrected five-page revision admitted a pair with 202, verified 4/4, and replayed the same set with 200. |
| Medium 2 · Same-revision selection | Applying the current revision requested evidence for the existing explicit pin and preserved the URL, selection, and six images. The dashboard suite also exercised switching to a different revision. |
| Medium 3 · Path-free diagnostics | Missing and corrupted mobile Cart PNGs were exercised on disposable copies. List, detail, and evaluation returned 200 and direct delivery returned 422. The affected slot lost its verified color and screenshot handle, desktop stayed `equal`, and mobile became `not_evaluated`. Public JSON and dashboard alerts carried the stable path-free reasons. The receipt stayed byte-identical and the restored PNG returned 200 with all four slots verified. |

[Focused tests](/private/tmp/proofui-phase3-release-evidence.0npnCl/focused.json) · [Targeted dashboard](/private/tmp/proofui-phase3-release-evidence.0npnCl/targeted-dashboard/playwright.json) · [High findings and same-revision pin](/private/tmp/proofui-phase3-release-evidence.0npnCl/targeted-high/live-results.json) · [Frozen prerequisite and artifact diagnostics](/private/tmp/proofui-phase3-release-evidence.0npnCl/targeted-medium/green-results.json)

## Fresh production integration

The production routes captured the original Cart and Checkout at 1280×800 and 320×640, DPR 1. All four slots verified as `#9E3F1C`. Cart was a link mapped to `navigate_to_checkout` and Checkout was a button mapped to `submit_test_reservation`. The five-page run attempted ten slots. It verified six and returned `ambiguous_primary_cta` for Products and Product Detail at both viewports. Those four slots had no element, classification, normalized color, or PNG. The observations matched accepted M1 scope and producer `cta-dom/1.0.2`. [Accepted M1](m1-acceptance-review.md)

The first production integration attempt verified both captures and reached the dashboard checks. The evidence collector failed to read two response bodies through DevTools. It was adjusted to read completed browser requests, and the isolated integration was repeated against the same build. That verification pass ran serial Vitest and isolated Chromium once each. [First integration attempt](/private/tmp/proofui-phase3-release-evidence.0npnCl/production-live-instrumentation/production-results.json)

The real dashboard loaded the fresh comparison and images from the production server. Desktop, resized desktop, and mobile overlays stayed within 0.016 CSS px of the scaled capture bounds. The mobile document stayed at 320 px, and the inspector fit from x=19 to x=301. Desktop Escape and mobile close worked. All 22 browser project requests were unauthenticated GETs. No policy-write requests, uncaught page errors, storage-path disclosures, or server credential disclosures were observed in the assessed production responses and browser traffic. [Live results](/private/tmp/proofui-phase3-release-evidence.0npnCl/production-live/production-results.json) · [Mobile inspector](/private/tmp/proofui-phase3-release-evidence.0npnCl/production-live/mobile-inspector.png)

| Capture | Set ID | Receipt SHA-256 |
| --- | --- | --- |
| Pair | `set_a6b53fcf-4864-4bed-8c5b-63f5c7cb4227` | `ddc9122be3f0f900471f5ead9cc29101b6b4fcd1c3dfaad5171f67cd7c13294b` |
| Five-page | `set_71407cc3-a4e6-4d47-99de-88d602d87167` | `3113a25d1657f8a637a3867aedf892246caad662b39bf07b9641826f23f1281f` |

All ten delivered PNGs matched their stored bytes, advertised hash, capture ID, and native viewport. The live results record the locked revision, source hashes, Chromium version, observed provenance, and capture and observation IDs for every slot.

| Capture | Page | Viewport | PNG SHA-256 |
| --- | --- | --- | --- |
| Pair | `/cart.html` | 1280×800 | `c1cf8c75a5432be618aa7d7808fb3d7cae51a4ec1237cd1eb63dd72a11f8ad8f` |
| Pair | `/cart.html` | 320×640 | `f0c99ce19a1f9c17a9a34ee3a89786cf5a12fcee7c7da6cf2dfa3b102d36fce4` |
| Pair | `/checkout.html` | 1280×800 | `217eb173abe4696895174cf8c8fb1cdf48195c142c0112955fd56dbd19b3e09e` |
| Pair | `/checkout.html` | 320×640 | `31f113f106d83b8dbb2a175e58a78dd86e6bb57f9aa2c9edf17369c2c67550b6` |
| Five-page | `/index.html` | 1280×800 | `d5421b55b24fda1fe1b572503711fbc18cc1a67823791fdcc85d3380b47d5493` |
| Five-page | `/index.html` | 320×640 | `c94139d11e36075ef39ca30fa7e7a62a4bf7e9569515678197c8cb6d72b9f1a1` |
| Five-page | `/cart.html` | 1280×800 | `c1cf8c75a5432be618aa7d7808fb3d7cae51a4ec1237cd1eb63dd72a11f8ad8f` |
| Five-page | `/cart.html` | 320×640 | `f0c99ce19a1f9c17a9a34ee3a89786cf5a12fcee7c7da6cf2dfa3b102d36fce4` |
| Five-page | `/checkout.html` | 1280×800 | `217eb173abe4696895174cf8c8fb1cdf48195c142c0112955fd56dbd19b3e09e` |
| Five-page | `/checkout.html` | 320×640 | `31f113f106d83b8dbb2a175e58a78dd86e6bb57f9aa2c9edf17369c2c67550b6` |

## Frozen input and historical receipt integrity

Before and after records were byte-identical. All five source lengths and SHA-256 digests, the colocated manifest, the ordered bundle, and the separate ground truth matched. The bundle SHA-256 was `5308720da5104c3eae2002ab90286e216c851e4e0e86e4c8b7b9ad02695f07de`, manifest SHA-256 was `7c62242d320a06f9c8af1ec35a1a26012620e73a4739ecf38aeb9e9e6f7e8121`, and ground-truth SHA-256 was `e8fe6325987070e1d32624f07a559682d3c7f9b9cf412730a882db8c4d59c836`. Both historical receipts, their project snapshot, and their ten PNGs also matched byte-for-byte. [Trusted manifest](../../../artifacts/fixtures/ecommerce-bench-v1/fixture-freeze.json) · [Before](/private/tmp/proofui-phase3-release-evidence.0npnCl/integrity-before.json) · [After](/private/tmp/proofui-phase3-release-evidence.0npnCl/integrity-after.json)

## Documented limitations

- M1 covers supported, stable, opaque resting-state CTA evidence. Matching visual samples still leave the possibility of identical overpaint across both samples. The Products and Product Detail ambiguities remain expected. [M1 acceptance](m1-acceptance-review.md)
- The frozen HTML and optional Studio session were provisioned from the original local inputs. A clean checkout still requires the original frozen HTML, and an isolated run must explicitly provision the Studio session to exercise its real-input assertions. [Frozen benchmark setup](frozen-benchmark-verification.md)
- This decision applies to the trusted single-workspace deployment and read-only M2/M3 flow. Policy publication, reviewer authentication, approval applicability, and broader deployment access control remain gated for owner review. [Intent API contract](m2-intent-api-contract.md)
