# Phase 2.1 final integration and verification

**Branch** `semester2/integration`

**Decision** Ready for independent Phase 2.1 review. Phase 3 remains NO-GO pending that review and explicit approval.

## Merge

The backend and frontend histories merged without conflicts. The integration commit has backend `8cb89e7` as its first parent and frontend `bf7d28e` as its second parent. The merged history includes H1/H2 at `32f9262`, H3 at `507df4d`, and Gemini Track A at `fb882e2`. The original frontend worktree stayed on `bf7d28e`.

The Project Map shows a short worker status alongside audit progress. Active jobs use the health and stall fields from their existing job poll. Idle workspaces check the small worker endpoint once every 10 seconds. The Developer Drawer shows reason codes, heartbeat and probe timestamps, page IDs, and the suggested poll delay. The UI keeps cancellation and selection available while a diagnostic is present. Optional health fields can be absent without affecting job tracking. The [H3 and worker availability API contract](../SPRINT_2_P0_BACKEND_API.md) remains additive.

The integration also keeps one poll in flight during visibility changes and honors the worker's slower poll interval when a problem is reported. Browser screenshots use Playwright's per-test output directory.

## Isolated verification

Tests ran from a fresh source copy with a fresh application data directory and the existing installed dependencies. The production test server listened on `127.0.0.1:3169`. The frozen recovery run used a separate server and store at `127.0.0.1:3170`. An unrelated listener on port 3123 remained running. Both test suites used the isolated origin.

| Check | Result |
| --- | --- |
| Production build and typecheck | Passed |
| Lint | Passed with the four existing warnings in AuditInput, StudioCanvas, VisualCanvasOverlay and PilotMetricsFixture |
| Vitest | 44 files, 372 reported passes |
| Playwright | 39 Chromium tests passed in 1.8 minutes |
| Dense graph keyboard follow-up | Both 20 and 50 page browser cases passed with added disclosure checks |
| Frozen five-page recovery | 5 of 5 pages completed, 180 unique evidence records |

The optional real-session Studio color-extractor check returned early because the local session JSON was absent. Vitest counted that case as passing. All other Vitest checks ran. Playwright reported zero skips and no retries.

No cold-start timeouts occurred. Next reported ready in 343 ms on the test server. The frozen harness observed worker readiness at 1.704 seconds on cold start and 1.777 seconds after restart, within its 15-second readiness limit. Browser tests used a 90-second test budget, with up to 65 seconds for the five-page audit. These timings describe this run.

### Reliability cases

- **H1 and H2.** Backend regressions covered HTTP 404, failed Chromium launch, missing and partial measurements, and retained observed violations. The browser verified unevaluated checks, mobile and mixed viewport evidence, and persistence across reload.
- **H3 and Track B.** Two tabs received the expected competing-job conflict and tracked the accepted job. Cancellation and a fresh retry preserved job identity. Archived, current, and retained results remained attributable to the correct job. Reload restored each tab's selection, a foreign job link fell back to a valid local job, and a lost submit response reconciled without a duplicate submission.
- **Track A.** Reducer and browser checks covered stale progress and terminal state, workspace request recovery, error clearing, and compact active polling without repeated full snapshots. The graph and list rendered at 20 and 50 synthetic pages, with 50,000 edges in the 50-page case. Keyboard disclosure exposed internal, missing, external and self links. Document overflow checks passed at 320 px and 390 px.
- **Worker availability.** Backend tests covered disabled and starting states, an unreachable sandbox, unexpected probe responses, stale heartbeat, a long-running page, cancellation while unavailable and recovery of the queued job. The browser confirmed the advisory status and the confinement of technical details to the Developer Drawer. The status cleared after the job completed.
- **Semester 1 workflows.** The full Chromium run covered review decisions and reload, export, rule checks and pilot metrics. The missing-pilot-fixture navigation test used the isolated origin.

### Frozen fixture evidence

All five page hashes matched the freeze manifest. Bundle hash `5308720da5104c3eae2002ab90286e216c851e4e0e86e4c8b7b9ad02695f07de`.

Two concurrent submissions produced one accepted job and one conflict. An idempotent replay returned the accepted job. The test then stopped the worker process while page two was running. After restart, attempts were `[1, 2, 1, 1, 1]`. The first checkpoint was unchanged and the remaining pages completed. Each page had 36 distinct metric records with matching coverage, outcomes, viewport measurements and checkpoint provenance. The index reflow failure was recorded at **320×640**.

The test cancelled a second run while its first page was in flight. That page committed new evidence. The four cancelled pages retained **144** prior records, and their results URLs for the cancelled run returned 404. The original checkpoint stayed readable.

## Remaining verification limits

- Job admission and worker health are verified for the documented single-server deployment. A stall warning does not enforce a job timeout or imply that a running page failed.
- The dense browser graph was synthetic. It verifies the list, graph and disclosure behavior at that size. Actual 50-page audit throughput, memory and storage growth across repeat jobs remain unmeasured.
- Existing whole-snapshot persistence and historical retention are still in use. The broader checkpoint and imported-content integrity work identified in the prior review remains separate from worker availability.
- Older evidence without job or viewport provenance remains qualified in the inspector. A new audit creates attributable evidence.
- Verification covered the repository's configured Chromium project and the frozen fixture. External browser engines, expert audit validation and Phase 3 features are outside this run.

The local verification logs, browser outputs and frozen recovery report are under `/private/tmp/proofui-phase21-final.NoiSkl/verification`. These are temporary local artifacts.
