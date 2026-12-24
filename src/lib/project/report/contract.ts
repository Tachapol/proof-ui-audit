import { z } from 'zod';
import {
  PageNodeIdSchema,
  ProjectIdSchema,
  RevisionIdSchema,
  JobIdSchema,
  Sha256HexSchema,
} from '../ids';
import {
  CtaPolicyVersionSchema,
  type ApiCaptureSetSummary,
  type ApiObservation,
  type CtaPolicyVersion,
  type IntegrityFailure,
  type IntentEvaluationResponse,
} from '../intent/policy-contract';
import { SetIdSchema } from '../intent/contract';
import { PageCoverageSummarySchema, SourceModeSchema } from '../schema';
import { PrioritySchema } from '@/lib/schema/ux-issue';

import { InteractiveJourneyReportSchema } from './journey-contract';

export const EVALUATION_REPORT_CONTRACT_VERSION = 'proofui.evaluation-report/1.0.0' as const;

export const ReportPageAuditStatusSchema = z.enum([
  'completed',
  'completed_partial',
  'running',
  'queued',
  'failed',
  'cancelled',
  'not_evaluated',
]);
export type ReportPageAuditStatus = z.infer<typeof ReportPageAuditStatusSchema>;

export const ReportApprovedPolicyStatusSchema = z.enum([
  'evaluated_applicable',
  'evaluated_not_applicable',
  'not_selected',
]);
export type ReportApprovedPolicyStatus = z.infer<typeof ReportApprovedPolicyStatusSchema>;

export const ReportRecommendationSourceDomainSchema = z.enum([
  'page_audit_wcag',
  'page_audit_advisory',
  'cta_intent_policy',
  'cta_intent_advisory',
  'evidence_integrity',
]);
export type ReportRecommendationSourceDomain = z.infer<typeof ReportRecommendationSourceDomainSchema>;

export const ReportPageMetricSchema = z.object({
  metricId: z.string().min(1),
  title: z.string().min(1),
  pillar: z.string().min(1),
  group: z.string().min(1),
  criterion: z.string().min(1),
  priority: PrioritySchema,
  status: z.enum(['pass', 'fail', 'needsReview', 'notApplicable', 'notEvaluated']),
  applicability: z.enum(['applicable', 'not_applicable', 'unknown']),
  viewport: z.string().min(1),
  affectedCount: z.number().int().nonnegative(),
  measuredSummary: z.string(),
  recommendation: z.string(),
  samples: z.array(z.string()),
});
export type ReportPageMetric = z.infer<typeof ReportPageMetricSchema>;

export const ReportPageAuditEntrySchema = z.object({
  pageId: PageNodeIdSchema,
  routePath: z.string().min(1),
  title: z.string().min(1),
  taskStatus: z.enum([
    'pending',
    'running',
    'completed',
    'failed',
    'skipped',
    'cancelled',
    'not_in_job_scope',
  ]),
  attemptCount: z.number().int().nonnegative(),
  error: z.string().nullable(),
  checkpoint: z
    .object({
      jobId: JobIdSchema,
      revisionId: RevisionIdSchema,
      completedAt: z.string().datetime(),
    })
    .nullable(),
  coverage: PageCoverageSummarySchema.nullable(),
  metrics: z.array(ReportPageMetricSchema),
});
export type ReportPageAuditEntry = z.infer<typeof ReportPageAuditEntrySchema>;

export const ReportObservedTokenSchema = z.object({
  key: z.string().min(1),
  normalized: z.string().nullable(),
  computed: z.string(),
  verified: z.boolean(),
  slotCount: z.number().int().nonnegative(),
  locations: z.array(
    z.object({
      observationId: z.string().min(1),
      route: z.string().min(1),
      viewportKey: z.string().min(1),
      browserRole: z.string().nullable(),
      workflowAction: z.string().nullable(),
      accessibleName: z.string().nullable(),
    }),
  ),
});
export type ReportObservedToken = z.infer<typeof ReportObservedTokenSchema>;

export const ReportRecommendationSchema = z.object({
  id: z.string().min(1),
  priority: PrioritySchema,
  sourceDomain: ReportRecommendationSourceDomainSchema,
  isWcagResult: z.boolean(),
  status: z.string().min(1),
  title: z.string().min(1),
  summary: z.string().min(1),
  criterionOrRule: z.string().min(1),
  affectedPages: z.array(
    z.object({
      pageId: z.string().min(1),
      routePath: z.string().min(1),
    }),
  ),
  evidenceRefs: z.array(z.string().min(1)),
  recommendation: z.string().min(1),
  rationale: z.string().min(1),
});
export type ReportRecommendation = z.infer<typeof ReportRecommendationSchema>;

export const ReportCaptureSetMetaSchema = z.object({
  captureSetId: SetIdSchema,
  status: z.enum(['queued', 'running', 'completed', 'partial', 'failed', 'interrupted']),
  bundleSha256: Sha256HexSchema.nullable(),
  stateId: z.string().min(1),
  renderMode: z.literal('frozen_original_http'),
  producerVersions: z.array(z.string()),
  workflowMappingVersion: z.string().min(1),
  summary: z.object({
    planned: z.number().int().nonnegative(),
    attempted: z.number().int().nonnegative(),
    verified: z.number().int().nonnegative(),
    needsReview: z.number().int().nonnegative(),
    notEvaluated: z.number().int().nonnegative(),
    integrityFailures: z.number().int().nonnegative(),
  }),
  timings: z
    .object({
      fixtureVerificationMs: z.number().nonnegative(),
      chromiumLaunchMs: z.number().nonnegative(),
      chromiumLaunches: z.number().int().nonnegative(),
      sessionMs: z.number().nonnegative(),
      attemptedSlots: z.number().int().nonnegative(),
      blockedRequests: z.number().int().nonnegative(),
    })
    .nullable(),
  createdAt: z.string().nullable(),
  completedAt: z.string().nullable(),
});
export type ReportCaptureSetMeta = z.infer<typeof ReportCaptureSetMetaSchema>;

export const ReportJourneyEvaluationEntrySchema = z.object({
  evaluationId: z.string().min(1),
  journeyId: z.string().min(1),
  manifestVersion: z.string().min(1),
  executionEnvironment: z.string().min(1),
  evaluatedAt: z.string().datetime(),
  overallStatus: z.enum(['passed', 'failed', 'needs_review', 'not_evaluated']),
  notEvaluatedReason: z.string().nullable(),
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
  blockers: z.array(z.string()),
});
export type ReportJourneyEvaluationEntry = z.infer<typeof ReportJourneyEvaluationEntrySchema>;

export const DesignerEvaluationReportSchema = z.object({
  contractVersion: z.literal(EVALUATION_REPORT_CONTRACT_VERSION),
  generatedAt: z.string().datetime(),
  project: z.object({
    projectId: ProjectIdSchema,
    projectName: z.string().min(1),
    revisionId: RevisionIdSchema,
    revisionStatus: z.enum(['draft', 'locked', 'staged', 'approved', 'rejected', 'rolled_back']),
    revisionLabel: z.string().min(1),
    sourceMode: SourceModeSchema,
    lockedAt: z.string().datetime().nullable(),
    bundleSha256: Sha256HexSchema,
    frozenFixtureRef: z
      .object({
        fixtureId: z.string().min(1),
        version: z.string().min(1),
        bundleSha256: Sha256HexSchema,
        groundTruthSha256: Sha256HexSchema.optional(),
      })
      .nullable(),
  }),
  selection: z.object({
    revisionId: RevisionIdSchema,
    jobId: JobIdSchema.nullable(),
    captureSetId: SetIdSchema.nullable(),
    policyVersion: z.number().int().positive().nullable(),
  }),
  invariants: z.object({
    hasCollapsedCompositeScore: z.literal(false),
    isReadOnly: z.literal(true),
    constraintsOptimization: z.literal(false),
    ctaIntentIsWcagResult: z.literal(false),
  }),
  executiveSummary: z.object({
    totalPages: z.number().int().nonnegative(),
    pagesAuditedInSelectedJob: z.number().int().nonnegative(),
    pageAuditStatus: ReportPageAuditStatusSchema,
    pageAuditCoverage: PageCoverageSummarySchema,
    ctaIntentStatus: z.enum(['evaluated', 'not_evaluated']),
    ctaIntentSlotSummary: z.custom<ApiCaptureSetSummary>().nullable(),
    approvedPolicyStatus: ReportApprovedPolicyStatusSchema,
    approvedPolicyVersion: z.number().int().positive().nullable(),
    policyHistoryCount: z.number().int().nonnegative(),
    latestPolicyVersion: z.number().int().nonnegative(),
    journeyEvaluationStatus: z.enum(['evaluated', 'not_evaluated']),
    recommendationCounts: z.object({
      P0: z.number().int().nonnegative(),
      P1: z.number().int().nonnegative(),
      P2: z.number().int().nonnegative(),
      P3: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
    }),
    integrityFailureCount: z.number().int().nonnegative(),
  }),
  projectMap: z.object({
    entryPageId: PageNodeIdSchema,
    graphVersion: z.number().int().positive(),
    pages: z.array(
      z.object({
        pageId: PageNodeIdSchema,
        routePath: z.string().min(1),
        canonicalFilename: z.string().nullable(),
        title: z.string().min(1),
        pageGoal: z.string().nullable(),
        contentHash: Sha256HexSchema,
        sourceMode: SourceModeSchema,
        sharedComponentIds: z.array(z.string()),
        latestAuditCheckpoint: z
          .object({
            jobId: JobIdSchema,
            revisionId: RevisionIdSchema,
            completedAt: z.string().datetime(),
          })
          .nullable(),
        storedCoverage: PageCoverageSummarySchema,
        selectedJobStatus: z.enum([
          'pending',
          'running',
          'completed',
          'failed',
          'skipped',
          'cancelled',
          'not_in_job_scope',
          'no_job_selected',
        ]),
        selectedJobCoverage: PageCoverageSummarySchema.nullable(),
      }),
    ),
    edgeSummary: z.object({
      total: z.number().int().nonnegative(),
      byTargetKind: z.record(z.number().int().nonnegative()),
      byDiscoveryStatus: z.record(z.number().int().nonnegative()),
      byVerificationStatus: z.record(z.number().int().nonnegative()),
    }),
    edges: z.array(
      z.object({
        edgeId: z.string().min(1),
        fromNodeId: z.string().min(1),
        toNodeId: z.string().min(1),
        targetKind: z.string().min(1),
        actionLabel: z.string().min(1),
        hrefOrAction: z.string().min(1),
        discoveryStatus: z.string().min(1),
        verificationStatus: z.string().min(1),
      }),
    ),
    sharedComponents: z.array(
      z.object({
        clusterId: z.string().min(1),
        componentRole: z.string().min(1),
        label: z.string().min(1),
        instanceCount: z.number().int().nonnegative(),
        driftCount: z.number().int().nonnegative(),
      }),
    ),
  }),
  pageAudit: z.object({
    status: z.enum(['evaluated', 'not_evaluated']),
    notEvaluatedReason: z.string().nullable(),
    job: z
      .object({
        jobId: JobIdSchema,
        mode: z.string().min(1),
        status: z.enum([
          'queued',
          'running',
          'completed',
          'completed_partial',
          'failed',
          'cancelled',
        ]),
        lockedRevisionId: RevisionIdSchema,
        targetType: z.string().min(1),
        scopedPageCount: z.number().int().nonnegative(),
        coverage: z.object({
          totalTasks: z.number().int().nonnegative(),
          completedTasks: z.number().int().nonnegative(),
          failedTasks: z.number().int().nonnegative(),
          skippedTasks: z.number().int().nonnegative(),
        }),
        createdAt: z.string().datetime(),
        startedAt: z.string().datetime().nullable(),
        completedAt: z.string().datetime().nullable(),
      })
      .nullable(),
    pages: z.array(ReportPageAuditEntrySchema),
  }),
  ctaIntent: z.object({
    status: z.enum(['evaluated', 'not_evaluated']),
    notEvaluatedReason: z.string().nullable(),
    isWcagResult: z.literal(false),
    constraintsOptimization: z.literal(false),
    captureSet: ReportCaptureSetMetaSchema.nullable(),
    observedTokens: z.array(ReportObservedTokenSchema),
    evaluation: z.custom<IntentEvaluationResponse>().nullable(),
    observations: z.array(
      z.custom<ApiObservation>(
        (value) =>
          typeof value === 'object' &&
          value !== null &&
          'observationId' in value &&
          'captureId' in value,
      ),
    ),
    integrityFailures: z.array(
      z.custom<IntegrityFailure>(
        (value) =>
          typeof value === 'object' &&
          value !== null &&
          'observationId' in value &&
          'artifactId' in value &&
          'code' in value,
      ),
    ),
    selectedPolicy: CtaPolicyVersionSchema.nullable(),
    policyHistory: z.object({
      latestVersion: z.number().int().nonnegative(),
      totalVersions: z.number().int().nonnegative(),
      versions: z.array(CtaPolicyVersionSchema),
    }),
    coverage: z
      .object({
        observedCapture: z.object({
          planned: z.number().int().nonnegative(),
          attempted: z.number().int().nonnegative(),
          verified: z.number().int().nonnegative(),
          ambiguous: z.number().int().nonnegative(),
          unavailable: z.number().int().nonnegative(),
          integrityFailures: z.number().int().nonnegative(),
          cohortSlots: z.number().int().nonnegative(),
          excludedNonCohortSlots: z.number().int().nonnegative(),
        }),
        policyEvaluation: z.object({
          mode: z.enum(['observations_only', 'policy_evaluated']),
          policyVersion: z.number().int().positive().nullable(),
          applicableViewports: z.number().int().nonnegative(),
          inapplicableViewports: z.number().int().nonnegative(),
          evaluatedSlots: z.number().int().nonnegative(),
          conforms: z.number().int().nonnegative(),
          approvedExceptions: z.number().int().nonnegative(),
          policyViolations: z.number().int().nonnegative(),
          notEvaluated: z.number().int().nonnegative(),
          notApplicable: z.number().int().nonnegative(),
        }),
      })
      .nullable()
      .optional(),
    policyFindings: z
      .object({
        violations: z.array(
          z.object({
            observationId: z.string().min(1),
            pageId: z.string().min(1),
            route: z.string().min(1),
            viewportKey: z.string().min(1),
            policyVersion: z.number().int().positive(),
            ruleId: z.string().nullable(),
            targetColor: z.string().nullable(),
            observedColor: z.string().nullable(),
          }),
        ),
        scopedExceptions: z.array(
          z.object({
            exceptionId: z.string().min(1),
            ruleId: z.string().min(1),
            introducedInPolicyVersion: z.number().int().positive().nullable(),
            activePolicyVersion: z.number().int().positive(),
            observationId: z.string().min(1),
            pageId: z.string().min(1),
            route: z.string().min(1),
            viewportKey: z.string().min(1),
            targetColor: z.string().nullable(),
            allowedColor: z.string().nullable(),
            observedColor: z.string().nullable(),
            rationale: z.string().nullable(),
            approvedBy: z.string().nullable(),
            approvedAt: z.string().nullable(),
          }),
        ),
      })
      .nullable()
      .optional(),
  }),
  userJourneys: z.object({
    status: z.enum(['evaluated', 'not_evaluated']),
    notEvaluatedReason: z.string().nullable(),
    manifestsCount: z.number().int().nonnegative(),
    evaluations: z.array(ReportJourneyEvaluationEntrySchema),
    interactive: InteractiveJourneyReportSchema.optional(),
  }),
  prioritizedRecommendations: z.array(ReportRecommendationSchema),
  disclaimers: z.array(z.string().min(1)),
  limitations: z.array(z.string().min(1)),
});

export type DesignerEvaluationReport = z.infer<typeof DesignerEvaluationReportSchema>;

// Re-export helpers for downstream consumers
export type {
  ApiObservation,
  CtaPolicyVersion,
  IntegrityFailure,
  IntentEvaluationResponse,
};
