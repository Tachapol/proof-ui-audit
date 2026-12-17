# Sprint 2 Project Audit API for Gemini Track B

The API uses Project Schema `2.0.0`. Responses are JSON with `Cache-Control: no-store`. Success bodies are listed below. Errors use `{"error":{"code":"invalid_request","message":"..."}}`. Clients should branch on the HTTP status and code.

| Method and path | Request | Success |
| --- | --- | --- |
| POST /api/projects | Import body below | 201 `{projectId, revision, graph}`. Location points to the project. |
| GET /api/projects | — | 200 `{projects: [{projectId, projectName, revisionId, pageCount}]}`, ordered by project ID |
| GET /api/projects/worker | — | 200 `{worker}` with current readiness and heartbeat |
| GET /api/projects/{projectId} | — | 200 `{project: ProjectWorkspaceDocument, auditSelection}` with latest successful evidence per page |
| GET /api/projects/{projectId}/graph | — | 200 `{graph: ProjectGraph}` |
| POST /api/projects/{projectId}/jobs | Audit body below | 202 for a new job, 200 for a replay. Both return the job envelope and its Location. |
| GET /api/projects/{projectId}/jobs/{jobId} | — | 200 job envelope with availability fields while the job is active |
| POST /api/projects/{projectId}/jobs/{jobId}/cancel | No body | 200 job envelope. Repeating this request is safe. |
| GET /api/projects/{projectId}/jobs/{jobId}/results/{pageId} | — | 200 `{pageId, summary, coverage, checkpoint, evidence}` after the checkpoint commits |

## Import

```json
{
  "projectName": "Storefront",
  "entryRoute": "/",
  "pages": [
    {"filename": "index.html", "routePath": "/", "html": "<title>Home</title><a href=\"/cart.html\">Cart</a>"},
    {"filename": "cart.html", "routePath": "/cart.html", "html": "<title>Cart</title>"}
  ]
}
```

Send one to 50 UTF-8 HTML pages as JSON, up to 1 MiB per page and 8 MiB total request bytes. Each page can contain up to 1,000 anchors with href attributes. Use unique, case-sensitive root-relative routes with letters, digits, underscores, hyphens, dots, and slashes. A trailing slash is significant. Filenames are display labels. The entry route defaults to the first page. Import creates a project and a locked baseline revision. Each import creates a new project. Each page gets a stable ID within the project. HTML and SHA-256 hashes are persisted alongside the schema document. Read responses omit raw HTML.

The graph records statically discovered HTTP(S) anchor links as internal, missing, or external. It resolves relative paths against the source route and honors the first HTML base URL. Query strings and fragments are preserved in the original href and ignored for page lookup. Internal edges use the target page ID. Missing or external edges use the resolved path or URL. Link discovery does not verify browser reachability. Each page is audited as a static snippet. Linked pages, local assets, and interactive journeys are not served from the uploaded bundle. Inline local dependencies in page HTML when needed by the audit.

## Audit, progress, and coverage

```json
{"revisionId":"rev_example","idempotencyKey":"storefront-first-audit","pageIds":["page_example"]}
```

Omit `pageIds` to audit the entire revision. Supply a nonempty array to audit selected pages. Page order in the request does not affect replay matching. The key is scoped to the project and bound to the locked revision and scope. Repeating the same key and request returns the existing job with HTTP 200 in any state, even when a different job is active. Reusing the key for another scope returns `409 conflict`. Retain the key and exact request after a lost submit response. Use a new key for an intentional retry or rerun.

A fresh key creates a job only when the revision has no queued or running audit. Admission is atomic within the supported single-server deployment. A running job still holds the slot while cancellation is pending. A competing valid submission returns `409 active_job_conflict` and `Location: /api/projects/{projectId}/jobs/{jobId}`.

```json
{
  "error": {
    "code": "active_job_conflict",
    "message": "An audit is already active for this project revision.",
    "activeJobId": "job_example",
    "revisionId": "rev_example"
  }
}
```

A key-scope conflict includes `activeJobId`, `revisionId`, and `Location` when an audit is active on the requested revision. Keep the key-scope error distinct from the active-job response. Clients may open the active job explicitly. The conflict does not adopt the caller's requested scope.

The job envelope contains `job: ProjectJobRecord`, `jobUrl`, `cancelUrl`, `progress: {totalPages, finishedPages, percent}`, and `pages: [{pageId, status, attemptCount, coverage?, checkpoint?, resultsUrl?}]`. The worker audits pages sequentially, with up to two attempts per page. A published checkpoint can contain failed metrics. A worker failure without usable evidence retries or exhausts its attempts without publishing a result. Finished pages include completed, failed, skipped, and cancelled tasks.

Page coverage has `applicable`, `passed`, `failed`, `needsReview`, `notEvaluated`, and `notApplicable` counts. `notEvaluated` and `notApplicable` are disjoint. Before a page has a successful audit, its graph counts show 36 `notEvaluated` and zero applicable metrics. Job page coverage is omitted until a checkpoint exists. The five outcome counts sum to 36. `applicable` is an independent count and can include an incomplete check with known applicable targets.

New project checkpoints extend the Semester 1 summary with `executionErrors`, `totalNotEvaluated` and per-item `applicability`, `measurements` and `occurrences`. Item status `notEvaluated` maps to evidence `not_evaluated` with a reason. Summary pass rates cover evaluated applicable checks only. An observed failure survives incomplete coverage. A failed render without usable measurements is retried without a checkpoint.

Evidence keeps one ID per page and metric. `observed.viewportMeasurements` lists attempted scopes with execution status, applicability, outcome and available reasons. `observed.occurrences` retains individual rule observations. Only one measured scope warrants a singular `viewport`. Reflow uses 320×640. The graph lists viewports with completed or partial measurements. Treat older records without viewport measurements as unverified until re-audited. Existing Semester 1 summaries remain readable.

Errors include `400 invalid_request` for malformed JSON, invalid IDs, or invalid input, `404 not_found` for absent resources and uncommitted results, `409 conflict` for revision or key conflicts, `409 active_job_conflict` for competing jobs, `413 payload_too_large` for oversized request bodies, `503 worker_disabled` when job creation is disabled, and `500 internal_error` for unexpected server failures.

## Job selection, polling, and cancellation

1. Persist the selected `jobId` with its `projectId` in the URL or project-scoped client state. On reload, fetch that job under the same project and confirm its locked revision. The server returns 404 for a job outside the requested project. Keep a valid selection after the job ends.
2. For a direct project link without a valid job selection, use the workspace response's `auditSelection: {revisionId, activeJobId, defaultJobId}`. Each job ID can be null. The default is the active job when present, otherwise the most recently submitted job on the current revision. If an older snapshot already has several queued jobs, the API selects the oldest active job first and declines new submissions until those jobs finish or are cancelled.
3. Poll the selected `jobUrl` about once per second, with one request in flight. Stop on `completed`, `completed_partial`, `failed`, or `cancelled`. Invalidate outstanding polls when the selection changes or a cancellation starts. Ignore late replies from the previous poll sequence or job. Use the selected job response for progress and controls, keeping terminal status once received. A workspace refresh provides graph and retained evidence only. Progress of 100 means all pages are terminal, including cancelled or failed pages.
4. POST to the selected job's `cancelUrl`. The response is that job's current envelope. Queued pages cancel immediately. A running page can still commit after cancellation was requested. Keep polling while `job.status` is `running`, including when `cancellationRequestedAt` is set. Repeated cancellation returns the same terminal state and leaves other jobs alone.
5. Fetch a page's `resultsUrl` when it appears. Reuse the checkpoint keyed by project, revision, job and page. A subsequent poll or reload preserves the published checkpoint. Fetch workspace evidence again when you need to refresh the latest per-page view.

## Checkpoint provenance and retained results

Every new committed result has `checkpoint: {jobId, revisionId, completedAt}`. The timestamp is the UTC page completion time and matches the page task's `completedAt`. The result endpoint returns the original `summary`, `coverage`, and `evidence` from this checkpoint, including after a later audit. Every new evidence item carries the same tuple as `auditCheckpoint`. Within a revision the logical `evidenceId` stays stable per page and metric. Key comparisons across jobs by both `jobId` and `evidenceId`.

- **Selected job view.** Render results from that job's page envelope and `resultsUrl`. A pending, failed, cancelled, or out-of-scope page without a checkpoint has no result for the selected job. Its result URL returns 404. A cancelled job can still have completed pages with valid results.
- **Latest project view.** `project.evidence` holds the latest successful checkpoint's evidence for each page. The graph page's `latestAuditCheckpoint` identifies the source of that page's latest coverage and viewports. When either the job ID or revision ID differs from the selection, label them as results from another job and display the source completion time. A cancellation, failure, or a job scoped to other pages leaves the previous result in this view.
- **Older saved projects.** Workspace evidence without `auditCheckpoint` has unknown job provenance. A legacy job result can still return its original summary and coverage with a checkpoint derived from its completed task, or `checkpoint: null` if the timestamp is unavailable. It returns `evidence: null` when it predates per-job evidence storage. A re-audit produces new attributable evidence.

A result commit publishes the checkpoint, job progress, graph coverage, and latest evidence together. A superseded attempt cannot replace the checkpoint. Archived evidence is retained with job results, so stored data grows with successful reruns.

## Worker availability

`GET /api/projects/worker` returns HTTP 200 with a `worker` object in every readiness state. Active job polls include the same `worker` object alongside the H3 fields. Submission, replay, cancellation and terminal job response bodies keep their existing shape.

| Worker field | Meaning |
| --- | --- |
| `status` | `disabled` without an audit origin, `starting` until the first probe resolves, `ready` after a successful probe, or `unavailable` when the worker is absent, a check failed, or its heartbeat is stale. Ready describes worker availability. A page can still fail its audit. |
| `reason` | `null` for starting and ready. Otherwise `not_configured`, `invalid_configuration`, `worker_not_started`, `sandbox_unreachable`, `unexpected_sandbox_response`, `queue_error` or `heartbeat_stale`. |
| `phase` | `idle`, `probing` the sandbox, or `processing` the queue or a page. `null` when no worker is registered. |
| `startedAt`, `lastHeartbeatAt` | UTC timestamps for this process's worker start and the latest poll-loop milestone. Once recorded, they remain visible while the worker is unavailable. |
| `lastProbeAt`, `lastSuccessfulProbeAt` | UTC timestamps for the latest sandbox probe outcome and the last successful probe. Both start at `null` on a process restart. |

Active job poll responses also contain `diagnostics: {code, stalled, lastProgressAt, pageId, pollAfterMs}`. A newly queued job can report `code: "worker_not_ready"` while `stalled` remains false. The flag becomes true after 15 seconds without recorded job progress if the worker is still unready. A page attempt that has been running for 120 seconds reports `page_attempt_stalled` and its page ID. Healthy queue waits return `code: null`, `stalled: false`, and `pageId: null`. Progress time comes from persisted job and task timestamps. The poll loop's heartbeat is stale after 15 seconds outside processing or 120 seconds while processing.

The stall flag is advisory and leaves job status and attempts unchanged. Follow `pollAfterMs` for the same job URL. It is 5 seconds when diagnostics report a problem and 1 second otherwise. A configured but unreachable worker still accepts submissions under the H3 rules. Queued jobs remain cancellable and resume when the worker recovers. Check the configured loopback origin and server logs if the diagnostic persists. Submit a new audit only for an intentional retry after the current job becomes terminal.

## Run the worker

Run a single long-lived Node.js Next server per data directory. Set `PROOFUI_PROJECT_AUDIT_ORIGIN=http://127.0.0.1:3123` to its loopback origin and ensure the existing Playwright Chromium installation is available. The worker starts with the server, checks readiness, and polls for persisted jobs independently of requests. Omit the variable to leave existing Semester 1 behavior and project reads/imports available with audit submission disabled.

By default, state is stored under `.proofui-data/projects`. Set `PROOFUI_PROJECT_DATA_DIR` to a persistent directory if needed. Keep the existing sandbox storage available to the same local server. Use this single-workspace backend behind trusted access. Multiple application instances sharing a directory, serverless runtimes, and tenant authentication are outside this backend contract. A process restart resumes persisted jobs, retains completed checkpoints, and retries interrupted pages while attempts remain.

## Run the regression suite on an isolated port

The legacy snippet audit test launches real Chromium and needs a server running from the same worktree so both processes share sandbox snippets. Start the built server on an unused loopback port, for example with `npm run start -- --port 3139 --hostname 127.0.0.1`. From the same worktree, run `PROOFUI_TEST_AUDIT_ORIGIN=http://127.0.0.1:3139 npm run test`. The test uses that origin to set the request's Host header.

## H3 verification and skipped coverage

- Typecheck and the production build passed. The build reported the four existing lint warnings.
- The full Vitest run against an isolated production server reported 356 passing tests in 42 files. The optional real-session check in `src/lib/studio/__tests__/color-extractor.test.ts` returned early because its local Studio session fixture was unavailable. Vitest includes that case in its passing count. The other Studio tests ran.
- The live API smoke test verified conflict and replay behavior, 180 unique evidence records on the frozen five-page fixture, and retained evidence after cancelling a selected-page rerun. Reopening the project after a server restart returned the same job selection, terminal state, and archived checkpoint.
- Track B browser wiring and tests for late client responses remain part of frontend integration. This verification covered the backend contract.

## Project Map frontend

Open `/project-map` to import HTML files, or open `/project-map?project={projectId}` to reopen a project. The file picker imports at the root and uses each filename as its route. Select `index.html` as one of the files to make it the graph entry, or the first file becomes the entry. Call the import API directly for bundles that need custom route paths.

The existing workspace shows latest successful page evidence. Gemini Track B can use the selection and checkpoint fields above to bind the inspector to a selected job. The Issues tab shows project findings when the API supplies them. Checklist evidence has explicit states for checks that were not evaluated or were not applicable. Imported pages without a thumbnail use a route placeholder.

To verify the frontend on an already-running worker, use `PROOFUI_E2E_ORIGIN=http://127.0.0.1:3139 npm run test:e2e -- tests/project-map.spec.ts`. Give the server a separate `PROOFUI_PROJECT_DATA_DIR` for the run because the test imports and audits real projects.
