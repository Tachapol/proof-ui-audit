# Phase 2.1 final integration and verification

**Branch** `semester2/integration`

**Decision** Ready for independent Phase 2.1 re-review. Phase 3 remains NO-GO pending that review and explicit approval.

## Merge

Both remediation commits share exact parent `e79703a` and merged into `semester2/integration` cleanly with zero file overlap or merge conflicts:

- **H1 text-spacing DOM node identity (`1c1b1d0`)** — merged at `72f8a44` (`src/lib/audit/browser.ts`, `src/lib/project/backend/__tests__/text-spacing-identity.test.ts`).
- **Frontend H3/M1/M2 checkpoint binding and sequencing (`a131484`)** — merged at `1851791` (`src/components/project-map/PageInspectorPanel.tsx`, `src/components/project-map/ProjectMapSession.tsx`, `src/lib/project-map/session-state.ts`, `src/lib/project-map/__tests__/h3-m1-m2-blockers.test.ts`, `tests/project-map.spec.ts`).
- **Preserved baseline (`e79703a`)** — retains H1/H2 (`32f9262`), H3 (`507df4d`), Codex M5 worker availability (`8cb89e7`), Gemini Track A (`fb882e2`), and Track B (`bf7d28e`).

The diff from `e79703a` through `1851791` is limited strictly to those 7 files across the two verified remediation commits.

## Isolated verification

Checks ran against the merged `semester2/integration` build (`npm run build`) with an isolated `PROOFUI_PROJECT_DATA_DIR` and isolated production servers on `127.0.0.1:3169` (Vitest and Playwright) and `127.0.0.1:3170` (frozen fixture harness). No changes were made to `main`, `playwright.config.ts`, or test files, and the unrelated listener on port `3123` remained untouched.

| Check | Result |
| --- | --- |
| Typecheck (`npm run typecheck`) | Passed (0 errors) |
| Lint (`npm run lint`) | Passed (0 errors, 4 pre-existing unrelated warnings in `AuditInput`, `StudioCanvas`, `VisualCanvasOverlay`, `PilotMetricsFixture`) |
| Production build (`npm run build`) | Passed (23 static/dynamic routes compiled) |
| Vitest (`--no-file-parallelism`) | 46 files, 386 tests passed in 127.74s (`src/lib/project/backend/__tests__/text-spacing-identity.test.ts`: 9, `src/lib/project-map/__tests__/h3-m1-m2-blockers.test.ts`: 5, `src/lib/project/backend/__tests__/api.test.ts`: 19, `src/lib/project-map/__tests__/track-a-reliability.test.ts`: 6, `src/lib/project-map/__tests__/track-b-integration.test.ts`: 7) |
| Playwright E2E (baseline & blocker coverage) | All 30 Semester 1 tests (`#1`–`#15`, `#30`–`#44`) passed 30/30 across three consecutive full runs (`task-6871`, `task-6937`, `task-6967`). All 5 H3/M1 & H3/M2 blocker tests (`#25`–`#29`) passed 5/5 across all three full runs. Run 2 (`task-6937`) passed 43/44 (`13.3m`), with Test `#19` hitting the 90s default timeout; targeted rerun (`task-6927`) of `#19`, `#21`, `#24` passed 3/3 (`1.3m`, `5.8s`, `10.3s`). |
| Playwright E2E (focused `tests/project-map.spec.ts` `--timeout=180000`) | 10 passed, 4 timed out under host load (~11 load avg): `#1` & `#9` hit Playwright's 5s default `expect` timeout during `Loading Project Map workspace` after `page.reload()`, and `#2` & `#12` hit the hardcoded 65s audit-completion wait while actively running. Test `#4` (earlier `#19`) passed (`1.2m`). Zero functional or logic assertion failures. |
| Frozen five-page recovery & integrity | 5 of 5 pages completed, 180 unique evidence records, post-restart recovery and archived checkpoint provenance verified |

Notes on test execution conditions:
- Default parallel `npm run test` timed out on 5 files (15 tests, plus 2 `@vite/env` SSR fetch timeouts and a `419.88ms` vs `250ms` timing spike in `track-a-reliability.test.ts`) due to simultaneous headless Chromium launches and Vite SSR worker contention; serializing file execution with `--no-file-parallelism` resolved all contention cleanly (46/46 files, 386/386 tests passed).
- `src/lib/studio/__tests__/color-extractor.test.ts` test #4 printed `Real session file not present, skipping real fixture test` and returned early (counted as passing by Vitest).

### Re-verification of the three reported blockers

- **Blocker 1 — H1 Text-Spacing DOM Node Identity (`1c1b1d0`)**:
  - `src/lib/project/backend/__tests__/text-spacing-identity.test.ts` passed **9/9** in Chromium (`1280×800` and `320×640`): independent target tracking with no IDs, duplicate IDs, and reordered nodes; refusal to certify a pass (`not_evaluated`) when any target is removed, replaced by an identical clone, or duplicated during override; preserving localized desktop passes and measured failures under shared IDs; retaining clean ID selectors on genuine passes.
- **Blocker 2 — Frontend H3/M1 Strict Checkpoint Evidence Binding (`a131484`)**:
  - `src/lib/project-map/__tests__/h3-m1-m2-blockers.test.ts` and `tests/project-map.spec.ts` verified `matchesAuditCheckpoint` / `bindEvidenceRecordsToCheckpoint` across `PageInspectorPanel`, refusing to relabel stale `job1` evidence under newer `job2` checkpoint metadata, fetching the matching immutable checkpoint, and rendering a recoverable unavailable state when a checkpoint fetch fails.
- **Blocker 3 — Frontend H3/M2 Authoritative Sequencing, Poll Resume & Idempotent Submit Recovery (`a131484`)**:
  - Reducer tests (**5/5**) and browser blocker tests (**5/5** across all three full runs) verified: latest valid job selection wins across overlapping `SELECT_JOB_*` switches, delayed workspace refreshes cannot clobber newer selections, `SELECT_JOB_FAILED` restores polling immediately via `pollResumeNonce`, and revision-scoped idempotency-key recovery restores accepted jobs after dropped submit responses without duplicate job creation even when a prior job was already selected.

### Frozen fixture evidence

All five page hashes, byte sizes, `groundTruthSha256` (`e8fe6325987070e1d32624f07a559682d3c7f9b9cf412730a882db8c4d59c836`), and bundle hash (`5308720da5104c3eae2002ab90286e216c851e4e0e86e4c8b7b9ad02695f07de`) matched `/Users/mysteriouz/Projects/proof-ui-audit/artifacts/fixtures/ecommerce-bench-v1/fixture-freeze.json`.

- **Readiness timings**: Cold start Next ready in `1620 ms`, worker ready in `7827 ms`; post-interrupt restart Next ready in `1105 ms`, worker ready in `4143 ms`; post-archive restart Next ready in `1313 ms`, worker ready in `11570 ms` (all within 15s readiness window).
- **Admission & idempotency**: Concurrent `POST /api/projects/{projectId}/jobs` submissions produced one `202` (`job_456c6f90-ad1d-4146-9af3-db28c523694e`) and one `409 active_job_conflict` with matching `activeJobId` and `Location`; replaying the accepted idempotency key returned `200` with the same job ID.
- **Mid-run restart & evidence integrity**: After `SIGTERM` stop while page 2 was `running` and restart on the same data directory, all `5/5` pages reached `completed` with attempts `[1, 2, 1, 1, 1]` and an unchanged page 1 checkpoint. Project snapshot and per-job checkpoints yielded **180 unique evidence records** (`36` distinct metrics per page) with exact `auditCheckpoint` provenance matching `latestAuditCheckpoint`. `reflow` failed as expected at **320×640** on `index.html`; `text-spacing` measured `completed/fail` at both `1280×800` and `320×640` on `product-detail.html` and `notApplicable` (`skipped`) on the remaining 4 pages.
- **Cancellation & archived checkpoint retention**: A second audit (`job_a08d1070-fce0-4ccf-bc88-0d7bcfc07f65`) was cancelled while page 1 was in flight: `1` page committed under `job2`, while the `4` cancelled pages retained **144** prior `job1` evidence records and returned `404` on `job2` `resultsUrl`. After restarting the server again, all 5 archived `job1` checkpoints (**180** records) remained intact and readable via `/api/projects/{projectId}/jobs/{job1Id}/results/{pageId}`.

## Remaining verification limits

- **Playwright full-suite single-run timing sensitivity under host load**: Under elevated host load (`load averages: 11.14 9.17 9.61`), multi-page audit tests in `tests/project-map.spec.ts` occasionally exceed Playwright's 5s default `expect` timeout during workspace reloads (`GET /api/projects` reads and Zod-parses every stored project JSON snapshot in `PROOFUI_PROJECT_DATA_DIR`), exceed hardcoded 65s audit-completion assertions (`#17` / `#12`), or exceed the 90s default per-test timeout (`#19`, which runs 6 sequential Chromium audits + 2 reloads and took ~72–78s standalone). Every individual Playwright test has passed on the merged build, though not in a single unbroken 44/44 pass under current host load.
- **Vitest parallel browser contention**: Running `vitest run` without `--no-file-parallelism` spawns multiple Chromium-launching test files concurrently and hits local CPU/RPC worker timeouts on this host.
- **Optional Studio fixture**: `color-extractor.test.ts` test #4 returns early cleanly without the local Studio session JSON file.
- **Scope limits**: Job admission and worker health target the single-server local deployment; dense 20/50-page browser tests use synthetic graphs rather than full 50-page Chromium audit runs; whole-snapshot JSON storage remains unchanged; Semester 2 semantic/cross-page/Phase 3 features remain out of scope pending independent re-review.
