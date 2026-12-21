# M1 primary CTA extraction and read-only handoff

M1 captures observed CTA background colors from verified frozen HTML. It does not implement cross-page classification, inferred or approved policy, designer review, optimization, an HTTP intent API, or a dashboard.

## Run locally

Start from the original five HTML files. The tracked M0.2 manifest is the trust anchor. A checkout alone does not contain the bundle. Set explicit local destinations outside the source tree. The capture command exits on a missing or altered input before creating a browser session. Never use the exporter to fill a missing input.

```sh
export PROOFUI_FROZEN_FIXTURE_DIR=/absolute/path/to/ecommerce-bench-v1
export PROOFUI_PROJECT_DATA_DIR=/absolute/path/to/m1-run/projects
export PROOFUI_INTENT_ARTIFACT_DIR=/absolute/path/to/m1-run/intent
export PROOFUI_INTENT_MAX_SCREENSHOT_BYTES=5000000
node_modules/.bin/vite-node --config vitest.config.ts scripts/capture-frozen-cta.ts pair
```

The first command creates a local benchmark project unless a project and revision are provided after `pair`. It prints the immutable receipt, screenshot paths and hashes, and actual timings. A non-verified pair returns a nonzero exit code and preserves its result. Review the pair. The all-page command requires its four verified slots on the same revision, and returns the observation statuses for all ten planned slots. The full run returns nonzero if any slot is unavailable. An ambiguous slot can complete as `needs_review` without forcing an observation. Consumers must inspect the published slot statuses.

```sh
node_modules/.bin/vite-node --config vitest.config.ts scripts/capture-frozen-cta.ts \
  all <projectId> <revisionId> <verifiedPairCaptureSetId>
```

The dedicated loopback server serves only verified byte buffers. All captures use a fresh context in one Chromium launch per set, serially, with two exact viewports at DPR 1. The CLI performs no candidate clicks or form submissions. A failed slot records its reason. An oversize PNG is not published. Reported launch and slot timings are observations of this environment; no comparison with previous performance was made.

## Extraction decisions

Cart and Checkout preserve distinct browser roles and native actions within the reviewed `checkout_progression` cohort. Home's single catalog-entry link is in a separate cohort. Product listing and detail use separate candidate contexts and can yield ambiguity. The general extractor resolves named semantic actions in main content, then checks unique element identity, geometry, opacity and computed fill. The benchmark configuration supplies contextual names and native actions. The extractor neither reads ground truth nor chooses a primary action by color or class frequency.

PNG receipts record same-page evidence with source and artifact SHA-256 hashes. An attempted observation can expose diagnostic DOM measurements alongside an explicit reason for unavailable evidence. Capture scrolls the CTA into view when needed and records its viewport-relative bounding box. Capture checks navigation, viewport, cart state, native candidate identity, computed styles and document changes around the screenshot.

### M1.1 screenshot verification

Producer `cta-dom/1.0.1` checks overlapping DOM boxes across the CTA, using hit order where available and treating intersecting visible `pointer-events:none` boxes as uncertain. It decodes the exact viewport PNG in a detached Chromium canvas and checks the CTA fill at DPR 1. Border and rounded-corner margins are excluded. Text pixels may match the expected text color blended onto the measured fill within the text bounds. At least a quarter of the CTA box must still match the measured fill exactly. The screenshot supplies corroboration while the color value comes from computed CSS. Capture leaves the page's painted styles intact.

An obstruction, insufficient visible fill, undecodable PNG, or appearance mismatch produces `not_evaluated` with a reason and no verified color or artifact. The validation is conservative for overlapping boxes and covers opaque sRGB fills with simple text labels. Nested markup, transforms, text shadows, and effects that prevent isolation of a solid fill can make a slot unavailable. The pixel check cannot resolve changes confined to excluded margins, visually identical overpaint outside the geometry checks, or transient changes elsewhere in the viewport. It provides no whole-page animation or compositing guarantee. Immutable `cta-dom/1.0.0` receipts remain readable with their original provenance. Use the current producer for evidence that requires the M1.1 checks.

### M1.2 CTA visual stability

Producer `cta-dom/1.0.2` acquires two viewport PNGs in the same context and checks the route, viewport, declared state and CTA measurements between them and after capture. The existing occlusion and solid-fill checks still apply to the published frame. Both decoded images must agree pixel for pixel across the full CTA box, including text and the margins excluded from the fill calculation. Missing, oversized, mismatched or undecodable frames yield an unavailable result. There is one attempt per frame within the existing slot deadline. Only the first PNG is published after both pass. Prior receipts retain their producer versions.

This comparison supports stable opaque sRGB buttons and links with simple visible text, including wrapped labels. It catches paint changes confined to either sample without imposing another color coverage threshold or substituting a guess about glyph shape. It checks agreement at two sampling points and cannot identify paint that remains identical in both, prove that particular glyphs were painted, or establish equivalence outside the CTA box. Complex content and paint effects subject to the existing exclusions remain unsupported. The verifier applies no styling changes or OCR.

Persistence is local and separate from the existing project store. A revision-scoped set is published once, after its blobs are written and their directory entries synced. Atomic receipt publication is guarded by the project revision check. Readback validates ownership, slot and artifact integrity. A re-audit cannot replace the captures. The CLI handles the current stored project revision. Listing prior revisions or serving artifacts through an authorization layer belongs to a future read API. Published artifacts have no automatic deletion path. Keep the artifact root on a trusted local filesystem.

## Future Dashboard contract

**Proposed only.** Use a read-only project/revision and explicit capture-set selection. Adapt the implemented receipt returned by `IntentCaptureStore.read`. Do not serve raw local file paths or base64. Resolve artifact IDs through an ownership-checked media handler, checking SHA-256 and context before returning the bytes. Keep the original 36-metric audit UI and counts separate.

Return the contract version, project/revision, capture-set ID, planned and attempted slots, verified count, needs-review count, not-evaluated count, launch count and timing breakdown. List the selected slot's route, viewport, resting state, render mode, accessible name, browser role, action, bounding box, measured color and provenance. Include the reason when evidence is unavailable. Read receipts by explicit ID. Ignore late responses for a previous dashboard selection.

Illustrative response summary, using fabricated IDs and values:

```json
{
  "contractVersion": "proofui.cta-intent/1.0.0",
  "captureSetId": "set_example",
  "projectId": "prj_example",
  "revisionId": "rev_example",
  "status": "partial",
  "summary": {"planned": 2, "attempted": 2, "verified": 1, "needsReview": 1, "notEvaluated": 0},
  "observations": [
    {
      "captureId": "cap_example_a",
      "route": "/example.html",
      "viewport": {"width": 1280, "height": 800, "deviceScaleFactor": 1},
      "evaluationStatus": "verified",
      "element": {"accessibleName": "Continue", "selector": "#example", "bounds": {"x": 12, "y": 40, "width": 180, "height": 44}},
      "classification": {"browserRole": "link", "workflowAction": "navigate"},
      "color": {"computed": "rgb(49, 92, 143)", "normalized": "#315C8F"},
      "provenance": {"renderMode": "frozen_original_http", "stateId": "state_cart_default_v1", "sourceKind": "observed"},
      "artifact": {"id": "art_example", "captureId": "cap_example_a", "href": "/example-artifacts/art_example"},
      "reason": null
    },
    {
      "captureId": "cap_example_b",
      "evaluationStatus": "needs_review",
      "element": null,
      "color": null,
      "artifact": null,
      "reason": {"code": "ambiguous_primary_cta", "detail": "Multiple visible controls match the declared action."}
    }
  ]
}
```

This summary omits full digests and time fields for readability. A real response must include the underlying receipt fields, including the source and PNG digests and capture timestamp. Display these states explicitly:

| State | Suggested display |
| --- | --- |
| Loading | Show the pending read for the selected set. Suppress stale results from a previous selection. |
| Empty | No receipt for the selected project and revision. Explain how a local capture is produced. |
| Partial | Display verified slots and unavailable or ambiguous slots separately with their reasons. No inferred fill or fallback thumbnail. |
| Error | Show fixture unavailability, failed capture, invalid ownership or integrity failure as appropriate. Suppress invalid artifacts and offer retry for a failed read. |

CI and clean-checkout fixture distribution remain pending. Only the verified Cart and Checkout cohort has the approved semantics to enter a future comparison stage. No observed color should be displayed as a defect or policy violation in M1.

## M2/M3 dependencies

The accepted input is contract `proofui.cta-intent/1.0.0` with producer `cta-dom/1.0.2`. Start from the verified Cart and Checkout pair in a single immutable capture set. The accepted local example is `set_208d529f-58f2-402c-90ad-57cd8fe735ad` for project `prj_2ba5e08f-4114-4b58-8af1-cbf791668e6d` and revision `rev_ecae3951-30c7-4eb4-9c0f-7e1e7af88b15`. The local paths in the result are host-specific. Reproduce with the `pair` command and the approved fixture bundle when the example is unavailable. [Accepted result](/private/tmp/proofui-m12-evidence.N7HeIX/pair-after.json), [fixture verification](frozen-benchmark-verification.md).

- **Comparison input.** Read with `IntentCaptureStore.read` against the explicit project, revision and capture-set ID. Require two `verified` slots for `checkout_progression` within each exact viewport, state fingerprint, bundle, render mode and producer version. Preserve page, element, capture and artifact IDs with each observation. Treat unavailable, ambiguous or incompatible input as `not_evaluated`. Historical sets remain readable with their original producer versions. Use current captures when the two-sample integrity gate is required.
- **Comparison semantics.** Preserve Cart's link and Checkout's button. M1 stores `navigate` and `submit`. Before exposing workflow action labels, agree on a versioned mapping to the M0.2 actions `navigate_to_checkout` and `submit_test_reservation` for this cohort. The observed match is `#9E3F1C` at each viewport. Keep observed equality and advisory differences separate from inferred intent and designer-approved policy. [Approved evidence semantics](intent-evidence-contract.md#observed-inferred-and-approved).
- **Dashboard and artifact delivery.** M1 provides the local CLI and integrity-checked receipt reader. The HTTP paths and dashboard envelope remain proposals. Coordinate the read bridge, scoped screenshot delivery, and authorization before wiring the dashboard. Pin the displayed result to the selected project, revision, set, viewport and capture. Preserve per-slot unavailable reasons and distinguish empty, partial and integrity-error responses. Keep local paths and screenshot bytes out of project snapshots and regular response JSON.
- **Next verification.** Use the [acceptance test specifications](intent-acceptance-test-matrix.md) for equal, unapproved-different, ambiguous and identity-mismatch cases. Keep the intent read path separate from ordinary re-audits and 36-metric coverage. Provision original bytes through an authorized source before running the benchmark in CI.
