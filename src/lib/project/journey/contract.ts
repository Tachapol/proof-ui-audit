import { z } from 'zod';
import {
  PageNodeIdSchema,
  ProjectIdSchema,
  RevisionIdSchema,
  Sha256HexSchema,
  StateNodeIdSchema,
} from '../ids';
import {
  defaultScreenshotLimit,
  ViewportSchema,
  viewports,
  type CaptureViewport,
} from '../intent/contract';

export const JOURNEY_CONTRACT_VERSION_M1 = 'proofui.user-journey/1.0.0' as const;
export const JOURNEY_CONTRACT_VERSION = 'proofui.user-journey/1.1.0' as const;
export const JourneyContractVersionSchema = z.enum([
  JOURNEY_CONTRACT_VERSION_M1,
  JOURNEY_CONTRACT_VERSION,
]);
export type JourneyContractVersion = z.infer<typeof JourneyContractVersionSchema>;

export const JOURNEY_RUNNER_VERSION_M1 = 'journey-playwright/1.0.0' as const;
export const JOURNEY_RUNNER_VERSION = 'journey-playwright/1.1.0' as const;
export const JourneyRunnerVersionSchema = z.enum([
  JOURNEY_RUNNER_VERSION_M1,
  JOURNEY_RUNNER_VERSION,
]);
export type JourneyRunnerVersion = z.infer<typeof JourneyRunnerVersionSchema>;

export const DECISION_COMPLEXITY_METRIC_ID = 'hick-inspired-decision-complexity' as const;
export const DECISION_COMPLEXITY_METRIC_VERSION = 'hick-proxy/1.0.0' as const;
export const HICK_1952_DOI = '10.1080/17470215208416600' as const;
export const HICK_1952_CITATION =
  'Hick, W. E. (1952). On the rate of gain of information. Quarterly Journal of Experimental Psychology, 4(1), 11-26.';

export const CHECKOUT_JOURNEY_ID = 'jrn_checkout_v1' as const;
export const EMPTY_CART_STATE_ID = 'state_cart_empty_v1' as const;
export const DEFAULT_CHECKOUT_CLICK_BUDGET = 3 as const;
export const DEFAULT_JOURNEY_SCREENSHOT_LIMIT = defaultScreenshotLimit;
export const DEFERRED_JOURNEY_METRICS = [] as const;

export const prescribedJourneyViewports = viewports;
export const JourneyViewportSchema = ViewportSchema;
export type JourneyViewport = CaptureViewport;

const uuidV4Pattern = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export const JourneyRunIdSchema = z.string().regex(new RegExp(`^jrun_${uuidV4Pattern}$`));
export const ViewportRunIdSchema = z.string().regex(new RegExp(`^jvpr_${uuidV4Pattern}$`));
export const JourneyArtifactIdSchema = z.string().regex(new RegExp(`^jart_${uuidV4Pattern}$`));
export const DecisionPointIdSchema = z.string().regex(new RegExp(`^dp_${uuidV4Pattern}$`));

export type JourneyRunId = z.infer<typeof JourneyRunIdSchema>;
export type ViewportRunId = z.infer<typeof ViewportRunIdSchema>;
export type JourneyArtifactId = z.infer<typeof JourneyArtifactIdSchema>;
export type DecisionPointId = z.infer<typeof DecisionPointIdSchema>;

export const journeyViewportKey = (vp: Pick<JourneyViewport, 'width' | 'height' | 'deviceScaleFactor'>) =>
  `${vp.width}x${vp.height}@${vp.deviceScaleFactor}`;

export const BenchCartItemSchema = z.object({
  sku: z.string().min(1),
  quantity: z.number().int().nonnegative(),
  glaze: z.string().min(1),
});
export type BenchCartItem = z.infer<typeof BenchCartItemSchema>;

export const BenchCartStateSchema = z.object({
  version: z.string().min(1),
  items: z.array(BenchCartItemSchema),
  promoCode: z.string(),
  shippingMethod: z.enum(['standard', 'express']),
  lastOrderId: z.string().nullable(),
});
export type BenchCartState = z.infer<typeof BenchCartStateSchema>;

export const JourneyFailureCodeSchema = z.enum([
  'action_missing',
  'action_not_visible',
  'action_disabled',
  'action_role_mismatch',
  'action_click_failed',
  'state_transition_failed',
  'state_not_preserved',
  'unexpected_destination',
  'goal_condition_failed',
  'click_budget_exceeded',
  'non_payment_guard_violated',
]);
export type JourneyFailureCode = z.infer<typeof JourneyFailureCodeSchema>;

export const JourneyNotEvaluatedCodeSchema = z.enum([
  'frozen_fixture_unavailable',
  'frozen_fixture_integrity_mismatch',
  'revision_ownership_mismatch',
  'viewport_mismatch',
  'initial_state_unverified',
  'served_bytes_mismatch',
  'browser_launch_failed',
  'execution_interrupted',
  'execution_timeout',
  'artifact_integrity_mismatch',
  'journey_identity_mismatch',
]);
export type JourneyNotEvaluatedCode = z.infer<typeof JourneyNotEvaluatedCodeSchema>;

export const JourneyReasonCodeSchema = z.union([
  JourneyFailureCodeSchema,
  JourneyNotEvaluatedCodeSchema,
]);
export type JourneyReasonCode = z.infer<typeof JourneyReasonCodeSchema>;

export const JourneyReasonSchema = z.object({
  code: JourneyReasonCodeSchema,
  detail: z.string().min(1),
});
export type JourneyReason = z.infer<typeof JourneyReasonSchema>;

export const ActionCountsSchema = z.object({
  clicks: z.number().int().nonnegative(),
  formEntries: z.number().int().nonnegative(),
  navigations: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
export type ActionCounts = z.infer<typeof ActionCountsSchema>;

export const JourneyActionTypeSchema = z.enum(['click', 'fill', 'select', 'navigate']);
export type JourneyActionType = z.infer<typeof JourneyActionTypeSchema>;

export const JourneySemanticRoleSchema = z.enum(['button', 'link']);
export type JourneySemanticRole = z.infer<typeof JourneySemanticRoleSchema>;

export const UnsuccessfulAttemptSchema = z.object({
  stepNumber: z.number().int().positive(),
  stepId: z.string().min(1),
  actionType: JourneyActionTypeSchema,
  selector: z.string().min(1),
  expectedRole: JourneySemanticRoleSchema,
  code: JourneyReasonCodeSchema,
  detail: z.string().min(1),
  attemptedAt: z.string().datetime(),
});
export type UnsuccessfulAttempt = z.infer<typeof UnsuccessfulAttemptSchema>;

export const JourneyStepArtifactSchema = z.object({
  artifactId: JourneyArtifactIdSchema,
  viewportRunId: ViewportRunIdSchema,
  stepNumber: z.number().int().nonnegative(),
  capturePhase: z.enum(['initial', 'after_step', 'goal']),
  pageId: PageNodeIdSchema.nullable(),
  actualUrl: z.string().min(1),
  actualPathname: z.string().min(1),
  actualStateFingerprint: Sha256HexSchema.nullable(),
  mimeType: z.literal('image/png'),
  byteLength: z.number().int().positive(),
  sha256: Sha256HexSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  capturedAt: z.string().datetime(),
});
export type JourneyStepArtifact = z.infer<typeof JourneyStepArtifactSchema>;

export const DecisionCandidateInclusionReasonSchema = z.enum([
  'eligible_choice',
  'out_of_scope',
  'hidden',
  'disabled',
  'non_actionable',
  'non_choice_control',
  'duplicate_choice',
]);
export type DecisionCandidateInclusionReason = z.infer<
  typeof DecisionCandidateInclusionReasonSchema
>;

export const DecisionPointNotEvaluatedCodeSchema = z.enum([
  'decision_scope_missing',
  'decision_scope_ambiguous',
  'decision_scope_hidden',
  'zero_eligible_choices',
  'decision_evidence_missing',
  'historical_m1_receipt',
]);
export type DecisionPointNotEvaluatedCode = z.infer<typeof DecisionPointNotEvaluatedCodeSchema>;

export const DecisionPointNotEvaluatedReasonSchema = z.object({
  code: DecisionPointNotEvaluatedCodeSchema,
  detail: z.string().min(1),
});
export type DecisionPointNotEvaluatedReason = z.infer<typeof DecisionPointNotEvaluatedReasonSchema>;

export const DecisionScopeDescriptorSchema = z.object({
  scopeId: z.string().min(1),
  label: z.string().min(1),
  containerSelector: z.string().min(1),
  rationale: z.string().min(1),
});
export type DecisionScopeDescriptor = z.infer<typeof DecisionScopeDescriptorSchema>;

export const DecisionScopeResolutionSchema = DecisionScopeDescriptorSchema.extend({
  resolved: z.boolean(),
  matchCount: z.number().int().nonnegative(),
  visible: z.boolean(),
});
export type DecisionScopeResolution = z.infer<typeof DecisionScopeResolutionSchema>;

export const DecisionCandidateBoundingBoxSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().nonnegative(),
  height: z.number().finite().nonnegative(),
});
export type DecisionCandidateBoundingBox = z.infer<typeof DecisionCandidateBoundingBoxSchema>;

export const DecisionCandidateSchema = z.object({
  candidateId: z.string().min(1),
  stableElementId: z.string().min(1),
  selector: z.string().min(1),
  tagName: z.string().min(1),
  accessibleName: z.string(),
  semanticRole: z.string().min(1),
  href: z.string().nullable(),
  boundingBox: DecisionCandidateBoundingBoxSchema,
  inViewport: z.boolean(),
  visible: z.boolean(),
  enabled: z.boolean(),
  actionable: z.boolean(),
  decisionScopeId: z.string().min(1),
  inDecisionScope: z.boolean(),
  inclusionStatus: z.enum(['included', 'excluded']),
  inclusionOrExclusionReason: DecisionCandidateInclusionReasonSchema,
  reasonDetail: z.string().min(1),
  duplicateOfCandidateId: z.string().min(1).nullable(),
});
export type DecisionCandidate = z.infer<typeof DecisionCandidateSchema>;

export const DecisionPointEvidenceSchema = z
  .object({
    decisionPointId: DecisionPointIdSchema,
    metricId: z.literal(DECISION_COMPLEXITY_METRIC_ID),
    metricVersion: z.literal(DECISION_COMPLEXITY_METRIC_VERSION),
    stepNumber: z.number().int().positive(),
    stepId: z.string().min(1),
    pageId: PageNodeIdSchema,
    actualUrl: z.string().nullable(),
    actualPathname: z.string().nullable(),
    viewport: JourneyViewportSchema,
    stateFingerprint: Sha256HexSchema.nullable(),
    capturedAt: z.string().datetime(),
    scope: DecisionScopeResolutionSchema,
    status: z.enum(['observed', 'not_evaluated']),
    notEvaluatedReason: DecisionPointNotEvaluatedReasonSchema.nullable(),
    eligibleChoiceCount: z.number().int().nonnegative().nullable(),
    excludedCandidateCount: z.number().int().nonnegative(),
    outOfScopeCandidateCount: z.number().int().nonnegative(),
    decisionComplexityIndex: z.number().finite().nonnegative().nullable(),
    formula: z.literal('D = log2(n + 1)'),
    candidates: z.array(DecisionCandidateSchema),
  })
  .superRefine((dp, ctx) => {
    const includedCount = dp.candidates.filter((c) => c.inclusionStatus === 'included').length;
    if (dp.status === 'observed') {
      if (dp.eligibleChoiceCount === null || dp.eligibleChoiceCount < 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['eligibleChoiceCount'],
          message: 'observed decision point must have eligibleChoiceCount >= 1.',
        });
      }
      if (dp.eligibleChoiceCount !== includedCount) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['eligibleChoiceCount'],
          message: `eligibleChoiceCount (${dp.eligibleChoiceCount}) must match included candidates (${includedCount}).`,
        });
      }
      if (dp.decisionComplexityIndex === null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['decisionComplexityIndex'],
          message: 'observed decision point must have a numeric decisionComplexityIndex.',
        });
      }
      if (dp.notEvaluatedReason !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['notEvaluatedReason'],
          message: 'observed decision point must have null notEvaluatedReason.',
        });
      }
    } else {
      if (dp.decisionComplexityIndex !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['decisionComplexityIndex'],
          message: 'not_evaluated decision point must have null decisionComplexityIndex.',
        });
      }
      if (dp.notEvaluatedReason === null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['notEvaluatedReason'],
          message: 'not_evaluated decision point requires notEvaluatedReason.',
        });
      }
    }
  });
export type DecisionPointEvidence = z.infer<typeof DecisionPointEvidenceSchema>;

export const DecisionComplexityPerStepSummarySchema = z.object({
  stepNumber: z.number().int().positive(),
  stepId: z.string().min(1),
  decisionPointId: DecisionPointIdSchema.nullable(),
  scopeId: z.string().min(1).nullable(),
  status: z.enum(['observed', 'not_evaluated']),
  eligibleChoiceCount: z.number().int().nonnegative().nullable(),
  decisionComplexityIndex: z.number().finite().nonnegative().nullable(),
  excludedCandidateCount: z.number().int().nonnegative().nullable(),
  outOfScopeCandidateCount: z.number().int().nonnegative().nullable(),
  notEvaluatedReason: DecisionPointNotEvaluatedReasonSchema.nullable(),
});
export type DecisionComplexityPerStepSummary = z.infer<
  typeof DecisionComplexityPerStepSummarySchema
>;

export const DecisionComplexityEvaluationSchema = z.object({
  metricId: z.literal(DECISION_COMPLEXITY_METRIC_ID),
  metricVersion: z.literal(DECISION_COMPLEXITY_METRIC_VERSION),
  availability: z.enum(['collected', 'historical_m1_not_collected']),
  formula: z.literal('D = log2(n + 1)'),
  reference: z.object({
    citation: z.literal(HICK_1952_CITATION),
    doi: z.literal(HICK_1952_DOI),
  }),
  methodology: z.object({
    isOperationalProxy: z.literal(true),
    isMeasuredHumanReactionTime: z.literal(false),
    isMeasuredCognitiveLoad: z.literal(false),
    isValidatedUniversalUsabilityScore: z.literal(false),
    hasPassFailThreshold: z.literal(false),
    includedInLegacy36MetricPassRate: z.literal(false),
    reconstructedFromScreenshots: z.literal(false),
  }),
  observed: z.object({
    coverage: z.object({
      plannedDecisionPoints: z.number().int().nonnegative(),
      collectedDecisionPoints: z.number().int().nonnegative(),
      evaluatedDecisionPoints: z.number().int().nonnegative(),
      notEvaluatedDecisionPoints: z.number().int().nonnegative(),
      coverageRatio: z.number().min(0).max(1),
    }),
    peakDecisionComplexity: z
      .object({
        stepNumber: z.number().int().positive(),
        stepId: z.string().min(1),
        decisionPointId: DecisionPointIdSchema,
        eligibleChoiceCount: z.number().int().positive(),
        decisionComplexityIndex: z.number().finite().nonnegative(),
      })
      .nullable(),
    perStep: z.array(DecisionComplexityPerStepSummarySchema),
  }),
  interpretation: z.object({
    isMeasuredFact: z.literal(false),
    hasPolicyOrPassFailForce: z.literal(false),
    summary: z.string().min(1),
    notes: z.array(z.string().min(1)),
  }),
});
export type DecisionComplexityEvaluation = z.infer<typeof DecisionComplexityEvaluationSchema>;

export const JourneyStepTraceRecordSchema = z.object({
  stepNumber: z.number().int().positive(),
  stepId: z.string().min(1),
  actionLabel: z.string().min(1),
  expectedPageId: PageNodeIdSchema,
  expectedFilename: z.string().min(1),
  actionType: JourneyActionTypeSchema,
  selector: z.string().min(1),
  expectedRole: JourneySemanticRoleSchema,
  observedRole: z.string().min(1).nullable(),
  expectedAccessibleName: z.string().min(1),
  observedAccessibleName: z.string().nullable(),
  actionAttempted: z.boolean(),
  actionDispatched: z.boolean(),
  actionCompleted: z.boolean(),
  countsAsIntentionalClick: z.boolean(),
  status: z.enum(['passed', 'failed', 'not_evaluated']),
  reason: JourneyReasonSchema.nullable(),
  expectedDestinationPathname: z.string().min(1),
  actualBeforeUrl: z.string().nullable(),
  actualAfterUrl: z.string().nullable(),
  actualAfterPathname: z.string().nullable(),
  servedContentSha256: Sha256HexSchema.nullable(),
  stateBeforeFingerprint: Sha256HexSchema.nullable(),
  stateAfterFingerprint: Sha256HexSchema.nullable(),
  statePreserved: z.boolean().nullable(),
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime(),
  durationMs: z.number().nonnegative(),
  artifactId: JourneyArtifactIdSchema.nullable(),
  decisionPoint: DecisionPointEvidenceSchema.optional(),
});
export type JourneyStepTraceRecord = z.infer<typeof JourneyStepTraceRecordSchema>;

export const InitialMetricIdSchema = z.enum([
  'scripted-task-completion',
  'intentional-click-count',
  'configurable-click-budget',
  'per-step-scripted-duration',
  'total-scripted-journey-duration',
  'action-and-destination-integrity',
  DECISION_COMPLEXITY_METRIC_ID,
]);
export type InitialMetricId = z.infer<typeof InitialMetricIdSchema>;

export const JourneyInteractionMetricSchema = z.object({
  metricId: InitialMetricIdSchema,
  metricVersion: z.string().min(1).optional(),
  status: z.enum(['passed', 'failed', 'observed', 'not_evaluated']),
  applicability: z.enum(['applicable', 'not_applicable', 'unknown']),
  measured: z.record(z.unknown()),
  threshold: z.record(z.unknown()).optional(),
  unit: z.string().min(1).optional(),
  isScriptedAutomationTiming: z.boolean().optional(),
  notEvaluatedReason: z.string().optional(),
  note: z.string().optional(),
});
export type JourneyInteractionMetric = z.infer<typeof JourneyInteractionMetricSchema>;

export const ClickBudgetEvaluationSchema = z.object({
  maxIntentionalClicks: z.number().int().positive(),
  measuredIntentionalClicks: z.number().int().nonnegative(),
  withinBudget: z.boolean().nullable(),
  exceededBy: z.number().int().nonnegative(),
  isConfigurableStudyTarget: z.literal(true),
  isUniversalUsabilityRequirement: z.literal(false),
  claimsGlobalOptimalPath: z.literal(false),
  note: z.string().min(1),
});
export type ClickBudgetEvaluation = z.infer<typeof ClickBudgetEvaluationSchema>;

export const GoalVerificationSchema = z.object({
  evaluated: z.boolean(),
  passed: z.boolean(),
  destinationPageId: PageNodeIdSchema.nullable(),
  destinationFilename: z.string().min(1),
  actualPathname: z.string().nullable(),
  requiredSelectorsChecked: z.array(z.string().min(1)),
  missingSelectors: z.array(z.string().min(1)),
  expectedProductSku: z.string().min(1),
  expectedProductName: z.string().min(1),
  productPresent: z.boolean().nullable(),
  statePreserved: z.boolean().nullable(),
  nonPaymentGuardVerified: z.boolean(),
  reason: JourneyReasonSchema.nullable(),
});
export type GoalVerification = z.infer<typeof GoalVerificationSchema>;

export const JourneyRenderEnvironmentSchema = z
  .object({
    browser: z.literal('chromium'),
    version: z.string().min(1),
    colorScheme: z.literal('light'),
    reducedMotion: z.literal('reduce'),
  })
  .nullable();
export type JourneyRenderEnvironment = z.infer<typeof JourneyRenderEnvironmentSchema>;

export const JourneyInitialStateIdSchema = StateNodeIdSchema.and(z.literal(EMPTY_CART_STATE_ID));

export const ViewportJourneyRunSchema = z
  .object({
    viewportRunId: ViewportRunIdSchema,
    viewport: JourneyViewportSchema,
    renderEnvironment: JourneyRenderEnvironmentSchema,
    initialStateId: JourneyInitialStateIdSchema,
    initialStateVerified: z.boolean(),
    initialStateFingerprint: Sha256HexSchema.nullable(),
    startUrl: z.string().nullable(),
    startContentSha256: Sha256HexSchema.nullable(),
    overallStatus: z.enum(['passed', 'failed', 'not_evaluated']),
    notEvaluatedReason: z.string().min(1).nullable(),
    taskCompleted: z.boolean().nullable(),
    intentionalClickCount: z.number().int().nonnegative(),
    attemptedActions: ActionCountsSchema,
    completedActions: ActionCountsSchema,
    unsuccessfulAttempts: z.array(UnsuccessfulAttemptSchema),
    clickBudget: ClickBudgetEvaluationSchema,
    goalVerification: GoalVerificationSchema,
    totalDurationMs: z.number().nonnegative().nullable(),
    isScriptedAutomationTiming: z.literal(true),
    claimsGlobalOptimalPath: z.literal(false),
    blockedRequests: z.number().int().nonnegative(),
    blockedMutationAttempts: z.number().int().nonnegative(),
    stepTraces: z.array(JourneyStepTraceRecordSchema),
    artifacts: z.array(JourneyStepArtifactSchema),
    interactionMetrics: z.array(JourneyInteractionMetricSchema),
    decisionComplexity: DecisionComplexityEvaluationSchema.optional(),
    blockers: z.array(z.string()),
    startedAt: z.string().datetime(),
    completedAt: z.string().datetime(),
  })
  .superRefine((run, ctx) => {
    if (run.overallStatus === 'not_evaluated') {
      if (run.taskCompleted !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['taskCompleted'],
          message: 'taskCompleted must be null when overallStatus is "not_evaluated".',
        });
      }
      if (!run.notEvaluatedReason) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['notEvaluatedReason'],
          message: 'notEvaluatedReason is required when overallStatus is "not_evaluated".',
        });
      }
    }

    if (run.overallStatus === 'passed') {
      if (run.taskCompleted !== true) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['taskCompleted'],
          message: 'taskCompleted must be true when overallStatus is "passed".',
        });
      }
      if (run.clickBudget.withinBudget !== true) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['clickBudget', 'withinBudget'],
          message: 'clickBudget.withinBudget must be true when overallStatus is "passed".',
        });
      }
      if (!run.goalVerification.nonPaymentGuardVerified) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['goalVerification', 'nonPaymentGuardVerified'],
          message: 'nonPaymentGuardVerified must be true when overallStatus is "passed".',
        });
      }
      if (run.unsuccessfulAttempts.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['unsuccessfulAttempts'],
          message: 'unsuccessfulAttempts must be empty when overallStatus is "passed".',
        });
      }
    }

    const dispatchedClicks = run.stepTraces.filter(
      (s) => s.actionType === 'click' && s.actionDispatched,
    ).length;
    if (run.intentionalClickCount !== dispatchedClicks) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['intentionalClickCount'],
        message: `intentionalClickCount (${run.intentionalClickCount}) must equal dispatched click count (${dispatchedClicks}).`,
      });
    }

    const attemptedClicks = run.stepTraces.filter(
      (s) => s.actionType === 'click' && s.actionAttempted,
    ).length;
    if (run.attemptedActions.clicks !== attemptedClicks) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['attemptedActions', 'clicks'],
        message: `attemptedActions.clicks (${run.attemptedActions.clicks}) must equal attempted click count (${attemptedClicks}).`,
      });
    }

    const completedClicks = run.stepTraces.filter(
      (s) => s.actionType === 'click' && s.actionCompleted,
    ).length;
    if (run.completedActions.clicks !== completedClicks) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['completedActions', 'clicks'],
        message: `completedActions.clicks (${run.completedActions.clicks}) must equal completed click count (${completedClicks}).`,
      });
    }

    for (let i = 0; i < run.artifacts.length; i++) {
      const artifact = run.artifacts[i];
      if (artifact.viewportRunId !== run.viewportRunId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['artifacts', i, 'viewportRunId'],
          message: 'Artifact viewportRunId must match owning viewport run.',
        });
      }
      if (artifact.width !== run.viewport.width || artifact.height !== run.viewport.height) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['artifacts', i],
          message: 'Artifact dimensions must match the viewport run.',
        });
      }
    }
  });
export type ViewportJourneyRun = z.infer<typeof ViewportJourneyRunSchema>;

export const JourneyRunReceiptSchema = z.object({
  contractVersion: JourneyContractVersionSchema,
  runnerVersion: JourneyRunnerVersionSchema,
  projectId: ProjectIdSchema,
  revisionId: RevisionIdSchema,
  runId: JourneyRunIdSchema,
  journeyId: z.string().min(1),
  manifestVersion: z.string().min(1),
  bundleSha256: Sha256HexSchema,
  renderMode: z.literal('frozen_original_http'),
  configuredClickBudget: z.number().int().positive(),
  captureScreenshots: z.boolean(),
  screenshotLimitBytes: z.number().int().positive(),
  isWcagResult: z.literal(false),
  constraintsOptimization: z.literal(false),
  isScriptedAutomationTiming: z.literal(true),
  claimsGlobalOptimalPath: z.literal(false),
  deferredMetrics: z.array(z.string().min(1)),
  viewports: z.array(JourneyViewportSchema).min(1).max(2),
  viewportRuns: z.array(ViewportJourneyRunSchema).min(1).max(2),
  timings: z.object({
    fixtureVerificationMs: z.number().nonnegative(),
    chromiumLaunchMs: z.number().nonnegative(),
    chromiumLaunches: z.number().int().min(0).max(1),
    sessionMs: z.number().nonnegative(),
    totalBlockedRequests: z.number().int().nonnegative(),
    totalBlockedMutations: z.number().int().nonnegative(),
  }),
  createdAt: z.string().datetime(),
  completedAt: z.string().datetime(),
});
export type JourneyRunReceipt = z.infer<typeof JourneyRunReceiptSchema>;

export const CreateJourneyRunRequestSchema = z
  .object({
    revisionId: RevisionIdSchema,
    journeyId: z.literal(CHECKOUT_JOURNEY_ID).default(CHECKOUT_JOURNEY_ID),
    viewports: z
      .array(JourneyViewportSchema)
      .min(1)
      .max(2)
      .default([...prescribedJourneyViewports]),
    maxIntentionalClicks: z
      .number()
      .int()
      .positive()
      .max(25)
      .default(DEFAULT_CHECKOUT_CLICK_BUDGET),
    captureScreenshots: z.boolean().default(true),
    idempotencyKey: z.string().trim().min(8).max(128),
  })
  .strict();
export type CreateJourneyRunRequest = z.infer<typeof CreateJourneyRunRequestSchema>;

export const JourneyRunLifecycleStatusSchema = z.enum([
  'queued',
  'running',
  'completed',
  'completed_failed',
  'partial',
  'not_evaluated',
  'interrupted',
]);
export type JourneyRunLifecycleStatus = z.infer<typeof JourneyRunLifecycleStatusSchema>;

export const JourneyIntegrityFailureSchema = z.object({
  viewportRunId: ViewportRunIdSchema,
  artifactId: JourneyArtifactIdSchema,
  stepNumber: z.number().int().nonnegative(),
  code: z.enum(['screenshot_missing', 'artifact_integrity_mismatch']),
  detail: z.string().min(1),
});
export type JourneyIntegrityFailure = z.infer<typeof JourneyIntegrityFailureSchema>;

export const ApiJourneyStepArtifactSchema = JourneyStepArtifactSchema.extend({
  artifactUrl: z.string().min(1),
});
export type ApiJourneyStepArtifact = z.infer<typeof ApiJourneyStepArtifactSchema>;

export const ApiViewportJourneyRunSchema = z.object({
  viewportRunId: ViewportRunIdSchema,
  viewport: JourneyViewportSchema,
  viewportKey: z.string().min(1),
  renderEnvironment: JourneyRenderEnvironmentSchema,
  initialStateId: JourneyInitialStateIdSchema,
  initialStateVerified: z.boolean(),
  initialStateFingerprint: Sha256HexSchema.nullable(),
  startUrl: z.string().nullable(),
  startContentSha256: Sha256HexSchema.nullable(),
  overallStatus: z.enum(['passed', 'failed', 'not_evaluated']),
  notEvaluatedReason: z.string().min(1).nullable(),
  taskCompleted: z.boolean().nullable(),
  intentionalClickCount: z.number().int().nonnegative(),
  attemptedActions: ActionCountsSchema,
  completedActions: ActionCountsSchema,
  unsuccessfulAttempts: z.array(UnsuccessfulAttemptSchema),
  clickBudget: ClickBudgetEvaluationSchema,
  goalVerification: GoalVerificationSchema,
  totalDurationMs: z.number().nonnegative().nullable(),
  isScriptedAutomationTiming: z.literal(true),
  claimsGlobalOptimalPath: z.literal(false),
  blockedRequests: z.number().int().nonnegative(),
  blockedMutationAttempts: z.number().int().nonnegative(),
  stepTraces: z.array(JourneyStepTraceRecordSchema),
  artifacts: z.array(ApiJourneyStepArtifactSchema),
  interactionMetrics: z.array(JourneyInteractionMetricSchema),
  decisionComplexity: DecisionComplexityEvaluationSchema,
  blockers: z.array(z.string()),
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime(),
});
export type ApiViewportJourneyRun = z.infer<typeof ApiViewportJourneyRunSchema>;

export const ApiJourneyRunResponseSchema = z.object({
  contractVersion: JourneyContractVersionSchema,
  runnerVersion: JourneyRunnerVersionSchema,
  projectId: ProjectIdSchema,
  revisionId: RevisionIdSchema,
  runId: JourneyRunIdSchema,
  journeyId: z.string().min(1),
  manifestVersion: z.string().min(1).nullable(),
  status: JourneyRunLifecycleStatusSchema,
  bundleSha256: Sha256HexSchema.nullable(),
  renderMode: z.literal('frozen_original_http'),
  configuredClickBudget: z.number().int().positive(),
  captureScreenshots: z.boolean(),
  isWcagResult: z.literal(false),
  constraintsOptimization: z.literal(false),
  isScriptedAutomationTiming: z.literal(true),
  claimsGlobalOptimalPath: z.literal(false),
  deferredMetrics: z.array(z.string().min(1)),
  viewports: z.array(JourneyViewportSchema),
  viewportRuns: z.array(ApiViewportJourneyRunSchema),
  integrityFailures: z.array(JourneyIntegrityFailureSchema),
  timings: JourneyRunReceiptSchema.shape.timings.nullable(),
  error: z.object({ code: z.string().min(1), message: z.string().min(1) }).nullable(),
  createdAt: z.string().datetime().nullable(),
  updatedAt: z.string().datetime().nullable(),
  completedAt: z.string().datetime().nullable(),
});
export type ApiJourneyRunResponse = z.infer<typeof ApiJourneyRunResponseSchema>;

export const ApiJourneyManifestResponseSchema = z.object({
  contractVersion: JourneyContractVersionSchema,
  projectId: ProjectIdSchema,
  revisionId: RevisionIdSchema,
  journeyId: z.string().min(1),
  manifestVersion: z.string().min(1),
  name: z.string().min(1),
  goal: z.string().min(1),
  startPageId: PageNodeIdSchema,
  startFilename: z.string().min(1),
  startUrl: z.string().min(1),
  initialStateId: StateNodeIdSchema,
  defaultMaxIntentionalClicks: z.number().int().positive(),
  viewports: z.array(JourneyViewportSchema),
  preconditions: z.array(z.string().min(1)),
  steps: z.array(
    z.object({
      stepNumber: z.number().int().positive(),
      stepId: z.string().min(1),
      pageId: PageNodeIdSchema,
      filename: z.string().min(1),
      actionType: JourneyActionTypeSchema,
      selector: z.string().min(1),
      expectedRole: JourneySemanticRoleSchema,
      expectedAccessibleName: z.string().min(1),
      actionLabel: z.string().min(1),
      expectedDestinationFilename: z.string().min(1),
      expectsNavigation: z.boolean(),
      expectedTransition: z.string().min(1),
      decisionScope: DecisionScopeDescriptorSchema.optional(),
    }),
  ),
  goalCriteria: z.object({
    destinationPageId: PageNodeIdSchema,
    destinationFilename: z.string().min(1),
    requiredVisibleSelectors: z.array(z.string().min(1)),
    expectedProductSku: z.string().min(1),
    expectedProductName: z.string().min(1),
    nonPaymentGuarantee: z.literal(true),
  }),
  deferredMetrics: z.array(z.string().min(1)),
});
export type ApiJourneyManifestResponse = z.infer<typeof ApiJourneyManifestResponseSchema>;

export const ApiJourneyEvaluationResponseSchema = z.object({
  provenance: z.object({
    contractVersion: JourneyContractVersionSchema,
    runnerVersion: JourneyRunnerVersionSchema,
    decisionComplexityMetricId: z.literal(DECISION_COMPLEXITY_METRIC_ID),
    decisionComplexityMetricVersion: z.literal(DECISION_COMPLEXITY_METRIC_VERSION),
    projectId: ProjectIdSchema,
    revisionId: RevisionIdSchema,
    runId: JourneyRunIdSchema,
    journeyId: z.string().min(1),
    manifestVersion: z.string().min(1).nullable(),
    bundleSha256: Sha256HexSchema.nullable(),
    renderMode: z.literal('frozen_original_http'),
    historicalM1Receipt: z.boolean(),
    isWcagResult: z.literal(false),
    constraintsOptimization: z.literal(false),
    isScriptedAutomationTiming: z.literal(true),
    claimsGlobalOptimalPath: z.literal(false),
    includedInLegacy36MetricPassRate: z.literal(false),
    createdAt: z.string().datetime().nullable(),
    completedAt: z.string().datetime().nullable(),
  }),
  observed: z.object({
    status: JourneyRunLifecycleStatusSchema,
    configuredClickBudget: z.number().int().positive(),
    viewports: z.array(
      z.object({
        viewportRunId: ViewportRunIdSchema,
        viewport: JourneyViewportSchema,
        viewportKey: z.string().min(1),
        overallStatus: z.enum(['passed', 'failed', 'not_evaluated']),
        taskCompleted: z.boolean().nullable(),
        intentionalClickCount: z.number().int().nonnegative(),
        clickBudget: ClickBudgetEvaluationSchema,
        totalDurationMs: z.number().nonnegative().nullable(),
        isScriptedAutomationTiming: z.literal(true),
        attemptedActions: ActionCountsSchema,
        completedActions: ActionCountsSchema,
        unsuccessfulAttempts: z.array(UnsuccessfulAttemptSchema),
        decisionComplexity: DecisionComplexityEvaluationSchema,
        decisionPoints: z.array(DecisionPointEvidenceSchema),
      }),
    ),
  }),
  interpretation: z.object({
    isMeasuredFact: z.literal(false),
    hasPolicyOrPassFailForce: z.literal(false),
    reference: z.object({
      citation: z.literal(HICK_1952_CITATION),
      doi: z.literal(HICK_1952_DOI),
    }),
    summary: z.string().min(1),
    notes: z.array(z.string().min(1)),
  }),
  integrityFailures: z.array(JourneyIntegrityFailureSchema),
});
export type ApiJourneyEvaluationResponse = z.infer<typeof ApiJourneyEvaluationResponseSchema>;
