import { z } from 'zod';
import {
  ActionCountsSchema,
  ClickBudgetEvaluationSchema,
  DecisionCandidateSchema,
  DecisionComplexityEvaluationSchema,
  DecisionPointNotEvaluatedCodeSchema,
  DecisionScopeDescriptorSchema,
  GoalVerificationSchema,
  JourneyActionTypeSchema,
  JourneyArtifactIdSchema,
  JourneyContractVersionSchema,
  JourneyIntegrityFailureSchema,
  JourneyReasonCodeSchema,
  JourneyRunLifecycleStatusSchema,
  JourneyRunReceiptSchema,
  JourneyRunnerVersionSchema,
  JourneyStepArtifactSchema,
  JourneyStepTraceRecordSchema,
  JourneyViewportSchema,
  UnsuccessfulAttemptSchema,
  ViewportRunIdSchema,
} from '../journey/contract';

const ScreenshotReferenceSchema = z.object({
  status: z.enum([
    'verified', 'screenshot_missing', 'artifact_integrity_mismatch',
    'not_captured', 'not_requested', 'step_not_reached', 'screenshot_binding_unavailable',
  ]),
  artifactId: JourneyArtifactIdSchema.nullable(),
  href: z.string().nullable(),
  sha256: JourneyStepArtifactSchema.shape.sha256.nullable(),
});

export const InteractiveJourneyReportSchema = z.object({
  provenance: JourneyRunReceiptSchema.pick({
    projectId: true, revisionId: true, runId: true, journeyId: true, manifestVersion: true,
    bundleSha256: true, renderMode: true, completedAt: true,
  }).extend({
    contractVersion: JourneyContractVersionSchema,
    runnerVersion: JourneyRunnerVersionSchema,
    viewportRunId: ViewportRunIdSchema,
    viewport: JourneyViewportSchema,
    viewportKey: z.string(),
    status: JourneyRunLifecycleStatusSchema,
  }),
  name: z.string(),
  goal: z.string(),
  observed: z.object({
    outcome: z.enum(['passed', 'failed', 'not_evaluated']),
    taskCompleted: z.boolean().nullable(),
    unavailableReason: JourneyReasonCodeSchema.nullable(),
    intentionalClickCount: z.number().int().nonnegative(),
    attemptedActions: ActionCountsSchema,
    completedActions: ActionCountsSchema,
    unsuccessfulAttempts: z.array(UnsuccessfulAttemptSchema.omit({ detail: true })),
    clickBudget: ClickBudgetEvaluationSchema.omit({ note: true }),
    totalDurationMs: z.number().nonnegative().nullable(),
    nonPaymentGuard: z.enum(['verified', 'violated', 'unverified']),
    blockedMutationAttempts: z.number().int().nonnegative(),
    goalVerification: GoalVerificationSchema.omit({ reason: true }),
    goalReason: JourneyReasonCodeSchema.nullable(),
    decisionComplexity: DecisionComplexityEvaluationSchema.omit({ interpretation: true }).extend({
      observed: DecisionComplexityEvaluationSchema.shape.observed.omit({ perStep: true }),
    }),
    steps: z.array(z.object({
      stepNumber: z.number().int().positive(),
      stepId: z.string(),
      actionLabel: z.string(),
      actionType: JourneyActionTypeSchema,
      selector: z.string(),
      expected: z.object({
        filename: z.string(),
        role: z.string(),
        name: z.string(),
        destination: z.string(),
        transition: z.string(),
      }),
      trace: JourneyStepTraceRecordSchema.pick({
        actionAttempted: true, actionDispatched: true, actionCompleted: true, status: true,
        observedRole: true, observedAccessibleName: true, stateBeforeFingerprint: true,
        stateAfterFingerprint: true, statePreserved: true, servedContentSha256: true, durationMs: true,
      }).extend({
        beforePath: z.string().nullable(),
        afterPath: z.string().nullable(),
        reason: JourneyReasonCodeSchema.nullable(),
      }).nullable(),
      decision: z.object({
        scope: DecisionScopeDescriptorSchema.nullable(),
        scopeResolution: z.object({ resolved: z.boolean(), matchCount: z.number(), visible: z.boolean() }).nullable(),
        status: z.enum(['observed', 'not_evaluated']),
        reason: DecisionPointNotEvaluatedCodeSchema.nullable(),
        eligibleChoiceCount: z.number().int().nonnegative().nullable(),
        index: z.number().nonnegative().nullable(),
        decisionPointId: z.string().nullable(),
        capturedAt: z.string().datetime().nullable(),
        stateFingerprint: JourneyStepTraceRecordSchema.shape.stateBeforeFingerprint,
        candidates: z.array(DecisionCandidateSchema.omit({ href: true, reasonDetail: true })),
      }),
      beforeScreenshot: ScreenshotReferenceSchema,
      afterScreenshot: ScreenshotReferenceSchema,
    })),
    integrityFailures: z.array(JourneyIntegrityFailureSchema.omit({ detail: true })),
  }),
  interpretation: z.object({
    isMeasuredFact: z.literal(false),
    hasPolicyOrPassFailForce: z.literal(false),
    notes: z.array(z.string()),
  }),
});

export type InteractiveJourneyReport = z.infer<typeof InteractiveJourneyReportSchema>;
