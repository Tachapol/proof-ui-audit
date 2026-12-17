import { z } from 'zod';
import {
  BoundingBoxSchema,
  PrioritySchema,
  ReviewDispositionSchema,
  ViewportSchema,
} from '@/lib/schema/ux-issue';
import {
  ApplicabilitySchema,
  CacheKeyDescriptorSchema,
  ComponentClusterIdSchema,
  EvaluationStatusSchema,
  EvidenceIdSchema,
  ExceptionIdSchema,
  FindingIdSchema,
  IntentProfileIdSchema,
  IntentRuleIdSchema,
  JobIdSchema,
  JourneyEvalIdSchema,
  JourneyIdSchema,
  PageNodeIdSchema,
  ProjectIdSchema,
  ProjectOwnershipSchema,
  ProjectSchemaVersionSchema,
  ProvenanceSchema,
  RevisionIdSchema,
  Sha256HexSchema,
  StateNodeIdSchema,
  TelemetryIdSchema,
  TransitionEdgeIdSchema,
} from './ids';

// ==========================================
// 1. ProjectRevision
// ==========================================

export const SourceModeSchema = z.enum([
  'static_bundle',
  'runnable_http',
  'live_url',
  'hybrid',
]);
export type SourceMode = z.infer<typeof SourceModeSchema>;

export const PageContentManifestEntrySchema = z.object({
  pageId: PageNodeIdSchema,
  filename: z.string().min(1),
  routePath: z.string().min(1),
  contentHash: Sha256HexSchema,
  byteLength: z.number().int().nonnegative(),
});
export type PageContentManifestEntry = z.infer<typeof PageContentManifestEntrySchema>;

export const ProjectRevisionSchema = z.object({
  schemaVersion: ProjectSchemaVersionSchema,
  projectId: ProjectIdSchema,
  revisionId: RevisionIdSchema,
  parentRevisionId: RevisionIdSchema.optional(),
  kind: z.enum(['baseline', 'candidate', 'approved', 'rollback']),
  sourceMode: SourceModeSchema,
  status: z.enum(['draft', 'locked', 'staged', 'approved', 'rejected', 'rolled_back']),
  label: z.string().min(1),
  createdAt: z.string().datetime(),
  createdBy: z.string().min(1),
  lockedAt: z.string().datetime().optional(),
  frozenFixtureRef: z
    .object({
      fixtureId: z.string().min(1),
      version: z.string().min(1),
      bundleSha256: Sha256HexSchema,
      groundTruthSha256: Sha256HexSchema.optional(),
    })
    .optional(),
  contentManifest: z.array(PageContentManifestEntrySchema).min(1),
  bundleSha256: Sha256HexSchema,
});
export type ProjectRevision = z.infer<typeof ProjectRevisionSchema>;

// ==========================================
// 2. ProjectGraph
// ==========================================

export const PageCoverageSummarySchema = z.object({
  applicable: z.number().int().nonnegative(),
  passed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  needsReview: z.number().int().nonnegative(),
  notEvaluated: z.number().int().nonnegative(),
  notApplicable: z.number().int().nonnegative(),
});
export type PageCoverageSummary = z.infer<typeof PageCoverageSummarySchema>;

export const AuditCheckpointSchema = z.object({
  jobId: JobIdSchema,
  revisionId: RevisionIdSchema,
  completedAt: z.string().datetime(),
});
export type AuditCheckpoint = z.infer<typeof AuditCheckpointSchema>;

export const ProjectPageNodeSchema = z.object({
  pageId: PageNodeIdSchema,
  routePath: z.string().min(1),
  canonicalFilename: z.string().min(1).optional(),
  title: z.string().min(1),
  pageGoal: z.string().min(1).optional(),
  contentHash: Sha256HexSchema,
  sourceMode: SourceModeSchema,
  viewportsAudited: z.array(ViewportSchema).default([]),
  latestAuditCheckpoint: AuditCheckpointSchema.optional(),
  sharedComponentIds: z.array(ComponentClusterIdSchema).default([]),
  legacyAuditRefs: z
    .object({
      auditRunIds: z.array(z.string().min(1)).default([]),
      checklistPageHint: z.string().min(1).optional(),
    })
    .optional(),
  thumbnailRef: z.string().min(1).optional(),
  coverage: PageCoverageSummarySchema,
});
export type ProjectPageNode = z.infer<typeof ProjectPageNodeSchema>;

export const ProjectStateNodeSchema = z.object({
  stateId: StateNodeIdSchema,
  parentPageId: PageNodeIdSchema,
  stateKind: z.enum([
    'initial',
    'filtered',
    'cart_populated',
    'modal_open',
    'form_error',
    'submitted_confirmation',
    'custom',
  ]),
  label: z.string().min(1),
  triggerSelector: z.string().min(1).optional(),
  preconditions: z.array(z.string()).default([]),
  provenance: ProvenanceSchema,
});
export type ProjectStateNode = z.infer<typeof ProjectStateNodeSchema>;

export const ProjectTransitionEdgeSchema = z.object({
  edgeId: TransitionEdgeIdSchema,
  fromNodeId: z.string().min(1),
  toNodeId: z.string().min(1),
  targetKind: z.enum(['internal_page', 'state_transition', 'external_url', 'missing_target']),
  actionLabel: z.string().min(1),
  sourceSelector: z.string().min(1),
  hrefOrAction: z.string().min(1),
  prerequisites: z.array(z.string()).default([]),
  discoveryStatus: z.enum([
    'statically_discovered',
    'scripted_verified',
    'designer_defined',
  ]),
  verificationStatus: z.enum([
    'unverified',
    'verified_reachable',
    'confirmed_dead_end',
    'external_unchecked',
  ]),
  provenance: ProvenanceSchema,
});
export type ProjectTransitionEdge = z.infer<typeof ProjectTransitionEdgeSchema>;

export const DependencyLinkSchema = z.object({
  dependencyId: z.string().min(1),
  fromEntityId: z.string().min(1),
  toEntityId: z.string().min(1),
  dependencyType: z.enum([
    'shared_component',
    'design_token',
    'navigation_link',
    'journey_step',
    'state_mutation',
  ]),
  impactScope: z.enum(['page_local', 'cross_page', 'project_wide']),
});
export type DependencyLink = z.infer<typeof DependencyLinkSchema>;

export const ProjectGraphSchema = z
  .object({
    schemaVersion: ProjectSchemaVersionSchema,
    ownership: ProjectOwnershipSchema,
    graphVersion: z.number().int().positive(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    entryPageId: PageNodeIdSchema,
    pages: z.array(ProjectPageNodeSchema).min(1),
    states: z.array(ProjectStateNodeSchema).default([]),
    edges: z.array(ProjectTransitionEdgeSchema).default([]),
    dependencies: z.array(DependencyLinkSchema).default([]),
  })
  .superRefine((graph, ctx) => {
    const pageIds = new Set(graph.pages.map((p) => p.pageId));
    if (!pageIds.has(graph.entryPageId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['entryPageId'],
        message: `entryPageId "${graph.entryPageId}" does not match any page in ProjectGraph.pages.`,
      });
    }
    graph.states.forEach((st, idx) => {
      if (!pageIds.has(st.parentPageId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['states', idx, 'parentPageId'],
          message: `State "${st.stateId}" references missing parentPageId "${st.parentPageId}".`,
        });
      }
    });
  });
export type ProjectGraph = z.infer<typeof ProjectGraphSchema>;

// ==========================================
// 3. DesignIntentProfile
// ==========================================

export const DesignIntentTokenRuleSchema = z.object({
  ruleId: IntentRuleIdSchema,
  category: z.enum(['color', 'typography', 'spacing', 'radius', 'component', 'layout']),
  name: z.string().min(1),
  value: z.string().min(1),
  isDeliberateIntent: z.boolean(),
  provenance: ProvenanceSchema,
  evidenceIds: z.array(EvidenceIdSchema).default([]),
});
export type DesignIntentTokenRule = z.infer<typeof DesignIntentTokenRuleSchema>;

export const PageIntentRuleSchema = z.object({
  pageId: PageNodeIdSchema,
  pageGoal: z.string().min(1),
  primaryCtaIntent: z.string().min(1).optional(),
  allowedDeviations: z.array(z.string()).default([]),
  provenance: ProvenanceSchema,
  evidenceIds: z.array(EvidenceIdSchema).default([]),
});
export type PageIntentRule = z.infer<typeof PageIntentRuleSchema>;

export const DesignerExceptionSchema = z.object({
  exceptionId: ExceptionIdSchema,
  ruleId: IntentRuleIdSchema,
  scopePageIds: z.array(PageNodeIdSchema).min(1),
  selector: z.string().min(1).optional(),
  rationale: z.string().min(3),
  approvedBy: z.string().min(1),
  approvedAt: z.string().datetime(),
  expiresOnRevisionId: RevisionIdSchema.optional(),
});
export type DesignerException = z.infer<typeof DesignerExceptionSchema>;

export const DesignIntentProfileSchema = z
  .object({
    schemaVersion: ProjectSchemaVersionSchema,
    ownership: ProjectOwnershipSchema,
    intentProfileId: IntentProfileIdSchema,
    intentVersion: z.number().int().positive(),
    approvalStatus: z.enum(['draft', 'pending_review', 'approved', 'superseded']),
    constraintsOptimization: z.boolean(),
    approvedBy: z.string().min(1).optional(),
    approvedAt: z.string().datetime().optional(),
    updatedAt: z.string().datetime(),
    globalIntent: z.object({
      visualLanguage: z.string().min(1),
      brandKeywords: z.array(z.string().min(1)).default([]),
      targetAudience: z.string().min(1),
      businessGoals: z.array(z.string().min(1)).default([]),
      devicePriorities: z.array(z.string().min(1)).default([]),
      tokens: z.array(DesignIntentTokenRuleSchema).default([]),
      sharedNavigationContract: z
        .object({
          expectedLabels: z.array(z.string().min(1)).min(1),
          orderMatters: z.boolean().default(true),
          provenance: ProvenanceSchema,
          evidenceIds: z.array(EvidenceIdSchema).default([]),
        })
        .optional(),
    }),
    pageIntents: z.array(PageIntentRuleSchema).default([]),
    exceptions: z.array(DesignerExceptionSchema).default([]),
  })
  .superRefine((profile, ctx) => {
    if (profile.constraintsOptimization) {
      if (profile.approvalStatus !== 'approved') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['approvalStatus'],
          message:
            'Unapproved DesignIntentProfile cannot constrain optimization (approvalStatus must be "approved").',
        });
      }
      if (!profile.approvedBy || !profile.approvedAt) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['approvedBy'],
          message:
            'constraintsOptimization=true requires approvedBy and approvedAt metadata.',
        });
      }
    }
  });
export type DesignIntentProfile = z.infer<typeof DesignIntentProfileSchema>;

// ==========================================
// 4. SharedComponentCluster
// ==========================================

export const SharedComponentInstanceSchema = z.object({
  pageId: PageNodeIdSchema,
  selector: z.string().min(1),
  domHash: Sha256HexSchema,
  styleSignature: z.record(z.string()).default({}),
  matchesCanonical: z.boolean(),
  driftNotes: z.array(z.string()).default([]),
});
export type SharedComponentInstance = z.infer<typeof SharedComponentInstanceSchema>;

export const SharedComponentClusterSchema = z.object({
  schemaVersion: ProjectSchemaVersionSchema,
  ownership: ProjectOwnershipSchema,
  clusterId: ComponentClusterIdSchema,
  componentRole: z.enum([
    'header_nav',
    'footer',
    'primary_cta',
    'product_card',
    'form_control',
    'banner',
    'other',
  ]),
  label: z.string().min(1),
  structuralFingerprint: Sha256HexSchema,
  semanticSignature: z.string().min(1),
  canonicalTemplatePageId: PageNodeIdSchema.optional(),
  instances: z.array(SharedComponentInstanceSchema).min(1),
  provenance: ProvenanceSchema,
  cacheKey: CacheKeyDescriptorSchema.optional(),
});
export type SharedComponentCluster = z.infer<typeof SharedComponentClusterSchema>;

// ==========================================
// 5. EvidenceRecord
// ==========================================

export const EvidenceArtifactRefSchema = z.object({
  kind: z.enum(['screenshot', 'dom_snapshot', 'trace_zip', 'html_snippet', 'report']),
  pathOrUri: z.string().min(1),
  viewport: ViewportSchema.optional(),
  sha256: Sha256HexSchema.optional(),
});
export type EvidenceArtifactRef = z.infer<typeof EvidenceArtifactRefSchema>;

export const EvidenceRecordSchema = z
  .object({
    schemaVersion: ProjectSchemaVersionSchema,
    ownership: ProjectOwnershipSchema,
    evidenceId: EvidenceIdSchema,
    auditCheckpoint: AuditCheckpointSchema.optional(),
    evidenceKind: z.enum([
      'dom_measurement',
      'wcag_rule',
      'pilot_advisory',
      'screenshot_crop',
      'style_token_diff',
      'interaction_trace',
      'vlm_critique',
      'designer_note',
    ]),
    pageId: PageNodeIdSchema.optional(),
    stateId: StateNodeIdSchema.optional(),
    viewport: ViewportSchema.optional(),
    selector: z.string().min(1).optional(),
    boundingBox: BoundingBoxSchema.optional(),
    metricId: z.string().min(1),
    metricVersion: z.string().min(1),
    status: EvaluationStatusSchema,
    applicability: ApplicabilitySchema,
    notEvaluatedReason: z.string().min(1).optional(),
    observed: z.record(z.unknown()),
    expected: z.record(z.unknown()),
    measuredSummary: z.string().min(1),
    artifactRefs: z.array(EvidenceArtifactRefSchema).default([]),
    sandboxAnnotations: z.array(z.string()).default([]),
    provenance: ProvenanceSchema,
    cacheKey: CacheKeyDescriptorSchema.optional(),
  })
  .superRefine((ev, ctx) => {
    if (ev.auditCheckpoint && ev.auditCheckpoint.revisionId !== ev.ownership.revisionId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['auditCheckpoint', 'revisionId'],
        message: 'Audit checkpoint revision must match evidence ownership.',
      });
    }
    if (
      ev.status === 'not_evaluated' &&
      ev.applicability !== 'not_applicable' &&
      !ev.notEvaluatedReason
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['notEvaluatedReason'],
        message:
          'notEvaluatedReason is required when status="not_evaluated" and applicability is not "not_applicable".',
      });
    }
  });
export type EvidenceRecord = z.infer<typeof EvidenceRecordSchema>;

// ==========================================
// 6. CrossPageFinding
// ==========================================

export const CrossPageFindingSchema = z.object({
  schemaVersion: ProjectSchemaVersionSchema,
  ownership: ProjectOwnershipSchema,
  findingId: FindingIdSchema,
  findingScope: z.enum([
    'shared_component',
    'cross_page_consistency',
    'page_local',
    'journey',
  ]),
  category: z.string().min(1),
  metricIds: z.array(z.string().min(1)).min(1),
  title: z.string().min(1),
  description: z.string().min(1),
  status: EvaluationStatusSchema,
  applicability: ApplicabilitySchema,
  priority: PrioritySchema,
  priorityRationale: z.string().min(1),
  affectedPageIds: z.array(PageNodeIdSchema).min(1),
  affectedStateIds: z.array(StateNodeIdSchema).default([]),
  affectedJourneyIds: z.array(JourneyIdSchema).default([]),
  componentClusterId: ComponentClusterIdSchema.optional(),
  intentRuleId: IntentRuleIdSchema.optional(),
  evidenceIds: z.array(EvidenceIdSchema).min(1),
  proposedFix: z
    .object({
      summary: z.string().min(1),
      targetScope: z.enum(['shared_template', 'coordinated_pages', 'page_local']),
      recommendedCssOrPatch: z.string().optional(),
      verificationStatus: z.enum(['unverified', 'verified_resolved', 'verified_regressed']),
    })
    .optional(),
  provenance: ProvenanceSchema,
  designerReview: z
    .object({
      disposition: ReviewDispositionSchema,
      reason: z.string().min(1),
      reviewer: z.string().min(1),
      reviewedAt: z.string().datetime(),
    })
    .optional(),
  dependencyEntityIds: z.array(z.string().min(1)).default([]),
});
export type CrossPageFinding = z.infer<typeof CrossPageFindingSchema>;

// ==========================================
// 7. UserJourneyManifest
// ==========================================

export const UserJourneyStepSchema = z.object({
  stepNumber: z.number().int().positive(),
  pageId: PageNodeIdSchema,
  actionType: z.enum(['click', 'fill', 'select', 'navigate', 'assert']),
  selector: z.string().min(1),
  inputValue: z.string().optional(),
  expectedTransition: z.string().min(1),
});
export type UserJourneyStep = z.infer<typeof UserJourneyStepSchema>;

export const UserJourneyManifestSchema = z.object({
  schemaVersion: ProjectSchemaVersionSchema,
  ownership: ProjectOwnershipSchema,
  journeyId: JourneyIdSchema,
  manifestVersion: z.string().min(1),
  name: z.string().min(1),
  goal: z.string().min(1),
  startPageId: PageNodeIdSchema,
  startUrl: z.string().min(1),
  preconditions: z.array(z.string().min(1)).min(1),
  resetStrategy: z.enum(['query_param', 'window_hook', 'storage_clear', 'none']),
  allowedActions: z.array(z.enum(['click', 'fill', 'select', 'navigate', 'keyboard_tab'])).min(1),
  steps: z.array(UserJourneyStepSchema).min(1),
  configurableThresholds: z.object({
    maxIntentionalClicks: z.number().int().positive().optional(),
    maxPathLength: z.number().int().positive().optional(),
    maxDecisionAlternatives: z.number().int().positive().optional(),
    note: z.string().min(1),
  }),
  completionCriteria: z.object({
    destinationPageId: PageNodeIdSchema,
    requiredVisibleSelectors: z.array(z.string().min(1)).min(1),
    expectedAssertions: z.array(z.string().min(1)).min(1),
    nonPaymentGuarantee: z.literal(true),
  }),
  provenance: ProvenanceSchema,
});
export type UserJourneyManifest = z.infer<typeof UserJourneyManifestSchema>;

// ==========================================
// 8. UserJourneyEvaluation
// ==========================================

export const JourneyStepTraceSchema = z.object({
  stepNumber: z.number().int().positive(),
  pageId: PageNodeIdSchema,
  selector: z.string().min(1),
  status: EvaluationStatusSchema,
  urlAfterStep: z.string().min(1).optional(),
  screenshotRef: z.string().min(1).optional(),
  durationMs: z.number().nonnegative().optional(),
  note: z.string().optional(),
});
export type JourneyStepTrace = z.infer<typeof JourneyStepTraceSchema>;

export const InteractionMetricResultSchema = z.object({
  metricId: z.string().min(1),
  status: EvaluationStatusSchema,
  applicability: ApplicabilitySchema,
  measured: z.record(z.unknown()),
  threshold: z.record(z.unknown()).optional(),
  notEvaluatedReason: z.string().optional(),
  note: z.string().optional(),
});
export type InteractionMetricResult = z.infer<typeof InteractionMetricResultSchema>;

export const UserJourneyEvaluationSchema = z
  .object({
    schemaVersion: ProjectSchemaVersionSchema,
    ownership: ProjectOwnershipSchema,
    evaluationId: JourneyEvalIdSchema,
    journeyId: JourneyIdSchema,
    manifestVersion: z.string().min(1),
    executionEnvironment: z.enum([
      'runnable_http',
      'static_snippet',
      'file_offline',
      'live_url',
    ]),
    evaluatedAt: z.string().datetime(),
    overallStatus: EvaluationStatusSchema,
    notEvaluatedReason: z.string().min(1).optional(),
    taskCompleted: z.boolean().nullable(),
    intentionalActionCounts: z.object({
      clicks: z.number().int().nonnegative(),
      formEntries: z.number().int().nonnegative(),
      navigations: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
    }),
    pathEfficiencyRatio: z.number().positive().nullable(),
    scriptedDurationMs: z.number().nonnegative().nullable(),
    isScriptedAutomationTiming: z.literal(true),
    interactionMetrics: z.array(InteractionMetricResultSchema).default([]),
    stepTraces: z.array(JourneyStepTraceSchema).default([]),
    blockers: z.array(z.string()).default([]),
    evidenceIds: z.array(EvidenceIdSchema).default([]),
    provenance: ProvenanceSchema,
    cacheKey: CacheKeyDescriptorSchema.optional(),
  })
  .superRefine((ev, ctx) => {
    if (ev.overallStatus === 'not_evaluated') {
      if (!ev.notEvaluatedReason) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['notEvaluatedReason'],
          message: 'notEvaluatedReason is required when UserJourneyEvaluation overallStatus="not_evaluated".',
        });
      }
      if (ev.taskCompleted !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['taskCompleted'],
          message: 'taskCompleted must be null when overallStatus="not_evaluated".',
        });
      }
    }
    if (ev.overallStatus === 'passed' && ev.taskCompleted !== true) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['taskCompleted'],
        message: 'taskCompleted must be true when overallStatus="passed".',
      });
    }
  });
export type UserJourneyEvaluation = z.infer<typeof UserJourneyEvaluationSchema>;

// ==========================================
// 9. ProjectJobRecord
// ==========================================

export const JobTaskItemSchema = z.object({
  taskId: z.string().min(1),
  kind: z.enum([
    'build_graph',
    'extract_intent',
    'audit_page',
    'cross_page_diff',
    'run_journey',
    'plan_optimization',
    'optimize_page',
    'verify_candidate',
    'build_report',
  ]),
  targetId: z.string().min(1),
  dependsOnTaskIds: z.array(z.string().min(1)).default([]),
  status: z.enum(['pending', 'running', 'completed', 'failed', 'skipped', 'cancelled']),
  attemptCount: z.number().int().nonnegative(),
  maxAttempts: z.number().int().positive(),
  checkpointRef: z.string().min(1).optional(),
  cacheHit: z.boolean(),
  startedAt: z.string().datetime().optional(),
  completedAt: z.string().datetime().optional(),
  error: z.string().optional(),
});
export type JobTaskItem = z.infer<typeof JobTaskItemSchema>;

export const ProjectJobRecordSchema = z.object({
  schemaVersion: ProjectSchemaVersionSchema,
  ownership: ProjectOwnershipSchema,
  jobId: JobIdSchema,
  mode: z.enum([
    'quick_audit',
    'full_project_audit',
    'project_optimize',
    'journey_only',
    'report_export',
  ]),
  scope: z.object({
    targetType: z.enum(['project', 'selected_pages', 'selected_journey']),
    pageIds: z.array(PageNodeIdSchema).default([]),
    journeyIds: z.array(JourneyIdSchema).default([]),
  }),
  status: z.enum([
    'queued',
    'running',
    'completed',
    'completed_partial',
    'failed',
    'cancelled',
  ]),
  lockedRevisionId: RevisionIdSchema,
  lockedIntentVersion: z.number().int().positive().optional(),
  idempotencyKey: z.string().min(8),
  createdAt: z.string().datetime(),
  startedAt: z.string().datetime().optional(),
  completedAt: z.string().datetime().optional(),
  cancellationRequestedAt: z.string().datetime().optional(),
  tasks: z.array(JobTaskItemSchema).default([]),
  coverage: z.object({
    totalTasks: z.number().int().nonnegative(),
    completedTasks: z.number().int().nonnegative(),
    failedTasks: z.number().int().nonnegative(),
    skippedTasks: z.number().int().nonnegative(),
  }),
  telemetryId: TelemetryIdSchema.optional(),
  outputRevisionId: RevisionIdSchema.optional(),
  reportRef: z.string().min(1).optional(),
});
export type ProjectJobRecord = z.infer<typeof ProjectJobRecordSchema>;

// ==========================================
// 10. ExecutionTelemetry
// ==========================================

export const ExecutionTelemetrySchema = z.object({
  schemaVersion: ProjectSchemaVersionSchema,
  ownership: ProjectOwnershipSchema,
  telemetryId: TelemetryIdSchema,
  jobId: JobIdSchema.optional(),
  workloadKind: z.string().min(1),
  condition: z.enum(['cold', 'warm', 'production']),
  recordedAt: z.string().datetime(),
  timing: z.object({
    queueWaitMs: z.number().nonnegative(),
    captureAndAuditMs: z.number().nonnegative(),
    aiInferenceMs: z.number().nonnegative(),
    verificationMs: z.number().nonnegative(),
    totalWallMs: z.number().nonnegative(),
    timeToFirstResultMs: z.number().nonnegative().nullable(),
  }),
  browser: z.object({
    browserLaunches: z.number().int().nonnegative(),
    contextsCreated: z.number().int().nonnegative(),
    pageNavigations: z.number().int().nonnegative(),
    screenshotsCaptured: z.number().int().nonnegative(),
    externalCdnRequests: z.number().int().nonnegative().default(0),
  }),
  ai: z.object({
    requestCount: z.number().int().nonnegative(),
    retryCount: z.number().int().nonnegative(),
    fallbackCount: z.number().int().nonnegative(),
    promptTokens: z.number().int().nonnegative(),
    completionTokens: z.number().int().nonnegative(),
    totalTokens: z.number().int().nonnegative(),
    costUsd: z.number().nonnegative().nullable(),
  }),
  cache: z.object({
    hits: z.number().int().nonnegative(),
    misses: z.number().int().nonnegative(),
    invalidations: z.number().int().nonnegative(),
  }),
  memory: z.object({
    peakServerRssMb: z.number().nonnegative().nullable(),
    peakTreeRssMb: z.number().nonnegative().nullable(),
    peakChildProcessCount: z.number().int().nonnegative().nullable(),
  }),
  environmentSnapshot: z
    .object({
      os: z.string().min(1).optional(),
      cpu: z.string().min(1).optional(),
      ramGb: z.number().positive().optional(),
      nodeVersion: z.string().min(1).optional(),
      chromiumVersion: z.string().min(1).optional(),
    })
    .optional(),
});
export type ExecutionTelemetry = z.infer<typeof ExecutionTelemetrySchema>;

// ==========================================
// 11. Root ProjectWorkspaceDocument
// ==========================================

export const ProjectWorkspaceDocumentSchema = z
  .object({
    schemaVersion: ProjectSchemaVersionSchema,
    projectId: ProjectIdSchema,
    projectName: z.string().min(1),
    revision: ProjectRevisionSchema,
    graph: ProjectGraphSchema,
    intentProfile: DesignIntentProfileSchema.optional(),
    sharedComponents: z.array(SharedComponentClusterSchema).default([]),
    evidence: z.array(EvidenceRecordSchema).default([]),
    findings: z.array(CrossPageFindingSchema).default([]),
    journeyManifests: z.array(UserJourneyManifestSchema).default([]),
    journeyEvaluations: z.array(UserJourneyEvaluationSchema).default([]),
    jobs: z.array(ProjectJobRecordSchema).default([]),
    telemetry: z.array(ExecutionTelemetrySchema).default([]),
  })
  .superRefine((doc, ctx) => {
    const checkProject = (actualProjectId: string, path: (string | number)[]) => {
      if (actualProjectId !== doc.projectId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path,
          message: `Cross-project ownership mismatch: expected "${doc.projectId}", received "${actualProjectId}".`,
        });
      }
    };

    checkProject(doc.revision.projectId, ['revision', 'projectId']);
    checkProject(doc.graph.ownership.projectId, ['graph', 'ownership', 'projectId']);
    if (doc.intentProfile) {
      checkProject(doc.intentProfile.ownership.projectId, ['intentProfile', 'ownership', 'projectId']);
    }
    doc.sharedComponents.forEach((c, i) =>
      checkProject(c.ownership.projectId, ['sharedComponents', i, 'ownership', 'projectId'])
    );
    doc.evidence.forEach((e, i) =>
      checkProject(e.ownership.projectId, ['evidence', i, 'ownership', 'projectId'])
    );
    doc.findings.forEach((f, i) =>
      checkProject(f.ownership.projectId, ['findings', i, 'ownership', 'projectId'])
    );
    doc.journeyManifests.forEach((j, i) =>
      checkProject(j.ownership.projectId, ['journeyManifests', i, 'ownership', 'projectId'])
    );
    doc.journeyEvaluations.forEach((je, i) =>
      checkProject(je.ownership.projectId, ['journeyEvaluations', i, 'ownership', 'projectId'])
    );
    doc.jobs.forEach((job, i) =>
      checkProject(job.ownership.projectId, ['jobs', i, 'ownership', 'projectId'])
    );
    doc.telemetry.forEach((t, i) =>
      checkProject(t.ownership.projectId, ['telemetry', i, 'ownership', 'projectId'])
    );
  });
export type ProjectWorkspaceDocument = z.infer<typeof ProjectWorkspaceDocumentSchema>;
