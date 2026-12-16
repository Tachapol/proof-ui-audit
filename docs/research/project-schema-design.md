# ProofUI — Project-Level Data Schema Design (`v2.0.0`)

**Status:** Sprint 1 Task 5 Deliverable (Schema & Compatibility Adapters Only — Storage/Workers/Pipeline Migration Deferred to P0/P1)
**Target Schema Version:** `2.0.0`
**Implementation Package:** [`src/lib/project/`](file:///Users/mysteriouz/Projects/proof-ui-audit/src/lib/project/index.ts) (`ids.ts`, `schema.ts`, `adapters.ts`, `index.ts`)
**Unit Tests:** [`src/lib/project/__tests__/project-schema.test.ts`](file:///Users/mysteriouz/Projects/proof-ui-audit/src/lib/project/__tests__/project-schema.test.ts)

---

## 1. Review of Existing Semester 1 Schemas & Storage

Inspection across [`src/lib/schema/`](file:///Users/mysteriouz/Projects/proof-ui-audit/src/lib/schema/ux-issue.ts), [`src/lib/checklist/types.ts`](file:///Users/mysteriouz/Projects/proof-ui-audit/src/lib/checklist/types.ts), [`src/lib/checklist/project-storage.ts`](file:///Users/mysteriouz/Projects/proof-ui-audit/src/lib/checklist/project-storage.ts), and [`src/components/ChecklistWorkspace.tsx`](file:///Users/mysteriouz/Projects/proof-ui-audit/src/components/ChecklistWorkspace.tsx#L64-L82) confirmed why Semester 2 requires a unified project-level model:

| Existing Module | Semester 1 Scope | Gap Addressed by `src/lib/project/` (`v2.0.0`) |
|---|---|---|
| [`ux-issue.ts`](file:///Users/mysteriouz/Projects/proof-ui-audit/src/lib/schema/ux-issue.ts) (`AuditRun`, `GroupedUXIssue`, `ReviewDisposition`) | Single-URL/snippet Track B audit (`rawIssues`, `groupedIssues`, dispositions). | Reused `ViewportSchema`, `BoundingBoxSchema`, `PrioritySchema`, and `ReviewDispositionSchema` directly; lifted findings to multi-page `CrossPageFinding` linked by `projectId` + `revisionId`. |
| [`evidence.ts`](file:///Users/mysteriouz/Projects/proof-ui-audit/src/lib/schema/evidence.ts) & [`pilot-metric.ts`](file:///Users/mysteriouz/Projects/proof-ui-audit/src/lib/schema/pilot-metric.ts) | Rule-level measured/expected records + Pilot `executionStatus` & `applicability`. | Generalized into unified `EvidenceRecord` covering DOM rules, style token diffs, interaction traces, VLM critiques, and explicit `not_evaluated` reasons. |
| [`checklist/types.ts`](file:///Users/mysteriouz/Projects/proof-ui-audit/src/lib/checklist/types.ts) (`CHECKLIST_METRICS`, `BatchAuditReport`) | Track A 36-metric checklist summary & client-side sequential batch concat (`passRate`). | Adapted without modification via `adaptChecklistMetricDefinitions()` and `adaptBatchAuditReportToProjectSeed()`, adding scope, validation status, and 4-state coverage without collapsing dimensions into a single score. |
| [`project-storage.ts`](file:///Users/mysteriouz/Projects/proof-ui-audit/src/lib/checklist/project-storage.ts) & `SavedProjectRecord` | Browser-only IndexedDB / `localStorage` storing unversioned UI blobs per project. | Modeled explicit `ProjectRevision` + `ProjectOwnership` + `ProjectJobRecord` so P0 server storage can own revisions, locks, and checkpoints. |

---

## 2. Project Schema Topology (`v2.0.0`)

```mermaid
erDiagram
    ProjectWorkspaceDocument ||--|| ProjectRevision : "tracks active"
    ProjectWorkspaceDocument ||--|| ProjectGraph : "maps pages/states/edges"
    ProjectWorkspaceDocument ||--o| DesignIntentProfile : "governs design intent"
    ProjectWorkspaceDocument ||--o{ SharedComponentCluster : "deduplicates"
    ProjectWorkspaceDocument ||--o{ CrossPageFinding : "consolidates issues"
    ProjectWorkspaceDocument ||--o{ EvidenceRecord : "grounds findings"
    ProjectWorkspaceDocument ||--o{ UserJourneyManifest : "declares flows"
    ProjectWorkspaceDocument ||--o{ UserJourneyEvaluation : "evaluates flows"
    ProjectWorkspaceDocument ||--o{ ProjectJobRecord : "executes async"
    ProjectWorkspaceDocument ||--o{ ExecutionTelemetry : "instruments runs"

    ProjectGraph ||--|{ ProjectPageNode : contains
    ProjectGraph ||--o{ ProjectStateNode : models
    ProjectGraph ||--o{ ProjectTransitionEdge : connects
    ProjectGraph ||--o{ DependencyLink : tracks

    CrossPageFinding }o--|{ EvidenceRecord : "cited by evidenceIds"
    CrossPageFinding }o--o| SharedComponentCluster : "links via componentClusterId"
    DesignIntentProfile ||--o{ DesignIntentTokenRule : defines
    DesignIntentProfile ||--o{ DesignerException : permits
    UserJourneyEvaluation }o--|| UserJourneyManifest : evaluates
    ProjectJobRecord ||--o| ExecutionTelemetry : records
```

### Prefixed Stable IDs & Explicit Ownership
Every core entity requires a prefixed immutable identifier (`prj_`, `rev_`, `page_`, `state_`, `edge_`, `intent_`, `irule_`, `comp_`, `fnd_`, `evd_`, `jrn_`, `jeval_`, `job_`, `tel_`, `exc_`) and embeds `ProjectOwnership` (`{ projectId, revisionId, ownerScope, workspaceKey? }`). `ProjectWorkspaceDocumentSchema.superRefine()` strictly rejects any record whose `projectId` diverges from the workspace root.

---

## 3. Key Design Decisions

1. **Four-State Epistemic & Coverage Separation (`ids.ts`):**
   - `EvaluationStatusSchema`: `'passed' | 'failed' | 'needs_review' | 'not_evaluated'`, paired orthogonally with `ApplicabilitySchema` (`'applicable' | 'not_applicable' | 'unknown'`).
   - `EvidenceRecordSchema` and `UserJourneyEvaluationSchema` enforce via `.superRefine()` that `not_evaluated` results cannot hide silent failures or claim `taskCompleted: true`; applicable skipped checks must record `notEvaluatedReason`.
2. **Designer Authority Over Optimization Constraints (`DesignIntentProfileSchema`):**
   - Separates `ProvenanceSourceKind`: `'observed' | 'inferred' | 'designer_approved' | 'designer_defined'`.
   - Enforces via `.superRefine()` that `constraintsOptimization: true` is invalid unless `approvalStatus === 'approved'` with both `approvedBy` and `approvedAt`.
3. **Validated Cache & Dependency Tracking (`CacheKeyDescriptorSchema`, `computeCacheKeyHash`):**
   - Cache keys hash canonicalized `{ projectId, revisionId, contentHash, dependencyHashes, routeOrPageId, stateId, viewportKey, browserEnvironment, intentProfileVersion, metricImplementationVersion, aiSettingsHash }`.
   - Any mutation to page HTML, a shared component dependency hash, viewport, metric version, or approved intent version deterministically invalidates the cached key.
4. **Safe Interactive Journey Guardrails (`UserJourneyManifestSchema`, `UserJourneyEvaluationSchema`):**
   - Requires explicit `preconditions`, `resetStrategy`, configurable thresholds (`configurableThresholds`), and `nonPaymentGuarantee: z.literal(true)`.
   - Marks `isScriptedAutomationTiming: z.literal(true)` and distinguishes `executionEnvironment` (`runnable_http` vs `static_snippet`) so unsupported snippet journeys report `not_evaluated` rather than false failures.
5. **Dual-Track Compatibility Without Immediate Pipeline Rewrite (`adapters.ts`):**
   - `adaptChecklistMetricDefinitions()` converts all 36 `CHECKLIST_METRICS` into `OperationalMetricMeta[]`.
   - `adaptChecklistSummaryToEvidence()` and `adaptBatchAuditReportToProjectSeed()` map Track A outputs without mutating `auto-iterate.ts` or `ChecklistWorkspace.tsx`.
   - `adaptLegacyAuditRunToProjectRecords()` preserves Track B `AuditRun` occurrences, `PilotMetricResult` skipped items, and `effectiveReviewDisposition()`.

---

## 4. Module Migration Boundaries (Deferred Beyond Sprint 1)

Task 5 deliberately stops at validated schemas, compatibility adapters, and fixture-backed unit tests. No existing persistence or pipeline code was altered:

| Target Boundary | Untouched in Sprint 1 (Current `v1.0-semester1`) | Planned Migration Phase & Action |
|---|---|---|
| **Server Persistence** | [`project-storage.ts`](file:///Users/mysteriouz/Projects/proof-ui-audit/src/lib/checklist/project-storage.ts) (IndexedDB) & [`db.ts`](file:///Users/mysteriouz/Projects/proof-ui-audit/src/lib/storage/db.ts) (`runs/*.json`) | **P0 (Project Map & Jobs):** Introduce atomic FS project store (`.proofui-data/projects/{projectId}/...`) reusing `db.ts` `atomicWriteFile` + mutex pattern; import legacy IndexedDB/AuditRun via `adapters.ts`. |
| **Background Job Orchestrator** | Synchronous `/api/checklist` & `/api/ai-redesign` routes (`maxDuration=300`) | **P0 (Job MVP):** Persist `ProjectJobRecord` checkpoints, bounded worker concurrency, cancellation, and reconnectable polling/streaming. |
| **Project Map & Intent** | [`ChecklistWorkspace.tsx`](file:///Users/mysteriouz/Projects/proof-ui-audit/src/components/ChecklistWorkspace.tsx) sequential loops & `/api/context/detect` | **P0:** Build static link graph extractor (`ProjectGraph`), `SharedComponentCluster` fingerprinting, and `DesignIntentProfile` approval workflow. |
| **Designer Review Report** | [`report-builder.ts`](file:///Users/mysteriouz/Projects/proof-ui-audit/src/lib/report/report-builder.ts) (Track B single `AuditRun` only) | **P0:** Render unified Web/JSON/Markdown report directly from `ProjectWorkspaceDocument` (no unvalidated single collapsed score). |
| **Capture-Once Browser & Cache** | [`dom-evaluators.ts`](file:///Users/mysteriouz/Projects/proof-ui-audit/src/lib/checklist/dom-evaluators.ts) & [`browser.ts`](file:///Users/mysteriouz/Projects/proof-ui-audit/src/lib/audit/browser.ts) (dual Chromium launch) | **P1:** Consolidate browser capture and wire `CacheKeyDescriptor` using `computeCacheKeyHash()` after measuring Task 4 baseline. |
| **Journey Runner & Global Optimization** | Not yet implemented | **P1:** Execute `UserJourneyManifest` over runnable HTTP fixtures producing `UserJourneyEvaluation` + `ExecutionTelemetry`, then coordinated staged candidate `ProjectRevision`. |
