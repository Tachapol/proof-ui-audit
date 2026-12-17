# Phase 2.1 — Frontend Reliability Review, Remediation Plan & UI Concepts

- **Baseline Reviewed**: `semester2/integration` @ `03be1b1388e90e048adbb49d775d6f43`
- **Review Reference**: `docs/semester2/integration-review.md` (`Phase 3 decision — NO-GO`)
- **Worktree / Branch**: `phase2.1/frontend-reliability-review` (`/private/tmp/proofui-phase21-frontend-review`)
- **Status**: **Design & Remediation Plan Only — Wait Gate Active Pending Finalized Backend Job Policy**
- **Focus Scope**: **H3**, **M1** (frontend polling/fetch discipline), **M2**, **L2** (+ directly coupled **L1** error reconciliation)

---

## 1. Executive Summary & Dependency Split

While backend blockers **H1** (empty measurement fallback producing synthetic passes) and **H2** (hardcoded `1280×800` viewport attribution) must establish measurement truth on the server first, the frontend inspection studio introduced in `03be1b1` currently suffers from four compounding reliability and clarity gaps:

1. **H3 (High)**: Active job selection (`findLast(isActiveJob)`), reload state (URL persists only `?project=`), concurrent two-tab submissions/cancellations, unsequenced overlapping requests, and Inspector attribution (`document.evidence` shown next to `auditPage.status`) can misbind a run's controls and display previous-run evidence as current-run findings.
2. **M1 (Medium — Frontend Side)**: Every 1s poll tick executes both `GET /jobs/{jobId}` AND full `GET /api/projects/{projectId}` (`getWorkspace()`), transferring ~646 KB (20 pages) to ~1.61 MB (50 pages) of redundant JSON per client per second even when zero checkpoints changed.
3. **M2 (Medium)**: `ProjectMapCanvas.tsx` suppresses duplicate directed edges, drops self-links, and hides missing/external targets, while `ProjectMapTreeView.tsx` performs an $O(P \times E)$ edge scan inside every page row (up to 50,000 rows / 2.5M comparisons at 50 pages × 1,000 anchors) and desktop auto-fit stops at `0.58`.
4. **L2 (Low)**: `tests/pilot-metrics.spec.ts:205` hardcodes `http://localhost:3123`, bypassing `playwright.config.ts`'s `PROOFUI_E2E_ORIGIN` / `baseURL` isolation when another listener owns port `3123`.
5. **Findings vs Failed Metrics Ambiguity**: The UI mixes 0 `CrossPageFinding` records (`Issues 0`) with 36 individual metric rows (`Page audit evidence`) without clearly distinguishing page-level metric deficits from cross-page project findings.

### Implementation Dependency Split

| Track | Items Covered | Can Implement Immediately? | Blocking Backend Policy / Contract Dependency |
| :--- | :--- | :--- | :--- |
| **Track A (Frontend-Independent)** | Sequence guards (`requestSeq`), `AbortController` consolidation, L1 error clearing on reconciliation, M2 $O(P + E)$ graph/list indexing + pagination/zoom floor, L2 test origin fix, `PageResult` / `ChecklistSummary` client-side priority sort & Master-Detail viewer, explicit `cancelled`/`failed` progress display rules | Yes (once approved) | None — works safely atop existing `JobResponse` / `PageResult` envelopes |
| **Track B (Policy-Dependent — WAIT)** | Authoritative multi-job vs single-active-job UI semantics, strict `EvidenceOrigin` attribution (`current_job_checkpoint` vs `retained_previous_run`), `?job=` deep-link behavior if superseded, per-checkpoint `sourceJobId` / `completedAt` metadata, partial/failed page outcomes (H1/H2) | **No — Wait Gate** | Finalized backend job concurrency policy, checkpoint ownership metadata (`sourceJobId`, `recordedAt`), and H1/H2 failure/viewport representation |

---

## 2. H3 Analysis — Frontend Job Selection, Progress Tracking & Reload Recovery

### 2.1 Root Causes Verified in Code (`03be1b1`)

1. **FIFO vs LIFO Mismatch Across Concurrent Submissions**:
   - Backend worker claims the **oldest** active job (`waiting.sort((a, b) => left.job.createdAt.localeCompare(right.job.createdAt))`, `src/lib/project/backend/jobs.ts:134`).
   - Frontend initial load picks the **newest** active job:
     `const latest = project.jobs.findLast(isActiveJob) ?? project.jobs.at(-1);` (`ProjectMapSession.tsx:121`).
   - **Failure mode**: Tab A submits Job A (`running`), Tab B submits Job B (`queued`). Reloading Tab A rebinds the UI to Job B (`queued` at `0%`) while the worker is actually executing Job A. Clicking `Cancel` cancels queued Job B while Job A keeps running invisibly.
2. **Job Identity Lost on Page Reload**:
   - `selectProject` updates only `?project={id}` in the URL (`ProjectMapSession.tsx:25–31`). Reloading discards which `jobId` the operator or automated test submitted.
3. **Weak Key Ownership Cleanup**:
   - Pending `idempotencyKey` cleanup (`ProjectMapSession.tsx:125–128`) clears `sessionStorage` whenever `snapshot.jobs.some(...)` matches the key; however, on reload before `mutate()` resolves or when `load()` runs in parallel with `mutate()`, ownership and selected job binding still rely on the generic `findLast` heuristic.
4. **Silent Failure to Surface Concurrent Active Jobs**:
   - `ActiveProject` renders only a single `job` state (`ProjectMapSession.tsx:89`). When >1 job is active or recently finished on the same project, the operator has no switcher or indicator showing another job exists in the FIFO queue.

### 2.2 Target Job-Binding Contract (Subject to Finalized Backend Policy)

```text
Priority Order for Resolving `selectedJobId`:
  1. Explicit URL query param `?job={jobId}` (validated: exists in project AND ownership.projectId === id)
  2. Tab-scoped `sessionStorage` (`proofui:project-selected-job:${projectId}`) (persists per browser tab across reloads, never shared across tabs!)
  3. Last submitted/recovered job returned by POST `/jobs` (`202`/`200` `Location` header or body `job.jobId`)
  4. Deterministic fallback for direct `?project={id}` opens:
     - Active FIFO head: `project.jobs.find(isActiveJob)` (matches worker order in `jobs.ts:134`)
     - Otherwise most recent terminal job sorted by `completedAt ?? createdAt`
```

- **Two-Tab Isolation Guarantee**: Because `?job={jobId}` (updated via `history.replaceState`) and `sessionStorage` are strictly **per-tab**, Tab A (Job A) and Tab B (Job B) maintain independent tracked `jobId`s across submits, polls, cancels, and page reloads.
- **Concurrent Job Awareness**: When `project.jobs.filter(isActiveJob).length > 1`, surface a subtle, single-line indicator inside the `Dev` drawer `Status` tab (and a compact `Queued (ahead: Job A)` hint in the toolbar status tooltip) allowing explicit switching between jobs without adding noisy banners to the canvas.

---

## 3. Explicit Job Lifecycle States & ProofUI Desktop UI Design

### 3.1 Preserving the Approved Project Map Visual Identity

All Phase 2.1 state indicators strictly preserve the approved ProofUI inspection studio design language:
- **Canvas**: `#F3F0F8` with `20px` dot-grid (`#DBD3EA`), dominant viewport allocation (`h-[100dvh]`), responsive zoom/Fit (`>= 320px` mobile safe).
- **Docked Surfaces**: `#FFFFFF` with `1px solid #E5DFEF` hairline borders, `#F5F3F9` neutral tracks, `#5B5470` active segmented pill, `#7052B8` ProofUI violet primary accent.
- **Graph Nodes**: Crisp `204px` cards, single-layer `border-2 border-[#7052B8]` when selected (zero outer blue halo/glow), thin `3px` 4-state `CoverageBar`, fail/review counts + one actionable cue.
- **Inspector**: Docked resizable right panel (`424px` default, `340px–580px`), `P0 → P1 → P2 → P3` priority ordering, human-readable titles in lists with technical IDs moved to the Detail View, and collapsible bottom `DevPanel` (closed by default).

### 3.2 Explicit Frontend Job State Machine

```mermaid
stateDiagram-v2
    [*] --> Idle: Project loaded, no jobs
    Idle --> Submitting: Click "Run Audit" (generate idempotencyKey)
    Submitting --> Queued: 202/200 {job.status="queued"}
    Submitting --> Running: 202/200 {job.status="running"}
    Submitting --> SubmitError: Network/4xx/5xx (retry w/ same key on 5xx)

    Queued --> Running: Poll detects status="running" or finishedPages > 0
    Queued --> Cancelling: Click "Cancel" (POST /cancel, optimistic lock)
    Running --> Cancelling: Click "Cancel" while cancellationRequestedAt pending

    Cancelling --> Cancelled: Terminal status="cancelled" (in-flight finished, pending halted)
    Queued --> Cancelled: Terminal status="cancelled"
    Running --> Completed: Terminal status="completed" (0 failed/cancelled tasks)
    Running --> CompletedPartial: Terminal status="completed_partial" (some pages passed, some failed)
    Running --> Failed: Terminal status="failed" (all attempted tasks failed / worker abort)

    Completed --> Submitting: Click "Run New Audit"
    CompletedPartial --> Submitting: Click "Retry Audit" (new idempotencyKey)
    Failed --> Submitting: Click "Retry Audit" (new idempotencyKey)
    Cancelled --> Submitting: Click "Retry Audit" (new idempotencyKey)
```

### 3.3 State Presentation Matrix (Zero Ambiguity)

> [!IMPORTANT]
> **Progress Percentage Rule (`docs/SPRINT_2_P0_BACKEND_API.md:49`)**: Because `progress.percent` reports `100` whenever pending tasks are cancelled or retries are exhausted (`tests/project-map.spec.ts:97, 104`), the frontend **MUST NOT** display raw `100%` as an indicator of success on `cancelled` or `failed` jobs. Show completed pages vs total pages (`X / N audited`), plus explicit incomplete counts (`Y cancelled` or `Z failed`).

| UI State | Slim Toolbar (`48px`) CTA & Progress Line | Subtle Workspace Status Strip / Node Indicator | Inspector / Dev Drawer (`Status` Tab) |
| :--- | :--- | :--- | :--- |
| **`queued`** | `Cancel` button (red outline); indeterminate subtle violet pulse along toolbar bottom (`2px`) | Node coverage unchanged (`36 N/E` or retained previous); quiet toolbar strip: `Job job_… queued · 0/5 audited` | Shows `Queued behind 1 active job` (if FIFO head differs) + link to switch to running job |
| **`running`** | `Cancel` button; deterministic `2px` violet bar scaled by **`completedPages / totalPages`** | Active node shows small violet dot (`Auditing…`); strip: `Running job_… · 2/5 pages audited` | Per-page task status (`pending` / `running` / `completed`) + attempt count (`attempt 1/2`) |
| **`cancelling`** | Disabled `Cancelling…` button (prevents duplicate POSTs) | Strip: `Cancelling job_… · finishing active page before halting` | Shows which task is finishing in-flight vs already cancelled |
| **`completed`** | `Run Audit` (violet primary) | Brief dismissible/muted summary strip (`Completed · 5/5 audited`), `2px` bar hidden | All pages stamped `Current run · job_…`; full 36-check results available |
| **`completed_partial`** | `Retry Audit` (amber-accented / violet primary) + `Dev` indicator dot | Amber strip: `Partially completed · 4/5 audited · 1 failed · Refresh/Retry available` | Failed page highlights retry exhaustion error + preserves **retained previous evidence** warning cleanly |
| **`failed`** | `Retry Audit` button | Crimson strip: `Audit failed · 0/5 audited (view Tasks in Dev drawer)` | Zero fake percentages; exposes worker/page failure messages + retained-evidence boundary |
| **`cancelled`** | `Retry Audit` button | Neutral-amber strip: `Cancelled · 2/5 completed before halt · 3 skipped` (never `100%`) | Completed pages show partial current-run checkpoints; cancelled pages explicitly marked `Not run in this job` |

### 3.4 Preserved ProofUI Studio Wireframe (Queued / Running / Partial States)

```text
+---------------------------------------------------------------------------------------------------+
| [<- Studio] | [Loom & Clay v] [+ Import]   [Graph|List] [Cluster: None v]   [- 85% + Fit] [Cancel] [Dev] [|]|
| ======================================= (2px #7052B8 progress: 2/5 audited) ======================|
|  Job job_859e... · Running · 2/5 pages audited · Viewing latest run                      [Change] |
+--------------------------------------------------------------+-+----------------------------------+
|                                                              | | [img] checkout.html · b5d9b8a3   |
|    +------------------+         +------------------+         | | -------------------------------- |
|    | Home             | ------> | Shop             |         | | 23 pass · 7 fail · 4 rev · 2 N/E |
|    | index.html       |         | products.html    |         | | Checks (36) | Findings (0) | Links |
|    | [====|==|=] 5f   |         | [==Auditing...=] |         | +----------------------------------+
|    +------------------+         +------------------+         | | Selected Run: job_859e (Running) |
|                                                              | | Page Status: Pending / Not run   |
|      (Restrained dot-grid #F3F0F8 canvas dominates)          | | +------------------------------+ |
|      (Selected node: single 2px #7052B8 border only)         | | | ! Retained from prev run     | |
|                                                              | | |   Completed 14:12 (job_412a) | |
|                                                              | | +------------------------------+ |
|                                                              | | P0 Edit Cart link suppresses ... |
|  [Legend: Nav | Broken | External]                           | | P0 Required checkout phone...    |
+--------------------------------------------------------------+-+----------------------------------+
```

---

## 4. Evidence-Origin & Previous-Result Indicators

### 4.1 Root Cause in Current Code (`03be1b1`)

1. **`PageInspectorPanel.tsx:107, 460–463`**: Renders `document.evidence` (project-level latest successful evidence from any prior run) directly alongside `auditPage.status` (status in the currently selected job).
2. **`PageInspectorPanel.tsx:700–715`**: `PageAuditEvidence` resets only when `selectedPage.pageId + ':' + (auditPage?.resultsUrl ?? '')` changes, silently keeping old or project-wide evidence indistinguishable from the current job's output when `auditPage.resultsUrl` is undefined (`pending`, `failed`, or `cancelled` page in a rerun, or a page outside a `selected_pages` job).

### 4.2 Authoritative 3-State `EvidenceOrigin` Contract

Every inspected page derives its explicit `EvidenceOrigin` from `(selectedJob, auditPage, selectedPage, document.evidence)`:

| Origin State | Condition | Header / Banner Inside Inspector | Rendered Metric List |
| :--- | :--- | :--- | :--- |
| **`current_job_checkpoint`** | `auditPage?.status === 'completed'` AND `auditPage?.resultsUrl` matches current `selectedJob.jobId` (verified via `/results/{pageId}` or stamped `checkpointRef === "${jobId}/${pageId}"`) | Clean subtle status line: `Source: This run (${selectedJob.jobId.slice(0,12)}) · Verified ${timestamp}` | Full 36-metric checklist from current job's `PageResult` (`P0 → P3`) |
| **`retained_previous_run`** | `auditPage` is `pending` / `running` / `failed` / `cancelled` / `not_in_job_scope` (no checkpoint yet for `selectedJob`), **OR** `selectedJob` has no `resultsUrl` for this page while prior project `evidence` exists | Restrained amber callout (`border-[#EED28C] bg-[#FFFBEB] text-[#784700]`):<br>**Line 1**: `Current job (${selectedJob.status}): This page has not completed (${auditPage?.status ?? 'not included'}).`<br>**Line 2**: `Showing retained results from an earlier completed run (${prevJobIdOrTime}).` | Retained observations displayed below callout under a muted header `Retained Previous Snapshot` (explicitly visually decoupled from current job status!) |
| **`never_audited`** | No `resultsUrl` in current job AND `document.evidence.filter(e => e.pageId === pageId).length === 0` (all metrics are initial `36 notEvaluated`) | Clean neutral empty state: `Not yet audited · 36 checks not evaluated` | Explicit breakdown showing `36 Not Evaluated`, zero synthetic passes |

### 4.3 Graph Node Visual Coupling

- On the graph card itself (preserving our minimal 3-row footer):
  - When a page has **retained previous evidence** while the active job failed/cancelled/omitted it, show a tiny top-right muted tag `Prev run` (neutral `#5E5A78` on `#FFFFFF` border `#E5DFEF`) — or `Auditing…` while `task.status === 'running'` — instead of pretending the prior numbers belong to the active failed/cancelled run.

---

## 5. Out-of-Order Polling Responses, Stale UI Updates & M1 Polling Discipline

### 5.1 Race Conditions Identified (`ProjectMapSession.tsx`)

| Race Vector | Code Location | How Stale Data Overwrites Newer State |
| :--- | :--- | :--- |
| **Overlapping `load()` vs `poll()` vs `mutate()`** | `ProjectMapSession.tsx:113–199` | Both `load()` and `poll()` independently call `setDocument(snapshot)` and `setJob(response)`. If `load()`'s `getWorkspace()` resolves 300ms *after* `poll()` already received `completed`, the older response overwrites `job` back to `running` and restarts polling. |
| **Multi-Fetch Gap Inside Single Load/Poll Tick** | `ProjectMapSession.tsx:118–123, 151–152` | Two uncoordinated reads (`getJob` then `getWorkspace`) can span a checkpoint write, pairing new `job` progress with old `document.graph` or vice versa. |
| **Per-Page `resultsUrl` Stale Promise** | `PageInspectorPanel.tsx:706–713` | Pressing `Retry page results` or rapid `resultsUrl` transitions can leave an un-aborted response or stale `checkpointError` visible even after `checkpoint` updates. |
| **L1 Error Priority Conflict** | `ProjectMapSession.tsx:210` | `error={actionError ?? pollError ?? loadError}` keeps `actionError` stuck forever after `onRefresh` succeeds (`Refresh` clears `loadError`/`pollError` at lines 131–132, never clearing `actionError` once reconciliation finds the accepted job!). |

### 5.2 Authoritative Request Sequencing & State Reducer

Replace the loose `useState` cluster (`document`, `job`, `actionError`, `pollError`, `loadError`) in `ProjectMapSession.tsx` with a single `useReducer` + monotonic request epoch controller:

1. **Monotonic Epochs (`projectEpoch`, `pollSeq`, `resultSeq`)**:
   - Switching `selectedProjectId` increments `projectEpoch` and aborts all controllers (`load`, `poll`, `mutate`, `pageResult`).
   - Each job poll carries a monotonic `seq = ++pollSeqRef.current`. Any response whose `seq < latestAppliedPollSeq` OR `response.job.jobId !== trackedJobId` is **discarded**.
2. **Monotonic Terminal State & Progress Latch**:
   - Once `trackedJob` enters a terminal status (`completed`, `completed_partial`, `failed`, `cancelled`), any subsequent poll response for that `jobId` with a non-terminal status (`queued`/`running`) or lower `tasks.filter(terminal).length` is rejected as stale.
3. **Resolving L1 (Stale `actionError`)**:
   - Store `actionError` with `{ message, atKeyOrOp }`. Whenever `RECONCILE_WORKSPACE` / `POLL_TICK` succeeds and confirms either (a) an existing job matches `pendingKey`, or (b) user triggered explicit `Refresh project`, dispatch `CLEAR_ACTION_ERROR` so stale submission errors disappear immediately upon recovery.
4. **Runtime Response Validation (`src/lib/project-map/api.ts`)**:
   - Replace unsafe `body as T` casts (`api.ts:48`) with Zod guards (or structural schema checks against `ProjectWorkspaceDocumentSchema` / `JobEnvelopeSchema` / `PageResultSchema`) and prefer the server's `Location` header returned by `POST /jobs` as the canonical poll URL (`contracts` / `SPRINT_2_P0_BACKEND_API.md:11,49`).

### 5.3 M1 Optimization — Stopping Repeated Full-Project Transfers

- **Current Problem**: At 50 pages, `poll()` calls `getWorkspace(id)` (~1.61 MB uncompressed JSON + every historical job & HTML manifest metadata) **every 1 second** (`ProjectMapSession.tsx:151–152`).
- **Remediated Poll Loop**:
  1. **Poll ONLY the lightweight job envelope** (`GET /api/projects/{projectId}/jobs/{jobId}` via `Location` header / `jobPath`).
  2. **Compute Checkpoint Fingerprint** on every tick:
     `fingerprint = job.status + '|' + pages.map(p => `${p.pageId}:${p.status}:${p.attemptCount}:${p.resultsUrl ?? ''}`).join(',')`.
  3. **Patch Page Coverage Incrementally in Memory**: Update each `graph.pages[i].coverage` directly from `JobResponse.pages[].coverage` when present — **zero** full `getWorkspace()` call on unchanged or mid-run ticks!
  4. **Targeted Fetch Only on Change**:
     - Fetch `resultsUrl` **only** if `selectedPageId`'s `resultsUrl` changed.
     - Call `getWorkspace(id)` **at most once** when the job transitions to a terminal state (`completed` / `completed_partial`) or new pages checkpoint when `document.evidence` needs project-wide sync (still subject to Track B decision if backend later adds incremental `/evidence?jobId=` endpoint).
  5. **Page Visibility Backoff**: Slow poll interval when `document.hidden === true` (e.g., 5s) and immediately trigger an authoritative poll when the tab regains focus (`visibilitychange`).

---

## 6. Clarifying Consolidated Findings vs Failed Page Metrics

### 6.1 The Conceptual Mismatch in `03be1b1`

Today (`PageInspectorPanel.tsx:60–64, 420–464, 700–749`), the primary tab is named `Issues` and shows `Issues 0` on P0 audits alongside `No project findings are recorded for this page.` — directly above a collapsible dump of `Page audit evidence` containing 36 uncategorized `<details>` items (where real `failed` metrics sit mixed alphabetically with `passed` and `not_applicable`). Users assume `Issues 0` means the page passed, even though the node badge reads `5 fail · 5 rev`.

### 6.2 Clear Semantic Distinction & Restrained UI Mapping

| Concept | Schema Entity | Scope & Meaning | Where It Belongs in Project Map UI |
| :--- | :--- | :--- | :--- |
| **Page Metric Evaluation** (e.g., `text-contrast`, `reflow`, `target-size`) | `ChecklistSummary.items[]` + per-page `EvidenceRecord[]` | Granular evaluation of the 36 metrics on **one page** (statuses: `failed`, `needs_review`, `passed`, `not_evaluated`, `not_applicable`) | **Primary Inspector Tab: `Checks`** (shows `Checks 5 fail · 4 rev` matching graph node!) — default filter `Actionable (Fail + Review)` sorted **`P0 → P1 → P2 → P3`**, using Master-Detail view (`selector`, `observed` vs `expected`, `criterion`) + filter chips `Failed | Review | Passed | N/E | N/A` |
| **Consolidated Project Finding** (e.g., `DEF-SHARED-01`, `DEF-XPAGE-03`) | `ProjectWorkspaceDocument.findings[]` (`CrossPageFinding`) | Synthesized multi-page, shared-component, design-intent drift, or multi-step journey defect | **Second Sub-Section or Tab: `Project Findings`** — displays badge count (`0` in P0 with explicit caption: `Cross-page drift, shared components & journeys run in Phase 3; see Checks for page deficits`) rather than contradicting page failures |

---

## 7. M2 Analysis & Remediation — Dense Graphs & List Scaling (20–50 Pages)

### 7.1 Root Causes Verified (`03be1b1`)

1. **Suppressed Graph Edges & Hidden Destinations (`ProjectMapCanvas.tsx:50–73`)**:
   - `seen = new Set()` keeps only the **first** edge per `(fromNodeId, toNodeId)` pair (`edge_chk_cart` vs 5 nav/footer links collapse to 1 arrow with no count badge).
   - `if (!from || !to || from === to)` silently drops **missing targets (`targetKind: 'missing_target'`)**, **external URLs (`external_url`)**, and **self-links**.
2. **Rigid Layout & Zoom Floor (`ProjectMapCanvas.tsx:40–48, 109`)**:
   - Beyond 5 pages, nodes wrap in a hardcoded 4-column grid while `computeFit` clamps minimum zoom at `0.58` and horizontal edges cut straight across intermediate rows.
3. **Quadratic Filtering & Unbounded DOM in List View (`ProjectMapTreeView.tsx:61–113`)**:
   - For every page row $p \in P$, filters `graph.edges.filter(e => e.fromNodeId === p.pageId)` and runs `graph.pages.find(...)` inside every outgoing edge list item.
   - At 50 pages × 1,000 anchors = **50,000 transition `<li>` nodes** and **~2.5M comparisons per render**, breaking responsiveness and inflating mobile scroll height/width.

### 7.2 Remediation Plan (Track A Ready)

1. **$O(P + E)$ Memoized Graph Index (`src/lib/project-map/graph-index.ts`)**:
   - Build once per `(graph.graphVersion, pages.length)`:
     - `pageById: Map<PageNodeId, ProjectPageNode>`
     - `groupedInternalEdges: Map<string, { fromId, toId, count, primaryLabel, edges[] }>` (aggregates parallel anchors between A→B cleanly with a `×N` count badge instead of silent suppression!)
     - `perPageExternalCount`, `perPageMissingTargets[]`, `perPageSelfLinks[]`
2. **Expose Missing, External & Self-Link Signals Without Cluttering Nodes**:
   - Graph node displays a crisp restrained counter on the action line when `missingCount > 0` (`2 dead links`) and clicking opens a compact **`Links & Targets`** disclosure inside the Inspector listing grouped internal targets, missing routes (`404` / unresolved), external URLs, and self-anchors — preserving single-row clean cards.
   - Canvas min zoom lowered from `0.58` to **`0.25`** with a quick **`Find / Jump to page…`** route filter (`#pm-page-jump`) in the canvas overlay for 20–50 page maps, plus hierarchical BFS topological tier spacing so dense edges route cleanly without cutting across unrelated rows.
3. **Accessible Paginated / Virtualized List View (`ProjectMapTreeView.tsx`)**:
   - Paginate pages (e.g., `25` pages/page or search filter) AND cap initially expanded outgoing transitions per row to **`3` primary links + `+N more links` disclosure button** (rendering inside Inspector or expandable panel) so 50,000 anchors never mount simultaneously.
   - Enforce `table-layout` responsive card collapse below `640px` so both **`320px`** and **`390px`** viewports maintain `document.documentElement.scrollWidth <= window.innerWidth`.

---

## 8. L2 Analysis & Remediation — Isolated Test Server Selection

### 8.1 Verified Issues

- `playwright.config.ts:3–29` uses `PROOFUI_E2E_ORIGIN ?? 'http://localhost:3123'`, and sets `reuseExistingServer: !process.env.CI` when `PROOFUI_E2E_ORIGIN` is omitted.
- `tests/pilot-metrics.spec.ts:205` hardcodes `url: 'http://localhost:3123/fixtures/missing-pilot-fixture'` and `localOrigin: 'http://localhost:3123'`.
- If another checkout or dev server is already listening on port `3123`:
  1. `reuseExistingServer: true` silently routes tests to the **foreign** server.
  2. `tests/pilot-metrics.spec.ts:205` ALWAYS hits the foreign `:3123` listener even when `PROOFUI_E2E_ORIGIN=http://127.0.0.1:3139` is set!

### 8.2 Exact Fix Plan

1. **Derive Origin Dynamically in `tests/pilot-metrics.spec.ts:205`**:
   - Read Playwright's `baseURL` from test fixtures (`testInfo.project.use.baseURL ?? process.env.PROOFUI_E2E_ORIGIN ?? 'http://127.0.0.1:3123'`) and construct `${origin}/fixtures/missing-pilot-fixture` and `localOrigin: origin`.
2. **Harden `playwright.config.ts` Server Isolation**:
   - Require explicit opt-in (`PROOFUI_REUSE_EXISTING_SERVER=1`) to reuse a running server, OR allocate/require a dedicated port + dedicated `PROOFUI_PROJECT_DATA_DIR` (e.g., ephemeral `/tmp/proofui-e2e-data-*`) for `webServer` when running Project Map mutations.
   - Add a Playwright test/globalSetup sanity check verifying the target server serves the current build/data-dir cleanly while an unrelated listener occupies `:3123`.

---

## 9. Regression Test Scenarios (Pre-Defined Verification Suite)

### Scenario 1 — Two-Tab Concurrent Job Tracking & Cancellation Isolation (H3)
- **Setup**: Import a 5-page project with controlled per-page worker latency (~800ms/page). Open two independent Playwright browser tabs (`pageA`, `pageB`) at `/project-map?project={projectId}`.
- **Steps**:
  1. `pageA` clicks `Run Audit` -> receives `jobA` (`202`), URL updates to `?project={projectId}&job={jobA}`.
  2. Immediately `pageB` opens `?project={projectId}` and clicks `Run Audit` (different `idempotencyKey`) -> receives `jobB` (`queued`), URL updates to `?project={projectId}&job={jobB}`.
  3. Reload both `pageA` and `pageB`.
  4. Click `Cancel` inside `pageB`.
- **Assertions**:
  - After reload, `pageA` tracks `jobA` (`running`) and `pageB` tracks `jobB` (`queued`).
  - Cancelling in `pageB` sets `jobB.status === 'cancelled'` (`X/5` halted), while `pageA` continues polling `jobA` smoothly to `completed` (`5/5` audited).
  - Switching `pageB` to `jobA` via explicit job selector displays `jobA`'s `completed` status accurately.

### Scenario 2 — Reload Recovery Across All Job States & Direct Link Fallback (H3)
- **Setup**: Unit + E2E state matrix covering `queued`, `running`, `cancelling`, `completed`, `completed_partial`, `failed`, `cancelled`, plus malformed/cross-project `?job=job_foreign` URL.
- **Steps & Assertions**:
  - Reload during `running` -> resumes polling same `jobId` without submitting a duplicate job (`POST /jobs` count remains `1`).
  - Reload after `cancelled` / `failed` -> displays `Cancelled` / `Failed` strip without showing `100%`, enables `Retry Audit`.
  - Direct visit to `/project-map?project={id}` (no `?job=` param) when `job1` (`running`, older) and `job2` (`queued`, newer) exist -> selects **FIFO head `job1`**, matching backend worker execution order.
  - Direct visit with `?job=job_other_project` -> rejects cross-project ID safely and falls back to the current project's valid job without leaking foreign state.

### Scenario 3 — Stale Evidence & Retained Previous-Result Attribution (H3 / Findings vs Metrics)
- **Setup**: Run `job1` to `completed` (pages `1..5` each have `5 fail · 5 rev`, stored at `T1`). Modify/simulate `job2` with partial scope (`pageIds: ['page_1', 'page_2']`) OR fail `page_3` in `job2` / cancel `job2` before `page_3` starts.
- **Steps & Assertions**:
  - Select `page_3` while `selectedJob === job2` (`cancelled` or `failed` or `outside scope`):
    - Inspector clearly states `job2` status for `page_3` (`Cancelled before execution` / `Audit failed` / `Not included in this run`).
    - Any displayed older metrics MUST live beneath an explicit **`Retained Previous Result (from job1 at T1)`** callout — never unlabeled under `job2`'s status.
  - On a freshly imported never-audited page, Inspector displays `Never audited · 36 checks not evaluated` with zero synthetic passes.

### Scenario 4 — Out-of-Order Delayed Polling, Terminal Latch & L1 Error Reconciliation (H3 / L1)
- **Setup**: Playwright route interception + Vitest reducer unit tests.
- **Steps**:
  1. Start `jobA`. Delay poll response #2 (`status: 'running', finishedPages: 1`) by 1,500ms while poll response #3 (`status: 'completed', finishedPages: 5`) resolves immediately.
  2. Simulate a lost `POST /jobs` response (`502`/timeout after server accepted `jobA`) setting `actionError`, then trigger `Refresh project`.
- **Assertions**:
  - Late poll #2 is discarded; `jobA` never regresses from `completed` (`5/5`) back to `running` (`1/5`).
  - Successful `Refresh project` discovers accepted `jobA`, clears `actionError` (L1), resumes tracking `jobA`, and issues zero duplicate `POST /jobs`.

### Scenario 5 — M1 Unchanged-Checkpoint Bandwidth & M2 Dense 50-Page Graph/List Scaling (M1 / M2)
- **Setup**: Synthetic 20-page and 50-page fixtures with duplicate anchors (10+ links A→B), self-links, external links, and missing routes.
- **Steps & Assertions**:
  - **M1**: Instrument `page.on('request')` across 5 poll ticks where 1 checkpoint changes -> verify `GET /api/projects/{id}` (full workspace) is **NOT** called repeatedly on unchanged ticks (0 unchanged workspace refetches; total poll payload bounded to compact `JobResponse`).
  - **M2**: Graph displays duplicate edge count badge + missing-link cue; List view stays responsive (`< 50ms` interaction on 50 pages × 1,000 anchors via collapsed transitions), `320px` & `390px` viewports pass `scrollWidth <= innerWidth`, and keyboard focus traverses every link disclosure cleanly.

### Scenario 6 — L2 Isolated Server Origin Under Foreign `:3123` Listener (L2)
- **Setup**: Spawn a dummy HTTP server on `127.0.0.1:3123` returning `418` / distinct fingerprint header, and start the test candidate on `127.0.0.1:3139` with an isolated `PROOFUI_PROJECT_DATA_DIR`.
- **Steps**: Run `PROOFUI_E2E_ORIGIN=http://127.0.0.1:3139 npx playwright test tests/pilot-metrics.spec.ts tests/project-map.spec.ts`.
- **Assertions**: Both suites pass cleanly, and the dummy `:3123` listener receives **zero** requests from `pilot-metrics.spec.ts:205` or `project-map.spec.ts`.

---

## 10. Wait Gate — Finalized Backend Job Policy Needed Before Dependent Implementation

Before implementing Track B frontend changes, the backend job policy must finalize these 5 contracts:

1. **Multi-Job Concurrency Rule**: Does the server allow multiple active queued/running jobs per project (FIFO queue as today), or will it enforce a single active job per project (`409` if already running)?
   - *Frontend impact*: Determines whether UI provides a multi-job queue switcher (`FIFO head` default + active queue list) or a single-job lock with clear active-job banner.
2. **Per-Checkpoint Source Metadata on `EvidenceRecord` / `JobResponse`**: Will `EvidenceRecord` and/or `GET /jobs/{jobId}` expose `sourceJobId` + `recordedAt` alongside `checkpointRef`, and will historical per-page summaries remain queryable by `jobId` via `/jobs/{jobId}/results/{pageId}` even if a later job fails?
   - *Frontend impact*: Powers deterministic `EvidenceOrigin` attribution (`current_job_checkpoint` vs `retained_previous_run`) without client heuristics.
3. **Finalized H1 & H2 Result Shape**: How will incomplete renders, failed checks, `not_evaluated` reasons, and `mobile` / `desktop` / `mixed` viewports appear in `PageResult` and `EvidenceRecord`?
   - *Frontend impact*: Aligns Check status pills (`Failed` / `Review` / `Passed` / `N/E` / `N/A`) and viewport tags accurately without masking H1/H2 fixes.
4. **Workspace Delta / Lightweight Summary Endpoint (M1)**: Should frontend reconstruct `ProjectPageNode.coverage` solely from `JobResponse.pages[]`, or will backend expose an incremental `/jobs/{jobId}/evidence` or lightweight `/projects/{id}/summary` endpoint?
   - *Frontend impact*: Determines whether terminal completion triggers one final workspace sync or incremental checkpoint fetches.
5. **M3 & M4 Error/Readiness Contracts**: What HTTP status/payload indicates an unreachable audit sandbox worker (M4) and partial-list isolation diagnostics (M3)?
   - *Frontend impact*: Maps directly to recoverable retry/unavailable banners in `ProjectMapSession` without silent infinite polling.
