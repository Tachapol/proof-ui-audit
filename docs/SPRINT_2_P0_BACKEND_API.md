# Sprint 2 P0 Backend API for Antigravity

The API uses Project Schema `2.0.0`. Responses are JSON with `Cache-Control: no-store`. Success bodies are listed below. Errors use `{"error":{"code":"invalid_request","message":"..."}}`. Clients should branch on the HTTP status and code.

| Method and path | Request | Success |
| --- | --- | --- |
| POST /api/projects | Import body below | 201 `{projectId, revision, graph}`. Location points to the project. |
| GET /api/projects | — | 200 `{projects: [{projectId, projectName, revisionId, pageCount}]}`, ordered by project ID |
| GET /api/projects/{projectId} | — | 200 `{project: ProjectWorkspaceDocument}` with latest successful evidence per page |
| GET /api/projects/{projectId}/graph | — | 200 `{graph: ProjectGraph}` |
| POST /api/projects/{projectId}/jobs | Audit body below | 202 for a new job, 200 for a replay. Both return the job envelope and its Location. |
| GET /api/projects/{projectId}/jobs/{jobId} | — | 200 job envelope |
| POST /api/projects/{projectId}/jobs/{jobId}/cancel | No body | 200 job envelope. Repeating this request is safe. |
| GET /api/projects/{projectId}/jobs/{jobId}/results/{pageId} | — | 200 `{pageId, summary, coverage}` after the checkpoint commits |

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

Omit `pageIds` to audit the entire revision. Supply a nonempty array to audit selected pages. The key is scoped to the project. A replay with the same revision and page scope returns the existing job. An incompatible reuse returns `409 conflict`. Jobs use the existing 36-metric checklist pipeline and execute sequentially on the worker. Each page allows up to two attempts. A genuine audit finding is a successful task with failed metrics.

The job envelope is `{job: ProjectJobRecord, progress: {totalPages, finishedPages, percent}, pages: [{pageId, status, attemptCount, coverage?, resultsUrl?}]}`. Poll the job Location about once per second until `completed`, `completed_partial`, `failed`, or `cancelled`. Finished pages include completed, failed, skipped, and cancelled tasks. On cancellation, any in-flight page can finish and publish its result. Pending pages are cancelled. The results link appears only after a successful task checkpoint. Each job keeps its own results. Project-level evidence and graph counts reflect the latest successful checkpoint for each page.

Page coverage has `applicable`, `passed`, `failed`, `needsReview`, `notEvaluated`, and `notApplicable` counts. `notEvaluated` and `notApplicable` are disjoint. Before a page has a successful audit, its graph counts show 36 `notEvaluated` and zero applicable metrics. Job page coverage is omitted until a checkpoint exists. The five outcome counts sum to 36. `applicable` is an independent count and can include an incomplete check with known applicable targets.

New project checkpoints extend the Semester 1 summary with `executionErrors`, `totalNotEvaluated` and per-item `applicability`, `measurements` and `occurrences`. Item status `notEvaluated` maps to evidence `not_evaluated` with a reason. Summary pass rates cover evaluated applicable checks only. An observed failure survives incomplete coverage. A failed render without usable measurements is retried without a checkpoint.

Evidence keeps one ID per page and metric. `observed.viewportMeasurements` lists attempted scopes with execution status, applicability, outcome and available reasons. `observed.occurrences` retains individual rule observations. Only one measured scope warrants a singular `viewport`. Reflow uses 320×640. The graph lists viewports with completed or partial measurements. Treat older records without viewport measurements as unverified until re-audited. Existing Semester 1 summaries remain readable.

Errors include `400 invalid_request` for malformed JSON, invalid IDs, or invalid input, `404 not_found` for absent resources and uncommitted results, `409 conflict` for revision or key conflicts, `413 payload_too_large` for oversized request bodies, `503 worker_disabled` when job creation is disabled, and `500 internal_error` for unexpected server failures.

## Frontend integration

Use the project ID and locked revision ID returned by import for subsequent requests. Send a new idempotency key for each intentional audit and reuse it when retrying the same submission after a network error. Use the returned Location for polling and follow each page's `resultsUrl` when available. A progress value of 100 can mean cancellation or exhausted retries, so use the job status for the overall outcome and per-page status for result availability. Project, revision, page and job IDs are scoped to their original project.

## Run the worker

Run a single long-lived Node.js Next server per data directory. Set `PROOFUI_PROJECT_AUDIT_ORIGIN=http://127.0.0.1:3123` to its loopback origin and ensure the existing Playwright Chromium installation is available. The worker starts with the server, checks readiness, and polls for persisted jobs independently of requests. Omit the variable to leave existing Semester 1 behavior and project reads/imports available with audit submission disabled.

By default, state is stored under `.proofui-data/projects`. Set `PROOFUI_PROJECT_DATA_DIR` to a persistent directory if needed. Keep the existing sandbox storage available to the same local server. Use this single-workspace backend behind trusted access. Multiple application instances sharing a directory, serverless runtimes, and tenant authentication are outside this backend contract. A process restart resumes persisted jobs, retains completed checkpoints, and retries interrupted pages while attempts remain.

## Run the regression suite on an isolated port

The legacy snippet audit test launches real Chromium and needs a server running from the same worktree so both processes share sandbox snippets. Start the built server on an unused loopback port, for example with `npm run start -- --port 3139 --hostname 127.0.0.1`. From the same worktree, run `PROOFUI_TEST_AUDIT_ORIGIN=http://127.0.0.1:3139 npm run test`. The test uses that origin to set the request's Host header.

## Project Map frontend

Open `/project-map` to import HTML files, or open `/project-map?project={projectId}` to reopen a project. The file picker imports at the root and uses each filename as its route. Select `index.html` as one of the files to make it the graph entry, or the first file becomes the entry. Call the import API directly for bundles that need custom route paths.

The workspace polls the persisted job after a reload and shows the most recent successful evidence for each page. A failed or cancelled job can be retried as a new audit of the same revision. The Issues tab shows project findings only when the API supplies those records. It displays checklist evidence separately, with explicit states for checks that were not evaluated or were not applicable. P0 does not produce cluster, design intent, or journey evaluations, and imported pages without a thumbnail use a route placeholder.

To verify the frontend on an already-running worker, use `PROOFUI_E2E_ORIGIN=http://127.0.0.1:3139 npm run test:e2e -- tests/project-map.spec.ts`. Give the server a separate `PROOFUI_PROJECT_DATA_DIR` for the run because the test imports and audits real projects.
