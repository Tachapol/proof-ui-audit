# Controlled integration verification

This Playwright harness was prepared on `phase2.1/verification-infrastructure` from `semester2/integration` at `47821c7`. It runs existing Chromium tests serially, with one production server and a fresh worker queue per scenario.

## Running a selected subset

Build from the exact candidate worktree before running the harness. Use the repository's locked dependencies and installed Playwright Chromium. Run on macOS or Linux with POSIX process groups and `ps`.

```sh
npm run build
node scripts/verify-isolated-playwright.mjs --check-cleanup \
  tests/project-map.spec.ts:43 \
  tests/project-map.spec.ts:196 \
  tests/contrast-rules.spec.ts:7
```

Use explicit spec paths and optional line numbers. To select the same scenario after a spec moves, pass the file path and a title pattern with `--grep`. The runner lists matching tests first, then runs each on its own. The command above exercises five-page audit recovery, two-tab admission and cancellation with a retry, and legacy contrast evidence. The optional cleanup probe imports a small synthetic project and exits its test body with a real audit still running.

For verification that includes Vitest, schedule it separately from Playwright and use `npm run test -- --no-file-parallelism` where browser-launch contention was observed. The harness does not launch Vitest or configure its integration-test origin.

## Isolation and cleanup

- Each scenario copies the production build without the build cache. A disposable working directory separates project snapshots, legacy file storage, screenshots, and browser temporary files. The test process uses that same directory so legacy tests can inspect server-generated screenshots.
- Next binds to a kernel-selected loopback port. A private static marker identifies the server before the runner sends application requests. The browser and project worker use the same scenario origin.
- The runner prewarms the home, Studio, Project Map, project-list and sandbox-render routes. It verifies an empty project list and a ready, idle worker before the test starts. The prewarm does not submit any audit work.
- Each Playwright process runs one Chromium test with one worker and no automatic retries. It uses the repository's existing test and assertion deadlines.
- After the test process exits, the runner requests cancellation for every remaining active job and checks for terminal states. It then stops the scenario process groups, including any surviving Chromium groups identified by their private profiles, and removes the runtime directory. If draining or teardown fails, the runner records the failure and stops before the next scenario. A surviving process leaves its runtime directory in place for diagnosis.
- Each run retains a manifest with commit, build ID and selected tests, plus per-scenario server output, Playwright results and artifacts, route timings, and job cleanup results. Host samples every five seconds record load averages, CPU utilization, available CPU count and free memory. Keep these logs with the run and use a quiet host for timing comparisons.

## Gemini handoff

The harness consumes the existing Playwright origin override and project APIs. Keep frontend test or session changes on Gemini's remediation branch. After the synchronization fixes are ready, rebuild the candidate, select Gemini's new regressions by title and run them with the existing high-priority scenarios in this harness. Coordinate any spec edits with Gemini. The infrastructure can be integrated separately from the frontend patch.

Use the existing timeout values. Review worker, server and host evidence from a timed-out scenario before retrying it. This harness prewarms routes for functional verification, so its test durations do not measure cold starts or establish audit throughput.

## Verification on 47821c7

The production build and the three selected Chromium tests passed. The cleanup probe also passed. It found the probe job running, requested cancellation through the existing API and observed the job in the cancelled state. All four scenarios used distinct origins and project directories, started with a ready and idle worker, and retained host and route logs. A separate check confirmed that the four listeners had closed and their runtime directories were removed. This verification covers the harness and selected scenarios only.
