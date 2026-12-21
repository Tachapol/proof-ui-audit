# Primary CTA evidence contract

**M0.2 contract `proofui.cta-intent/1.0.0`.** Implementation pending. The only property is the background color of a primary CTA in the frozen five-page bundle. The first comparable cohort is Cart and Checkout in the resting, default-cart state, compared separately at 1280×800 and 320×640. The other pages enter this MVP only after their comparable role and state are specified. No optimization runs.

## Capture and observation

A **capture** is one immutable record for one page navigation, state, render mode and exact viewport. A **capture set** declares all expected slots for one revision and bundle so a missing slot is distinguishable from a match. Slots are keyed by page, state, viewport and render mode. Each capture gets a new `captureId` even when its inputs repeat. An **observation** records a CTA under that capture. Ownership is anchored to the existing project and locked revision. The flattened API view includes the capture fields in each observation, or returns them once in an envelope that the observation references by ID.

| Field | Contract |
| --- | --- |
| `contractVersion`, `projectId`, `revisionId`, `captureSetId`, `captureId`, `observationId` | Required. Use existing project/revision ownership and authorization. Generate full-entropy capture and set IDs. Derive the observation ID from a canonical encoding of capture ID, element key and property, with collision checks. An unavailable slot may use a reserved unresolved-element key. |
| `pageId`, `route`, `url` | Revision-owned page ID, canonical project route, and actual final rendered URL. Verify the known route and origin against the requested slot. Store localhost origin for traceability. Exclude its ephemeral port from element identity. |
| `stateId`, `stateDefinition`, `stateFingerprint` | Versioned named setup, expected condition and verification of the actual state. For the initial cohort, set the default fixture cart using `?reset=1&seed=default` during setup. Verify the fixture version and one `lc-mug-01` in Ochre Ash, empty `promoCode`, `shippingMethod: standard`, and null `lastOrderId`. Require a resting page without pointer hover or focus on the CTA. Use a fresh context and an explicit reset before measurement. Check the fixture API before and after capture. Hash the canonical verified state projection. |
| `renderMode`, `sourceContentSha256`, `bundleSha256` | `frozen_original_http` serves verified static bytes unchanged. `sandbox_snippet` is separate diagnostic provenance and cannot enter this comparison. A future builder-backed route requires its own mode and served-body hash. Source hash identifies original page bytes. Record served document hash separately if wrapping changes bytes, plus wrapper version and dependencies. |
| `viewport`, `renderEnvironment`, `capturedAt` | Exact CSS pixel width and height, device scale factor, browser name/version and context settings such as light color scheme and reduced motion. UTC timestamp for the paired observation. Set and verify viewport. Use a consistent engine and configuration across comparison slots. |
| `element` | Stable key, selector, browser-derived accessible name and bounding box in viewport-relative CSS pixels after settling. Scope a fixture element key by revision page and an explicit canonical element identifier. Prefer verified unique IDs. Keep selector and name as evidence, with uniqueness and role checks at capture. If stable identity cannot be established, mark unavailable. |
| `ctaRole`, `classification` | `primary_cta` plus a semantic cohort, classification method/version, and evidence for why the CTA is primary and comparable. The approved comparison cohort `checkout_progression` uses Cart's progression link and Checkout's reservation button. Record their distinct browser roles `link` and `button` and workflow actions `navigate_to_checkout` and `submit_test_reservation`. Use the versioned page/state mapping verified in [the frozen benchmark review](frozen-benchmark-verification.md). Confirm exact role, accessible name, unique selector and action binding against the verified page on every capture. Comparability alone imposes no shared color policy. Shared classes, labels or colors alone are insufficient. Ambiguous candidates return `needs_review`. |
| `color` | CSS property `background-color`, exact computed string and normalized opaque sRGB `#RRGGBB`. Convert losslessly to 8-bit channels for supported RGB forms. Compare normalized values by exact equality. Record the raw string even for unsupported values when available. Flag transparency, non-opaque compositing, gradients/images, overlays or filters that invalidate a flat-fill claim. Do not infer from the screenshot or composite a substitute color. |
| `artifact` | Immutable artifact ID, capture ID, scoped retrieval reference, MIME type, byte length, SHA-256 of the exact bytes, dimensions and clip if applicable. M1 baseline uses a viewport PNG with a visible CTA and box. Store bytes outside project JSON. Optional crops must reference the original capture and carry their own digest and clip. |
| `evaluationStatus`, `reason` | `verified`, `needs_review` or `not_evaluated` describe observation completeness. Verified requires all fields and matching evidence. Unavailable fields use null, with required machine-readable reason code and human-readable detail for any other status. Use `ambiguous_primary_cta`, `element_unavailable`, `unsupported_background`, `state_unverified`, `capture_unstable`, `screenshot_missing`, `screenshot_size_limit_exceeded`, `artifact_integrity_mismatch` or `capture_identity_mismatch`. Never empty-fill or manufacture evidence. |

## Same-render evidence

Require `PROOFUI_FROZEN_FIXTURE_DIR` and apply the [frozen-input gate](frozen-benchmark-verification.md) before starting the benchmark. Use a dedicated Playwright page with the exact approved settings and a content allowlist. Match the response bytes to the revision and manifest before measuring. Set the declared state, confirm readiness including fonts and layout, position the CTA deterministically, and confirm its viewport visibility. Capture from the same page and navigation as the DOM/CSS sample. Take DOM snapshots immediately before and after the PNG. Confirm stable route, navigation, state, viewport, DOM node identity, bounds and computed fill, with no intervening navigation or evidence-changing mutation. Bound the settle interval; otherwise mark the attempt unverified. Keep screenshot options from changing style after sampling. Screenshots corroborate context and identity. Computed styles supply the normalized value.

The server validates the whole join on project, locked revision, capture set, capture ID, page, state, viewport, render mode, source hash, and artifact receipt. Enforce one observation per element/property per slot. Missing, stale, corrupt or mismatched material remains unavailable. Compare within one explicit capture set and viewport cohort only. An older capture or decision can be shown as history, with its exact revision and render mode. A change of revision, input, state, viewport, render environment, classifier or extractor requires a new comparable set.

Store immutable files locally under a capture-owned namespace such as `<intent-artifact-root>/<projectId>/<revisionId>/<captureId>/<artifactId>.png`, outside the source tree, public assets and project JSON. Use a configurable root and server-issued opaque IDs. Clients receive scoped read handles. Validate path containment and ownership. Never overwrite an artifact. Verify bytes before publishing references, serve through authorization and verify integrity on read.

Propose `PROOFUI_INTENT_MAX_SCREENSHOT_BYTES=5000000` by default (5 MB decimal per PNG, including optional crops). Require a positive integer. Enforce the limit before publication. An oversize screenshot returns `not_evaluated` with `screenshot_size_limit_exceeded`. Preserve diagnostic measurements where available and do not publish a truncated or recompressed replacement as the original.

Publish an immutable receipt atomically after its blobs are durable. Retain historical captures independently of ordinary page-audit evidence. Do not automatically delete published artifacts, including any approved or referenced evidence. Only unpublished staging files from failed attempts are eligible for automatic cleanup. Defer deletion of published evidence pending an explicit dependency-aware retention decision. A partial or failed set records unavailable slots and preserves existing observations.

## Observed, inferred and approved

- **Observed** is the deterministic capture and measurement. An exact equality or difference is descriptive. Evidence validity is separate from policy evaluation.
- **Inferred** is a candidate interpretation tied to specific observation IDs and a method/version. A pattern or isolated difference can prompt review. A proposed token has no force and earns no defect status.
- **Approved** is an immutable version of designer policy with explicit rule ID, applicable revision IDs, cohort/property, target color, applicable page/element/state/viewport scope, evidence references, approver and timestamp. Policy versions and exception decisions remain queryable by exact version. Reapproval creates a new version. Keep `constraintsOptimization: false`.

Designer actions are **Standardize** (approve a documented target on a scoped rule), **Approve scoped exception** (allow a specific normalized color), and **Keep pending review** (retain advisory status without approval). An exception includes its own ID, rule ID, policy version, allowed color, page and explicit element key or role scope, state and viewport scope, rationale, approver, approval time, and exact revision applicability. Omission means no implicit wildcard; broader scope requires an explicit `all` within the reviewed rule scope. Reject conflicting active exceptions and require exact scope match. Approval writes policy history only and never edits webpage HTML or CSS.

Comparison outputs use `not_evaluated` for incomplete or incompatible evidence, `equal` for an observed match without a policy, `difference_needs_review` for an unapproved difference, and `conforms`, `approved_exception` or `policy_violation` only under an applicable approved rule. A same-color pair can still violate an approved target. No comparison is a WCAG result. Carry the exact capture and policy version in the output.

## Proposed API expectations

Use a separate intent namespace under project ownership. Routes below are proposed names for coordination, with existing audit routes unchanged.

| Operation | Semantics |
| --- | --- |
| `POST /api/projects/{projectId}/intent/capture-sets` | Pin `revisionId`, explicit pages, states, viewports, render mode and idempotency key. Verify frozen inputs before scheduling capture. Return `202` and capture-set/status references for accepted work. Return `503` with `frozen_fixture_unavailable` or `frozen_fixture_integrity_mismatch` if the required fixture gate fails. Replays of same scope return existing identity; incompatible reuse or revision conflicts return `409`. |
| `GET /api/projects/{projectId}/intent/capture-sets/{captureSetId}` | Identity, lifecycle, slots, observations and unavailable reasons. Return linked scoped artifact references. Consumers bind to explicit IDs and ignore responses from superseded selections. |
| `GET /api/projects/{projectId}/intent/evaluations?captureSetId=…&policyVersion=…` | Explicit capture-set and optional policy evaluation. Include input identities, scope, per-slot status and comparison outcomes. Omitted policy version requests observed/advisory results only. Never resolve historical requests through a mutable latest pointer. |
| `POST /api/projects/{projectId}/intent/policy-decisions` | Authenticated designer decision with capture evidence references, expected prior policy version, explicit scope and rationale. Return version and approval metadata if approved. Reject conflicting or stale versions with `409`. |

Contract version is explicit in JSON. Use scoped `404` for unknown or unowned references, validation errors for malformed inputs, explicit unavailable reasons for measured gaps, and server-assigned ownership and approval identity. Gemini can build the UI against these shapes after review and should show observed, inferred and approved results separately.

### Illustrative JSON only

The IDs, colors, artifacts and digests below are fabricated examples. They are not measurements from Cart or Checkout.

```json
{
  "contractVersion": "proofui.cta-intent/1.0.0",
  "projectId": "prj_example", "revisionId": "rev_example",
  "captureSetId": "set_example", "captureId": "cap_example", "observationId": "obs_example",
  "pageId": "page_example", "route": "/example.html", "url": "http://127.0.0.1:9000/example.html",
  "stateId": "state_cart_default_v1",
  "stateDefinition": {"seed":"default","fixtureVersion":"1.0.0","items":[{"sku":"lc-mug-01","glaze":"Ochre Ash","quantity":1}],"promoCode":"","shippingMethod":"standard","lastOrderId":null,"interaction":"resting"},
  "stateFingerprint": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "renderMode": "frozen_original_http",
  "bundleSha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "sourceContentSha256": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
  "viewport": {"width":1280,"height":800,"deviceScaleFactor":1},
  "renderEnvironment": {"browser":"chromium","version":"example","colorScheme":"light","reducedMotion":"reduce"},
  "element": {"key":"page_example:continue","selector":"#continue","accessibleName":"Continue","bounds":{"x":880,"y":520,"width":240,"height":48}},
  "ctaRole":"primary_cta",
  "classification":{"cohort":"checkout_progression","method":"fixture_mapping","version":1,"browserRole":"link","workflowAction":"navigate_to_checkout","basis":"Unique visible workflow progression control for the declared slot"},
  "color":{"property":"background-color","computed":"rgb(49, 92, 143)","normalized":"#315C8F"},
  "artifact":{"id":"art_example","captureId":"cap_example","href":"/api/projects/prj_example/intent/artifacts/art_example","mimeType":"image/png","byteLength":12345,"width":1280,"height":800,"sha256":"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"},
  "capturedAt":"2026-12-21T08:00:00Z","evaluationStatus":"verified","reason":null
}
```
