# Phase 3 M1 independent acceptance review

## Final decision after M1.2

**GO for M1 acceptance.** All previously reproduced High-severity cases are closed for the frozen benchmark and the supported CTA states. The accepted scope is a stable opaque sRGB link or button with simple visible text, including wrapped labels, in the declared resting state. Reviewed `phase3/m1-cta-extraction` in `/private/tmp/proofui-phase3-m1` against base `6d22378699e9fb786a64367990dac1570785381a`. The review reused the focused run, independently re-read the local receipts, and inspected the four saved Cart and Checkout PNGs. No additional Chromium captures or broad suite runs were needed.

| Gate | Independent acceptance evidence |
| --- | --- |
| Original overlay and full-fill blockers | Both partial overlays, including `pointer-events:none`, remain `not_evaluated` with `unsupported_background`. The transient full-fill CSSOM change remains `not_evaluated` with `capture_unstable`. Tests assert null color and PNG for each. [Chromium regressions](../../../src/lib/project/intent/__tests__/capture.test.ts#L115) |
| Label-erasure blocker | Before M1.2, temporary white paint returned `verified` with the blue DOM value and the altered PNG. The final tests apply that paint separately to the first and second screenshot. Both cases now return `capture_unstable` for disagreement between samples with null color and PNG. A missing second screenshot also rejects a valid first frame. The stable multi-word label verifies. [RED](/private/tmp/proofui-m12-evidence.N7HeIX/red.log), [GREEN](/private/tmp/proofui-m12-evidence.N7HeIX/green.log), [Chromium regressions](../../../src/lib/project/intent/__tests__/capture.test.ts#L149) |
| Pixel and publication gates | The verifier decodes both viewport PNGs at the recorded dimensions. It runs the opaque fill check on the first, then requires exact RGBA agreement for the entire bounding box including text and margins. It rechecks route, state, viewport, node identity and DOM stability around both samples. Only a successful observation supplies the first PNG to the writer. Capture failures yield `not_evaluated` with a reason and no normalized color or artifact. Unsupported styles can retain a raw diagnostic. Ambiguous candidates remain `needs_review` without evidence. [Pixel verifier](../../../src/lib/project/intent/screenshot-fill.ts#L19), [capture gate](../../../src/lib/project/intent/capture.ts#L214), [publication and readback](../../../src/lib/project/intent/benchmark.ts#L218) |
| Frozen Cart and Checkout | Four of four verified at 1280×800 and 320×640, DPR 1. Cart's `#cart-proceed-checkout` navigation link and Checkout's `#checkout-submit-btn` submission button both measured `rgb(158, 63, 28)` → `#9E3F1C`. The screenshots show both labels fully visible, including the wrapped mobile Checkout label. An independent pixel count confirmed the measured fill was the most common color in each whole CTA box, at 95.2%, 88.6%, 91.2%, and 85.3%, respectively. These counts are independent corroboration of the saved PNGs. The five-page run produced six verified and four ambiguous slots with no artifact or color for the ambiguous slots. [Pair result and artifact paths](/private/tmp/proofui-m12-evidence.N7HeIX/pair-after.json), [five-page results](/private/tmp/proofui-m12-evidence.N7HeIX/five-page-after.json) |
| Frozen bytes, provenance and storage | All five file hashes and ordered bundle digest `5308720da5104c3eae2002ab90286e216c851e4e0e86e4c8b7b9ad02695f07de` matched before and after capture. Re-read both new sets under their locked project and revision, verified slot identity, state fingerprint, viewport, and all ten PNG hashes, and confirmed byte parity with the prior corresponding PNGs. Four historical receipts retained `cta-dom/1.0.0` or `cta-dom/1.0.1`. The accepted sets carry `cta-dom/1.0.2`. [Readback and hashes](/private/tmp/proofui-m12-evidence.N7HeIX/recheck.log), [producer schema](../../../src/lib/project/intent/contract.ts#L78) |
| Scope and compatibility | M1 adds a local runner and isolated intent storage. The final diff leaves the original fixture manifest and source files, frontend, legacy audit routes and metrics, and dependency manifests untouched. The saved M1.2 run passed 26 focused tests with typecheck and changed-file lint. The store test covers 36-metric re-audit preserving intent artifacts. The earlier M1.1 focused run also passed the 19 legacy backend API tests. [M1.2 focused tests](/private/tmp/proofui-m12-evidence.N7HeIX/green.log), [M1.1 backend verification](/private/tmp/proofui-m11-evidence.q313Am/green.log) |

**Accepted limitations.** The two-frame check corroborates local CTA appearance at two sample points. The same altered paint in both frames, paint outside the CTA box, and glyph identity remain outside that claim. The retained 25% exact-fill minimum measures fill coverage. The reference PNG is used transiently and is intentionally absent from the saved receipt, so review of frame agreement relies on the implementation and the negative and positive regressions. The stored first image and its provenance are independently verifiable. CI and clean-checkout fixture provisioning remain open. The workflow action vocabulary and proposed HTTP response mapping remain downstream dependencies. [M2/M3 dependency handoff](m1-cta-extraction-handoff.md#m2m3-dependencies).

## Historical M1.1 decision before M1.2

**NO-GO for M1.1 acceptance and the M2/M3 handoff.** The original partial-overlay and whole-fill CSSOM regressions are closed. A focused Chromium probe reproduced a remaining false verification inside the CTA itself. Temporary paint erased the visual label and added two solid white blocks, but the extractor published the observation as `verified` with the blue DOM color and the altered PNG. The actual frozen Cart and Checkout results passed and retain their original evidence value.

Reviewed the uncommitted M1.1 implementation on `phase3/m1-cta-extraction` in `/private/tmp/proofui-phase3-m1`, based on `6d22378699e9fb786a64367990dac1570785381a`. The final review reused the RED/GREEN logs and frozen captures, re-read the saved receipts, and ran one focused synthetic paint probe with a control and three variants. No full suite or frozen capture was repeated. No Critical finding was identified.

### Closed — Original H1 reproductions

The two partial-overlay variants and the temporary full red CSSOM fill returned `verified` in the saved RED run. The same tests passed after remediation. Both overlay variants now return `not_evaluated` with `unsupported_background`. The full-fill CSSOM case returns `capture_unstable` with the PNG corroboration reason. All three assert `color: null` and `png: null`. The unobscured positive control still returns `verified` with the measured color and a PNG. The tests also cover missing, undecodable, oversized and wrong-sized screenshots, with no published screenshot or normalized color for those cases. A diagnostic raw computed value can remain for unsupported paint with no verified value. The saved GREEN suite passed 41 tests, including the 19 backend API cases and the separate intent-store re-audit test. [RED log](/private/tmp/proofui-m11-evidence.q313Am/red.log), [GREEN log](/private/tmp/proofui-m11-evidence.q313Am/green.log), [Chromium assertions](../../../src/lib/project/intent/__tests__/capture.test.ts#L67).

### High — Text-color allowance can accept substantial non-text paint

The 25% test is a minimum exact-fill coverage check against the CTA box area. Every examined non-text pixel must still have the measured opaque sRGB color. Within each padded text rectangle, however, any pixel consistent with blending the expected text color over the fill counts as permitted text. Fully opaque text-colored areas pass that rule regardless of shape or relationship to glyphs. After those checks, the 25% floor cannot distinguish a readable CTA from a substantial region of text-colored overpaint. [Pixel checks and coverage threshold](../../../src/lib/project/intent/screenshot-fill.ts#L44), [text bounds and pre/post capture checks](../../../src/lib/project/intent/capture.ts#L157).

**Targeted reproduction.** Used the unchanged extractor on a synthetic 254×58 CTA at 320×640, modeled on the size and two-line label of the frozen mobile Checkout button. Its DOM measurement was `rgb(49, 92, 143)` with white text. At the real Playwright screenshot call, changed the CSS rule through CSSOM to add background layers, captured the viewport PNG and restored the rule before the post-capture sample. No frozen HTML was modified. The PNG pixel counts below are independent counts over the full CTA box, rather than the verifier's internal mask count.

| Case | PNG evidence | Extractor result |
| --- | --- | --- |
| Steady control | Readable two-line label on the blue fill | `verified` with `#315C8F` and PNG |
| Red across the upper half | 6,864 of 14,732 pixels remained exact blue, or 46.6% of the box | `not_evaluated`, `capture_unstable`, no verified color or PNG |
| White across the combined label rectangle | White paint extended outside the individual text-line bounds | `not_evaluated`, `capture_unstable`, no verified color or PNG |
| White within each of the two text-line bounds | Two solid white blocks replaced the visible label. 3,937 pixels differed from the control (26.7% of the box). 10,031 pixels remained exact blue (68.1%). | **`verified` with `#315C8F` and the altered PNG** |

The accepted PNG depicts a materially different CTA with an unreadable label and mixed paint. This affects both the flat-fill corroboration and the button identity visible in the artifact. The original DOM value remains valid as a DOM measurement. The counterexample is synthetic and did not occur in the saved frozen benchmark. [Probe source](/private/tmp/proofui-m11-final-review.BcYwYq/threshold-probe.ts), [probe results](/private/tmp/proofui-m11-final-review.BcYwYq/probe.jsonl), [steady PNG](/private/tmp/proofui-m11-final-review.BcYwYq/steady.png), [accepted altered PNG](/private/tmp/proofui-m11-final-review.BcYwYq/white_inside_each_line.png).

**Minimal fix and acceptance criteria.** Preserve the original regressions and add the accepted two-line case as a regression. Constrain the text-pixel allowance so a contiguous paint region that hides the label cannot qualify as antialiasing or glyph paint. Fail closed if the CTA appearance cannot be corroborated, with an explicit reason and no verified color or artifact. Changing the 25% floor alone does not address the ambiguity. Keep the stable synthetic label and all four unchanged frozen Cart and Checkout captures verified with `#9E3F1C` on the frozen pair. The necessary proof is limited to the measured CTA, its identity and resting-state provenance. Whole-viewport pixel equivalence and general dynamic-page validation remain outside this acceptance gate. [Approved same-render evidence contract](intent-evidence-contract.md#same-render-evidence).

### Verified benchmark, ownership and scope

| Gate | Final M1.1 review result |
| --- | --- |
| Cart and Checkout | All four pair observations remained verified at 1280×800 and 320×640, DPR 1. Cart `#cart-proceed-checkout` is a navigation link and Checkout `#checkout-submit-btn` is a submit button. Both recorded `rgb(158, 63, 28)` → `#9E3F1C` at both viewports. The five-page set had six verified and four ambiguous slots. Ambiguous slots had no color or artifact. |
| Integrity and capture provenance | All five source hashes and the ordered bundle SHA-256 `5308720da5104c3eae2002ab90286e216c851e4e0e86e4c8b7b9ad02695f07de` matched. Re-read both M1.1 receipts and checked all ten stored PNG hashes and byte lengths, slot dimensions, capture IDs, route, source identity, state fingerprint, and locked project/revision ownership. Each PNG matched the corresponding pre-remediation PNG byte for byte. |
| Historical extractor provenance | Both saved M1 sets read back unchanged as `cta-dom/1.0.0`. Both M1.1 sets identify `cta-dom/1.0.1`. The schema accepts both versions without relabeling old captures. Compare evidence using its actual producer version. |
| Remediation scope | Compared pre-remediation file hashes and inspected the changed intent capture code, PNG verifier, provenance schema, Chromium tests and handoff. Benchmark runner, artifact storage, fixture gate, legacy audit metrics, frontend and tracked files are unchanged relative to the applicable baseline. This final review changed only this document. |

[Pair metadata and artifact paths](/private/tmp/proofui-m11-evidence.q313Am/pair-after.json), [five-page metadata and artifact paths](/private/tmp/proofui-m11-evidence.q313Am/five-page-after.json), [independent receipt recheck](/private/tmp/proofui-m11-final-review.BcYwYq/receipt-check.log), [version field](../../../src/lib/project/intent/contract.ts#L78).

### Residual limitations and handoff

The PNG provides local visual corroboration of computed fill. The 25% threshold measures coverage. It gives no assurance of complete screenshot-state equivalence. Border and corner masks exclude some pixels, and identical overpaint is indistinguishable from the underlying fill by color alone. Those limits are acceptable for this frozen MVP when they leave the CTA identity and material fill corroborated. The reproduced text-box overpaint crosses that boundary. Workflow action vocabulary and CI fixture provisioning remain open as recorded in the original review. Keep the implementation uncommitted and hold the M2/M3 handoff pending the focused blocker fix and independent recheck.

## Original M1 review before remediation

**Original decision — NO-GO for M2.** The frozen Cart and Checkout measurements are reproducible. A separate Chromium control shows that M1 can still mark an observation verified when its PNG depicts an obscured or different fill. Resolve the evidence gate before using verified status as input to M2.

Reviewed the uncommitted implementation on `phase3/m1-cta-extraction` in `/private/tmp/proofui-phase3-m1`, based on `6d22378699e9fb786a64367990dac1570785381a`. Reviewed the four M0.2 documents, the new runner and intent modules, tests, the proposed dashboard handoff, and saved receipts and PNGs. No full suites were rerun.

## Critical

None found.

## High

### H1 — False verification when the screenshot disagrees with the DOM fill

The paint gate samples three points on the same horizontal centerline. Its additional check for overlays that ignore pointer events uses the same samples. A partial overlay can therefore escape both checks. The stability gate compares DOM samples before and after the PNG and watches DOM mutation records. A CSSOM-only style change can affect the PNG and restore the original computed value before the second read without generating a DOM mutation record. Neither path checks whether the PNG corroborates the asserted solid fill.

**References.** [Centerline hit tests and overlay check](../../../src/lib/project/intent/capture.ts#L87), [DOM observer and screenshot acceptance](../../../src/lib/project/intent/capture.ts#L128), [existing controls for full cover and DOM changes](../../../src/lib/project/intent/__tests__/capture.test.ts#L50). This affects M0.2 T07 and T09 and the same-render requirement.

**Reproduction.** Ran the unedited `capturePrimaryCta` function in Chromium against a synthetic 320×640 page. Its native submit button had a 200×60 CSS-pixel box at (40,80), a unique ID and an opaque `#315C8F` fill. The clear control verified and a full red cover was correctly rejected. The two following cases both returned `verified`, reason null, normalized `#315C8F`, with a PNG:

| Case | Result in the actual PNG |
| --- | --- |
| Place a fixed opaque red overlay over the upper 24 px of the CTA, above the centerline | Pixel (50,90) was red `#FF0000`. Pixel (50,125) retained the blue fill. |
| At the screenshot boundary, change the existing CSS rule through CSSOM to red, take the Chromium PNG and restore the rule before the second sample | Both illustrative interior pixels were red `#FF0000`. The pre- and post-screenshot DOM samples still reported blue. |

The CSSOM case used controlled timing to exercise an evidence-changing event. It was not observed on the frozen fixture. The measured values on the actual frozen Cart and Checkout were independently confirmed. The [probe source](/private/tmp/proofui-m1-review.gIyJ97/browser-probe.ts), [console results](/private/tmp/proofui-m1-review.gIyJ97/browser-probe.log), [partial overlay PNG](/private/tmp/proofui-m1-review.gIyJ97/upper_24px_cover.png), and [transient CSSOM PNG](/private/tmp/proofui-m1-review.gIyJ97/cssom_transient.png) are outside the worktree.

**Minimal fix and acceptance criteria.** Make verification fail closed when the CTA region is materially obscured or when the PNG cannot corroborate the measured fill. Cover the region beyond its centerline and include a bounded same-paint validation capable of detecting the CSSOM case. In any screenshot corroboration, account for normal text, borders, rounded corners and antialiasing. Pixels must never supply a substitute measured color. Add deterministic cases for the partial overlay and transient CSSOM change. They must return `not_evaluated` with an explicit overlay or instability reason and no published verified PNG. The clear control and all four Cart–Checkout frozen slots must still verify. Preserve the full-cover, ambiguity and missing-screenshot checks. A focused pair run and the new regressions are sufficient to reassess this blocker.

## Medium

### M1 — Workflow action vocabulary differs from the approved contract

The approved mapping names the actions `navigate_to_checkout` and `submit_test_reservation`. Saved Cart and Checkout receipts carry plain `navigate` and `submit`. The role distinction and actual action bindings are intact, and the product is limited to observed evidence. The missing workflow distinction matters once a downstream consumer groups or displays actions beyond this pair.

**Evidence and references.** [M0.2 classification contract](intent-evidence-contract.md#capture-and-observation), [runtime classification schema](../../../src/lib/project/intent/contract.ts#L47), [classification emitted by the extractor](../../../src/lib/project/intent/capture.ts#L149), and the [Cart–Checkout receipt and PNG index](/private/tmp/proofui-m1-evidence.jv6i2Q/m1-run-evidence.md).

**Acceptance criterion.** Agree on a versioned mapping from the generic native action to the documented workflow action, and preserve both semantic roles in the read response. Consumers must be able to identify the Checkout reservation action without inferring its meaning from a color, button role, or label. Existing receipts need an explicit compatibility interpretation or a capture version boundary.

## Low and deferred

### L1 — HTTP artifact reads and prior-revision browsing are future integration work

The proposed dashboard shape and state descriptions cover verified, ambiguous and unavailable observations, with loading, empty, partial and error handling. The implemented surfaces are a local CLI and an integrity-checked receipt reader. There is no HTTP intent endpoint. The illustrative partial payload is abbreviated, and the reader requires the currently stored locked revision. A corrupt PNG fails the set read rather than silently omitting the artifact. The dashboard must handle that as an error until an explicit per-slot integrity response exists.

**References.** [Proposed dashboard handoff](m1-cta-extraction-handoff.md#future-dashboard-contract) and [local receipt reader](../../../src/lib/project/intent/store.ts#L167).

**Acceptance criterion before issuing a dashboard API.** Pin reads to authorized capture set and revision IDs. Include the exact observation, capture, state, source and artifact provenance fields, immutable scoped artifact URLs and explicit reasons. Distinguish no receipt from integrity errors. Keep a revision history decision explicit, and never resolve a historical request to a different available revision.

### L2 — Original fixture provisioning remains open in CI

The manifest is tracked and the five original HTML files are available on the local verification host. Running a clean checkout without the configured bundle remains blocked. The saved missing-input result and [fixture gate](../../../src/lib/project/intent/fixtures.ts#L21) show the failure is explicit.

**Acceptance criterion for CI.** Provision the original bytes through an authorized source, set `PROOFUI_FROZEN_FIXTURE_DIR`, and verify the five file hashes and ordered bundle digest before Chromium starts. Missing or altered inputs must fail the benchmark stage. No fixtures were regenerated during review.

## Acceptance evidence

| Gate | Result and evidence |
| --- | --- |
| Frozen measurement validity | Independently served verified original bytes over a restricted loopback origin and queried Chromium computed styles without using the extractor. Cart `#cart-proceed-checkout` was a link to `checkout.html`. Checkout `#checkout-submit-btn` was a submit button owned by `checkout-form`. Both measured `rgb(158, 63, 28)` → `#9E3F1C` at 1280×800 and 320×640 with DPR 1 and the seeded cart. No controls were clicked or submitted. The five-page receipt has ten slots, six verified and four ambiguous. No ambiguous slot has a color or PNG. |
| Evidence integrity | Re-read both final receipts with the local reader. Recomputed all ten published PNG digests across the two sets, checked sizes and capture directories, decoded actual image dimensions, and inspected the four Cart/Checkout PNGs. The dominant interior color in each verified screenshot matched the stored normalized value. The synthetic counterexamples above block acceptance of the general evidence gate. |
| Storage ownership and re-audit | Source and artifact IDs, slot identities, locked revision and owner checks are present. The writer uses an exclusive set directory and atomic receipt publication after storing checked blobs. No ordinary page-audit replacement path reaches the intent directory. The saved focused log and [synthetic re-audit test](../../../src/lib/project/intent/__tests__/store.test.ts#L89) record one completed 36-metric re-audit, identical intent readback from a new store instance, duplicate publication rejection, and corrupted PNG rejection. No multi-process or crash-injection tests were run in this review. |
| Extraction independence | The [benchmark mapping](../../../src/lib/project/intent/benchmark.ts#L15) supplies page-specific names and actions. [The extractor](../../../src/lib/project/intent/capture.ts#L43) uses native semantics, visible enabled controls and a verified unique element ID with no fixture selector. The runtime imports the freeze manifest and verifies page and bundle digests. It never reads ground-truth labels. |
| Scope and audit compatibility | The tracked diff is empty and the M1 implementation is additive and untracked. No HTML/CSS, audit source, fixture or ground-truth files changed. Local source bytes still match the tracked manifest. Existing focused results report 37 passing tests, including 19 backend API tests and the separate re-audit check. No policy, automatic fixes or AI were added. |
| Frontend readiness | Suitable as a proposed integration contract for observed, ambiguous and unavailable states. Implementation status is explicit. Do not wire a consumer to verified data until H1 closes. |

**Decision criteria for re-review.** Resolve H1 and provide the targeted regression and frozen pair results above. Preserve the existing isolation and compatibility assertions. Carry the workflow action mapping and CI fixture limitation into the M2 handoff. This review changed only this document and left the implementation uncommitted.
