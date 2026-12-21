# Frozen benchmark verification

## Source and integrity

ProofUI baseline `43c95c0a8e86a81d24902d6975168a81be88a3da` was the tip of `semester2/integration` and includes `76b46ec`. The isolated branch `phase3/m02-evidence-contract` starts at that baseline.

The baseline tracks [the freeze manifest](../../../artifacts/fixtures/ecommerce-bench-v1/fixture-freeze.json). Its tree lacks the five HTML files, the builder, the runnable route and the separate ground truth. Original local inputs were found in the existing ProofUI checkout at `/Users/mysteriouz/Projects/proof-ui-audit/artifacts/fixtures/ecommerce-bench-v1`. The local manifest is byte-identical to the tracked manifest. The following digests were computed from original file bytes before opening Chromium.

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| index.html | 43,881 | `b5d9b8a3e780782be4a121f0446e53a9e68a4dbad56b7cf1e2137033b4bddffa` |
| products.html | 48,320 | `62a1435e0cf609b01d4926fb0e4733df7c4c303d110c29f9639bf0161c7cdbc0` |
| product-detail.html | 40,768 | `4d6c7daf338ed28b737fc8ab2fc720a55fa51250065db4574cf66d92f24d1e7f` |
| cart.html | 39,942 | `d4ec3f9f2120f15f7c59fd776ffe873e167eb133337c18d3317a566f468ef64b` |
| checkout.html | 41,644 | `28113eb5d921fde0c3dcd5b6aba7108c203389ef8e961cf321144ee66d3a2678` |

Bundle SHA-256 matched `5308720da5104c3eae2002ab90286e216c851e4e0e86e4c8b7b9ad02695f07de`. The canonical exporter hashes UTF-8 lines of `filename:sha256` in manifest order, joined by LF with no trailing LF. The separate local `docs/research/ecommerce-bench-ground-truth.json` matched `e8fe6325987070e1d32624f07a559682d3c7f9b9cf412730a882db8c4d59c836`.

Inspected the local canonical builder `src/fixtures/ecommerce-bench/builder.ts`, its data and state reset contract, `scripts/export-ecommerce-bench.ts`, the local runnable route `src/app/fixtures/ecommerce-bench/[[...slug]]/route.ts`, and `docs/research/ecommerce-bench-fixture.md`. The exporter renders `static-export` and writes the freeze files. The local Next route renders `runnable` from the builder, which emits the mode in the document. The builder and exporter were never executed. The fixture notes and ground truth describe seeded controls and differences. The Products label `DEF-XPAGE-01` covers attributes beyond the Cart and Checkout MVP and does not establish an approved CTA policy. No labels were changed.

## Required fixture configuration for M1

Set `PROOFUI_FROZEN_FIXTURE_DIR` to the absolute path of a directory containing the original five HTML files. For local development that can be the original bundle directory verified above. Use the manifest tracked by the candidate as the trust anchor, even when the configured directory also contains a manifest. No implicit fallback to a checkout, builder, mock, reconstructed HTML or sandbox snippet is permitted. A fresh checkout alone cannot supply the inputs.

Before starting the benchmark server or browser, verify that the configured path exists and every manifest page resolves to a readable regular file within it. Check the byte length and SHA-256 of each file and the bundle digest in manifest order. Fail the run with `frozen_fixture_unavailable` for missing configuration or inaccessible inputs, and `frozen_fixture_integrity_mismatch` for changed bytes or a digest mismatch. Name the affected input in diagnostics without exposing local paths in the API. Serve only the verified byte buffers, or an equivalent immutable verified copy, and verify the served response hash at capture. Ground truth stays separate and must pass its manifest digest before any label-based verification. This configuration is a documented requirement. No runtime config was added in M0.2.

## Runnable smoke test and CTA identity

Used existing Playwright Chromium `153.0.8010.12`. An ephemeral HTTP server on `127.0.0.1` served only the five verified in-memory byte buffers at `/fixtures/ecommerce-bench/*.html`. The browser blocked off-origin and non-GET requests. There was one fresh context per viewport, with device scale factor 1.

- **1280×800 and 320×640.** Each of the five pages returned HTTP 200, matched its response-body hash and title, exposed the fixture state API, and reported the requested inner dimensions.
- **Cart and Checkout.** Cart's `#cart-proceed-checkout` and Checkout's `#checkout-submit-btn` were each unique and visible at both dimensions. With `?reset=1&seed=default` on Cart, the navigation link reached Checkout and the full fixture state matched across navigation, including one `lc-mug-01`. The checkout button was inspected only.
- **Identity recheck during final review.** At both viewports, each selector matched a unique visible, enabled control with the following exact browser-accessible name and role. Cart links to `checkout.html`. Checkout is a `type="submit"` button owned by `#checkout-form` and was never clicked.

  | Frozen page | Unique selector | Browser role | Accessible name | Workflow action |
  | --- | --- | --- | --- | --- |
  | Cart | `#cart-proceed-checkout` | `link` | Proceed to Checkout | Navigate to Checkout |
  | Checkout | `#checkout-submit-btn` | `button` | Confirm Test Reservation (No Payment) | Submit the simulated reservation |

  Both may be compared in the `checkout_progression` primary CTA cohort, with their roles and actions intact. This review did not approve a shared color policy or measure color.
- **Safety and cleanup.** Zero non-GET or off-origin attempts were observed during the smoke. No fields were filled, forms submitted, reservations created or payments attempted. The browser and server closed.

The original files and separate ground truth were rehashed after the smoke with identical results. The smoke exercised the original static export as a runnable same-origin site. It did not execute the local builder-backed Next route or the ProofUI snippet sandbox. It produced no CTA color measurements, screenshot artifacts, policy decisions, performance benchmark, or application regression results. Selector presence is evidence of fixture reachability. Selection semantics and capture consistency remain M1 acceptance items.
