# Phase 2.1 integration acceptance report

**Decision: GO to plan Phase 3.** Phase 2.1 acceptance passed on `76b46ec`. The local `semester2/integration` branch was fast-forwarded from `1f60541` to that exact tested code commit on 18 December 2026. Phase 3 implementation was not started.

## Final verification

The controlled run on `76b46ec` completed on 18 December 2026 (production build `IIUTyOs62M6ULJXNLZm1F`). All eight stages exited successfully; no retries or diagnostic reruns were needed.

| Check | Result |
| --- | --- |
| Install, typecheck, production build | Passed. |
| Lint | Passed; four inherited warnings and the existing deprecation notice. |
| Harness interruption and live cleanup | Both passed; no drain or teardown errors. |
| Serial Vitest | 47 files; 394 reported passes. One optional Studio real-session test returned early because its local fixture was absent. |
| Isolated Chromium Playwright | **55/55 passed** on the first run, with zero retries. This includes all eight new HIGH-02 committed-selection regressions. |
| Previously intermittent dropped-submission recovery | Passed on the first run, without changing assertions or deadlines. This result does not establish that the historical timeout can never recur. |
| Frozen five-page benchmark | Passed restart recovery, cancellation retention, and evidence provenance checks. |

## Historical baseline

The earlier `1f60541` run was **NO-GO**: Playwright passed 46/47; the dropped-submission case timed out then passed on an unchanged isolated rerun. A separate controlled probe showed that a delayed submission and a failed switch could leave Project Map, URL, and session storage disagreeing about the selected job. The final run above supersedes that readiness decision, not the historical result.

The final patch changes four frontend/session and regression-test files. Backend code, metric definitions, and frozen fixtures are unchanged. Browser regressions cover success/failure orderings, reload, polling after a failed switch, and lost submission replies.

## Frozen benchmark evidence

- All five pages completed after a mid-run restart; the first completed checkpoint was unchanged.
- Verified **180 distinct evidence records**, 36 metrics per page, with matching project, job, revision, and checkpoint attribution across stored results and the project graph.
- Cancelling the second job preserved 144 prior records for four unfinished pages; after a further restart all 180 archived records from the first job remained readable.
- Expected fixture findings were retained, including mobile reflow and measured text-spacing failures. Passing the benchmark means these findings were recorded correctly, not that every page passed every metric.

## Scope limits

The optional Studio fixture was not exercised by Vitest. Synthetic dense-graph checks are not an end-to-end throughput benchmark. Multi-server operation, storage scalability, and corrupt snapshot isolation are outside this acceptance scope. A docs-only commit may follow the tested code commit; no extra test run is claimed for the report.
