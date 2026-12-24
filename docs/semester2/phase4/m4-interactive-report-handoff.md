# Phase 4 / M4 Interactive Evaluation Report handoff

Ready for owner review.

| Workspace | Value |
| --- | --- |
| Branch | `phase4/m4-interactive-report` |
| Worktree | `/private/tmp/proofui-phase4-m4` |
| Accepted Semester 2 integration | `5a2e8e1b734032b6c92560bc3507ffeba476146a` |
| M4 base | `0cdcdaa55d2918ee3c8f2fb99e3795ea60007129` |
| Final verified implementation commit | `1e1d938d84304e3e9ef2d9c8ac576824e0d7ca84` |

The following documentation commit records the verified implementation hash. The new worktree was clean at creation, and Git ancestry checks confirmed that the base contains `5a2e8e1`, `4d4e7f9`, `e4ae530`, `400282d` and `776c10a`.

## Designer workflow

Open **Project Map → Journey → Open Journey Report** for the selected project and revision. The report can also be opened directly at `/report`. Select an existing run and viewport or choose **Run Checkout Journey** to create a new run. The launch requests both benchmark viewports and screenshot capture. Its click budget starts with the approved manifest default and can be edited before launch. The runner stops on Simulated Checkout before form submission, reservation or payment.

A launch refreshes the run list when execution finishes. The designer chooses which run and viewport to pin. **View pinned journey evidence** jumps to the report section. Its JSON and Markdown buttons serialize the loaded report object. Refreshing deliberately recompiles the selected evidence. Reloading restores the URL selection.

## Focused handoff review

Reviewed the [M0–M1 journey contract](m0-m1-journey-contract.md), [M1 report](m1-journey-runner-report.md), [M2 metric contract](m2-decision-complexity-contract.md), [M2 report](m2-interaction-metrics-report.md), M3 commit `0cdcdaa` and its dashboard tests, and the [Phase 3 report contract](../phase3/m5-evaluation-report-contract.md) and [handoff](../phase3/m5-evaluation-report-handoff.md).

- **Ownership and scope.** Read the receipt through the existing journey store. Scope checks bind project, revision, run, manifest, viewport, step and pre-action state. The report verifies the viewport even when both prescribed viewports are supported by the runner.
- **Metrics and historical receipts.** The report projects the accepted click, duration and Hick-proxy measurements. The M1 read projection retains action and screenshot evidence and flags decision evidence as historical and unavailable.
- **Screenshot integrity.** The journey store verifies byte length, digest and PNG dimensions. The report links the initial or immediately preceding captured state as the before reference when its pathname and fingerprint match. It verifies the after reference against the recorded step and state. Broken or unbound references carry explicit unavailable reasons.
- **Gate.** No blocking defect was identified in the scoped review. Inherited limitations are recorded below.

## Implementation and changed files

| Area | Files and behavior |
| --- | --- |
| Report route and state | `src/app/report/page.tsx`, `src/components/report/EvaluationReportSession.tsx`, `src/lib/evaluation-report/{api,state}.ts` persist `journeyRun` and `viewport`, bind the response to the request and suppress stale responses. |
| Report API and projection | `src/lib/project/report/{api,builder,contract,journey,journey-contract}.ts` add an optional `userJourneys.interactive` section derived from the scoped, inspected receipt. `src/lib/project/journey/api.ts` exposes the existing artifact URL and decision-summary helpers for reuse. |
| Preview and exports | `src/components/report/{EvaluationReportView,InteractiveJourneySection}.tsx`, `evaluation-report.module.css` and `src/lib/project/report/{journey-presentation,markdown}.ts` present the same fields and designer interpretation. `src/lib/report/download.ts` also serves the existing `src/components/intent/EvaluationReportDialog.tsx` download workflow. |
| Execution | `src/components/project-map/JourneyInspectorPanel.tsx` links to the report. `src/components/report/JourneyReportControls.tsx` and `src/lib/project-map/journey-api.ts` submit the approved request, reuse the idempotency key on a same-input retry and show loading, conflict and fixture errors. |
| Acceptance | `src/lib/project/report/__tests__/interactive-journey.test.ts` and `tests/interactive-journey-report.spec.ts` add scoped API, integrity, compatibility and browser coverage. |

`GET /api/projects/{projectId}/report` accepts `revisionId`, `journeyRunId` and `viewport` together for interactive evidence. A missing pair or unsupported viewport returns `400`, a wrong current revision returns `409`, and a missing scoped receipt or an absent viewport returns `404`. Receipt ownership and provenance errors return `422`. Existing Phase 3 selectors and formats remain available. Direct API-format requests compile on demand. The browser download buttons export the already loaded snapshot.

The report preserves separate activity, goal, click-budget, artifact and measurement outcomes. Scripted duration measures automation. The Hick-inspired proxy describes eligible choices in the declared scope and carries no human time, cognitive-load, WCAG or legacy audit-score inference. The designer interpretation appears apart from the observations.

## Verification

| Check | Result |
| --- | --- |
| TypeScript, lint and production build | Passed. Lint reported four inherited warnings and the Next lint deprecation. |
| Canonical isolated serial Vitest | Passed, 27 tests in 5 files. The final presentation change also passed all 10 report tests in a focused rerun. |
| Canonical isolated Chromium | Passed, 5 scenarios on the final build. See the retained logs for the final and earlier focused passes. |
| Zero-mock production smoke | Passed. Used the original frozen benchmark and real Chromium journey runner. |
| Fixture and workspace integrity | Passed. Original frozen files, freeze manifest, ground truth and candidate-tracked manifest have identical before and after SHA-256. The source checkout status also matches its baseline. |

| Acceptance scenario | Evidence |
| --- | --- |
| 1–2. Both viewports, three intentional clicks and independent decision measurements | Zero-mock smoke compares each pinned model with its separately retrieved M2 evaluation and recorded decision-point IDs. |
| 3–4. Failed or incomplete run, zero choices and unavailable measurements | Real two-click-budget follow-up, incomplete projection, and the M2 zero-choice and ambiguous-scope regressions. |
| 5. Historical M1 receipt | Test-only M1-format receipt in disposable storage retains action traces and screenshot references, has zero evaluated decision points and stays byte-identical. |
| 6. Screenshot missing or corrupt | Both failure reasons surface in the report. Their URLs are suppressed, and the affected PNGs are restored after disposable-store fault injection. |
| 7. Scope mismatch | Report API and projection reject cross-project, revision, run and viewport cases, including a supported viewport absent from the pinned run. |
| 8. Historical selection and reload | The original run and mobile viewport survive the launch of a newer run and a reload. |
| 9. Preview and exports | JSON deep-equals the preview response. Markdown retains the same snapshot timestamp, scope, measurements and screenshot references. Download clicks issue no report request. |
| 10. Phase 3 compatibility | Existing report API, selection, policy, artifact and mobile scenarios passed. |
| 11–12. Export hygiene and source integrity | Export checks cover local paths, runtime origins, credentials, idempotency keys and base64 PNGs. Stored project data and the original journey receipt and PNGs hash identically before and after the report workflow. |
| 13. Explicit execution | The smoke observes exactly two explicit journey POSTs and zero other browser mutations. A separate browser test covers conflict and unavailable-fixture messages and same-key retry. The existing API suite covers admission, replay and concurrency. |

## Live frozen benchmark

| Provenance | Verified value |
| --- | --- |
| Project | `prj_32f1c220-08ff-44fa-a3b8-267014ab14f0` |
| Revision | `rev_4cd680eb-18b8-4b89-aa09-5756ebb06560` |
| Completed run | `jrun_2488ce5c-f167-41e8-8400-39cdb5b4fc8e` |
| Bundle SHA-256 | `5308720da5104c3eae2002ab90286e216c851e4e0e86e4c8b7b9ad02695f07de` |

| Viewport | Scripted completion | Intentional clicks | Attempted / completed / unsuccessful | Scripted duration | Decision coverage | Peak |
| --- | --- | ---: | --- | ---: | --- | --- |
| `1280x800@1` | Completed | 3 | 3 / 3 / 0 | 672.27 ms | 3 / 3 | Step 1, n = 6, D = 2.8074 |
| `320x640@1` | Completed | 3 | 3 / 3 / 0 | 421.81 ms | 3 / 3 | Step 1, n = 6, D = 2.8074 |

At both viewports, the scoped choices were 6 at Add to Cart, 1 at View Cart and 2 at Proceed to Checkout. The non-payment guard was verified, and the runner recorded zero blocked mutation attempts. Verified after-screenshot bytes matched their digests. The follow-up run `jrun_0b6eec65-1708-4e1c-8d84-b3da5308f4ca` reached the goal in three clicks and had a failed scripted outcome because its configured target was two clicks.

## Evidence locations and protected scope

Local evidence is under `/private/tmp/proofui-phase4-m4-verification`. The `evidence/` directory contains `report-desktop.png`, `report-mobile.png`, both pairs of preview-matched JSON/Markdown downloads, `journey-evaluation.json` and `over-budget-report.json`. The verification directory also contains build, lint, typecheck and test logs, scenario manifests and fixture SHA-256 lists. The isolated harness collected the artifacts before removing the disposable server and project storage. Screenshot URLs in the archived downloads identify artifacts in that run's original server scope.

The milestone diff preserves benchmark bytes, the legacy 36-metric audit engine, Phase 3 CTA and policy semantics, and accepted M1/M2 runner and metric logic. The policy-write environment gate retained its disabled default. The only Project Map UI change is the Journey inspector report link. The branch stays local and isolated.

## Deferred backlog and M5 dependencies

- The existing report reads the project's current locked revision and supports historical runs retained for that revision. Cross-revision archives, standalone snapshot persistence and durable portable screenshot bundles remain deferred.
- Checkout uses the existing frozen-benchmark definition and process-local admission guard. The run list is unpaginated. Admission and screenshot storage retain the trusted local workspace assumptions.
- The choice proxy uses the declared DOM scope and the M2 eligibility and deduplication rules. Grouping, salience and observed human behavior require separate study.
- For M5, use the approved exact candidate, a locked dependency install, Chromium, the original five HTML files matching the tracked manifest, `PROOFUI_FROZEN_FIXTURE_DIR`, and the canonical isolation harness. M5 owns the full regression and final acceptance decision after owner approval.
