import { z } from 'zod';
import type {
  ApiJourneyEvaluationResponse,
  ApiJourneyManifestResponse,
  ApiJourneyRunResponse,
  CreateJourneyRunRequest,
} from '@/lib/project/journey/contract';

// Browser-safe runtime validators mirroring src/lib/project/journey/contract.ts
// without importing node:crypto via src/lib/project/ids.ts into client bundles.
const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
const PageIdSchema = z.string().regex(/^page_[A-Za-z0-9_-]{4,80}$/);
const StateIdSchema = z.string().regex(/^state_[A-Za-z0-9_-]{4,80}$/);
const ProjectIdSchema = z.string().regex(/^prj_[A-Za-z0-9_-]{4,80}$/);
const RevisionIdSchema = z.string().regex(/^rev_[A-Za-z0-9_-]{4,80}$/);
const uuidV4 = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const RunIdSchema = z.string().regex(new RegExp(`^jrun_${uuidV4}$`));
const ViewportRunIdSchema = z.string().regex(new RegExp(`^jvpr_${uuidV4}$`));
const ArtifactIdSchema = z.string().regex(new RegExp(`^jart_${uuidV4}$`));
const DecisionPointIdSchema = z.string().regex(new RegExp(`^dp_${uuidV4}$`));

const ContractVersionSchema = z.enum([
  'proofui.user-journey/1.0.0',
  'proofui.user-journey/1.1.0',
]);
const RunnerVersionSchema = z.enum([
  'journey-playwright/1.0.0',
  'journey-playwright/1.1.0',
]);
const ViewportSchema = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  deviceScaleFactor: z.number().positive(),
});
const ReasonCodeSchema = z.enum([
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
const ReasonSchema = z.object({ code: ReasonCodeSchema, detail: z.string().min(1) });
const ActionCountsSchema = z.object({
  clicks: z.number().int().nonnegative(),
  formEntries: z.number().int().nonnegative(),
  navigations: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
const ActionTypeSchema = z.enum(['click', 'fill', 'select', 'navigate']);
const SemanticRoleSchema = z.enum(['button', 'link']);
const LifecycleStatusSchema = z.enum([
  'queued',
  'running',
  'completed',
  'completed_failed',
  'partial',
  'not_evaluated',
  'interrupted',
]);
const IntegrityFailureSchema = z.object({
  viewportRunId: ViewportRunIdSchema,
  artifactId: ArtifactIdSchema,
  stepNumber: z.number().int().nonnegative(),
  code: z.enum(['screenshot_missing', 'artifact_integrity_mismatch']),
  detail: z.string().min(1),
});
const UnsuccessfulAttemptSchema = z.object({
  stepNumber: z.number().int().positive(),
  stepId: z.string().min(1),
  actionType: ActionTypeSchema,
  selector: z.string().min(1),
  expectedRole: SemanticRoleSchema,
  code: ReasonCodeSchema,
  detail: z.string().min(1),
  attemptedAt: z.string().datetime(),
});
const ArtifactSchema = z.object({
  artifactId: ArtifactIdSchema,
  viewportRunId: ViewportRunIdSchema,
  stepNumber: z.number().int().nonnegative(),
  capturePhase: z.enum(['initial', 'after_step', 'goal']),
  pageId: PageIdSchema.nullable(),
  actualUrl: z.string().min(1),
  actualPathname: z.string().min(1),
  actualStateFingerprint: Sha256Schema.nullable(),
  mimeType: z.literal('image/png'),
  byteLength: z.number().int().positive(),
  sha256: Sha256Schema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  capturedAt: z.string().datetime(),
  artifactUrl: z.string().min(1),
});
const DecisionReasonSchema = z.object({
  code: z.enum([
    'decision_scope_missing',
    'decision_scope_ambiguous',
    'decision_scope_hidden',
    'zero_eligible_choices',
    'decision_evidence_missing',
    'historical_m1_receipt',
  ]),
  detail: z.string().min(1),
});
const DecisionScopeDescriptorSchema = z.object({
  scopeId: z.string().min(1),
  label: z.string().min(1),
  containerSelector: z.string().min(1),
  rationale: z.string().min(1),
});
const DecisionCandidateSchema = z.object({
  candidateId: z.string().min(1),
  stableElementId: z.string().min(1),
  selector: z.string().min(1),
  tagName: z.string().min(1),
  accessibleName: z.string(),
  semanticRole: z.string().min(1),
  href: z.string().nullable(),
  boundingBox: z.object({
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().finite().nonnegative(),
    height: z.number().finite().nonnegative(),
  }),
  inViewport: z.boolean(),
  visible: z.boolean(),
  enabled: z.boolean(),
  actionable: z.boolean(),
  decisionScopeId: z.string().min(1),
  inDecisionScope: z.boolean(),
  inclusionStatus: z.enum(['included', 'excluded']),
  inclusionOrExclusionReason: z.enum([
    'eligible_choice',
    'out_of_scope',
    'hidden',
    'disabled',
    'non_actionable',
    'non_choice_control',
    'duplicate_choice',
  ]),
  reasonDetail: z.string().min(1),
  duplicateOfCandidateId: z.string().min(1).nullable(),
});
const DecisionPointSchema = z.object({
  decisionPointId: DecisionPointIdSchema,
  metricId: z.literal('hick-inspired-decision-complexity'),
  metricVersion: z.literal('hick-proxy/1.0.0'),
  stepNumber: z.number().int().positive(),
  stepId: z.string().min(1),
  pageId: PageIdSchema,
  actualUrl: z.string().nullable(),
  actualPathname: z.string().nullable(),
  viewport: ViewportSchema,
  stateFingerprint: Sha256Schema.nullable(),
  capturedAt: z.string().datetime(),
  scope: DecisionScopeDescriptorSchema.extend({
    resolved: z.boolean(),
    matchCount: z.number().int().nonnegative(),
    visible: z.boolean(),
  }),
  status: z.enum(['observed', 'not_evaluated']),
  notEvaluatedReason: DecisionReasonSchema.nullable(),
  eligibleChoiceCount: z.number().int().nonnegative().nullable(),
  excludedCandidateCount: z.number().int().nonnegative(),
  outOfScopeCandidateCount: z.number().int().nonnegative(),
  decisionComplexityIndex: z.number().finite().nonnegative().nullable(),
  formula: z.literal('D = log2(n + 1)'),
  candidates: z.array(DecisionCandidateSchema),
});
const DecisionComplexitySchema = z.object({
  metricId: z.literal('hick-inspired-decision-complexity'),
  metricVersion: z.literal('hick-proxy/1.0.0'),
  availability: z.enum(['collected', 'historical_m1_not_collected']),
  formula: z.literal('D = log2(n + 1)'),
  reference: z.object({
    citation: z.string().min(1),
    doi: z.string().min(1),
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
    perStep: z.array(
      z.object({
        stepNumber: z.number().int().positive(),
        stepId: z.string().min(1),
        decisionPointId: DecisionPointIdSchema.nullable(),
        scopeId: z.string().min(1).nullable(),
        status: z.enum(['observed', 'not_evaluated']),
        eligibleChoiceCount: z.number().int().nonnegative().nullable(),
        decisionComplexityIndex: z.number().finite().nonnegative().nullable(),
        excludedCandidateCount: z.number().int().nonnegative().nullable(),
        outOfScopeCandidateCount: z.number().int().nonnegative().nullable(),
        notEvaluatedReason: DecisionReasonSchema.nullable(),
      }),
    ),
  }),
  interpretation: z.object({
    isMeasuredFact: z.literal(false),
    hasPolicyOrPassFailForce: z.literal(false),
    summary: z.string().min(1),
    notes: z.array(z.string().min(1)),
  }),
});
const ClickBudgetSchema = z.object({
  maxIntentionalClicks: z.number().int().positive(),
  measuredIntentionalClicks: z.number().int().nonnegative(),
  withinBudget: z.boolean().nullable(),
  exceededBy: z.number().int().nonnegative(),
  isConfigurableStudyTarget: z.literal(true),
  isUniversalUsabilityRequirement: z.literal(false),
  claimsGlobalOptimalPath: z.literal(false),
  note: z.string().min(1),
});
const GoalVerificationSchema = z.object({
  evaluated: z.boolean(),
  passed: z.boolean(),
  destinationPageId: PageIdSchema.nullable(),
  destinationFilename: z.string().min(1),
  actualPathname: z.string().nullable(),
  requiredSelectorsChecked: z.array(z.string().min(1)),
  missingSelectors: z.array(z.string().min(1)),
  expectedProductSku: z.string().min(1),
  expectedProductName: z.string().min(1),
  productPresent: z.boolean().nullable(),
  statePreserved: z.boolean().nullable(),
  nonPaymentGuardVerified: z.boolean(),
  reason: ReasonSchema.nullable(),
});
const StepTraceSchema = z.object({
  stepNumber: z.number().int().positive(),
  stepId: z.string().min(1),
  actionLabel: z.string().min(1),
  expectedPageId: PageIdSchema,
  expectedFilename: z.string().min(1),
  actionType: ActionTypeSchema,
  selector: z.string().min(1),
  expectedRole: SemanticRoleSchema,
  observedRole: z.string().min(1).nullable(),
  expectedAccessibleName: z.string().min(1),
  observedAccessibleName: z.string().nullable(),
  actionAttempted: z.boolean(),
  actionDispatched: z.boolean(),
  actionCompleted: z.boolean(),
  countsAsIntentionalClick: z.boolean(),
  status: z.enum(['passed', 'failed', 'not_evaluated']),
  reason: ReasonSchema.nullable(),
  expectedDestinationPathname: z.string().min(1),
  actualBeforeUrl: z.string().nullable(),
  actualAfterUrl: z.string().nullable(),
  actualAfterPathname: z.string().nullable(),
  servedContentSha256: Sha256Schema.nullable(),
  stateBeforeFingerprint: Sha256Schema.nullable(),
  stateAfterFingerprint: Sha256Schema.nullable(),
  statePreserved: z.boolean().nullable(),
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime(),
  durationMs: z.number().nonnegative(),
  artifactId: ArtifactIdSchema.nullable(),
  decisionPoint: DecisionPointSchema.optional(),
});
const InteractionMetricSchema = z.object({
  metricId: z.enum([
    'scripted-task-completion',
    'intentional-click-count',
    'configurable-click-budget',
    'per-step-scripted-duration',
    'total-scripted-journey-duration',
    'action-and-destination-integrity',
    'hick-inspired-decision-complexity',
  ]),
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

const ViewportRunSchema = z.object({
  viewportRunId: ViewportRunIdSchema,
  viewport: ViewportSchema,
  viewportKey: z.string().min(1),
  renderEnvironment: z
    .object({
      browser: z.literal('chromium'),
      version: z.string().min(1),
      colorScheme: z.literal('light'),
      reducedMotion: z.literal('reduce'),
    })
    .nullable(),
  initialStateId: StateIdSchema,
  initialStateVerified: z.boolean(),
  initialStateFingerprint: Sha256Schema.nullable(),
  startUrl: z.string().nullable(),
  startContentSha256: Sha256Schema.nullable(),
  overallStatus: z.enum(['passed', 'failed', 'not_evaluated']),
  notEvaluatedReason: z.string().min(1).nullable(),
  taskCompleted: z.boolean().nullable(),
  intentionalClickCount: z.number().int().nonnegative(),
  attemptedActions: ActionCountsSchema,
  completedActions: ActionCountsSchema,
  unsuccessfulAttempts: z.array(UnsuccessfulAttemptSchema),
  clickBudget: ClickBudgetSchema,
  goalVerification: GoalVerificationSchema,
  totalDurationMs: z.number().nonnegative().nullable(),
  isScriptedAutomationTiming: z.literal(true),
  claimsGlobalOptimalPath: z.literal(false),
  blockedRequests: z.number().int().nonnegative(),
  blockedMutationAttempts: z.number().int().nonnegative(),
  stepTraces: z.array(StepTraceSchema),
  artifacts: z.array(ArtifactSchema),
  interactionMetrics: z.array(InteractionMetricSchema),
  decisionComplexity: DecisionComplexitySchema,
  blockers: z.array(z.string()),
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime(),
});

const JourneyRunResponseSchema = z.object({
  contractVersion: ContractVersionSchema,
  runnerVersion: RunnerVersionSchema,
  projectId: ProjectIdSchema,
  revisionId: RevisionIdSchema,
  runId: RunIdSchema,
  journeyId: z.string().min(1),
  manifestVersion: z.string().min(1).nullable(),
  status: LifecycleStatusSchema,
  bundleSha256: Sha256Schema.nullable(),
  renderMode: z.literal('frozen_original_http'),
  configuredClickBudget: z.number().int().positive(),
  captureScreenshots: z.boolean(),
  isWcagResult: z.literal(false),
  constraintsOptimization: z.literal(false),
  isScriptedAutomationTiming: z.literal(true),
  claimsGlobalOptimalPath: z.literal(false),
  deferredMetrics: z.array(z.string().min(1)),
  viewports: z.array(ViewportSchema),
  viewportRuns: z.array(ViewportRunSchema),
  integrityFailures: z.array(IntegrityFailureSchema),
  timings: z
    .object({
      fixtureVerificationMs: z.number().nonnegative(),
      chromiumLaunchMs: z.number().nonnegative(),
      chromiumLaunches: z.number().int().min(0).max(1),
      sessionMs: z.number().nonnegative(),
      totalBlockedRequests: z.number().int().nonnegative(),
      totalBlockedMutations: z.number().int().nonnegative(),
    })
    .nullable(),
  error: z.object({ code: z.string().min(1), message: z.string().min(1) }).nullable(),
  createdAt: z.string().datetime().nullable(),
  updatedAt: z.string().datetime().nullable(),
  completedAt: z.string().datetime().nullable(),
});

const JourneyManifestResponseSchema = z.object({
  contractVersion: ContractVersionSchema,
  projectId: ProjectIdSchema,
  revisionId: RevisionIdSchema,
  journeyId: z.string().min(1),
  manifestVersion: z.string().min(1),
  name: z.string().min(1),
  goal: z.string().min(1),
  startPageId: PageIdSchema,
  startFilename: z.string().min(1),
  startUrl: z.string().min(1),
  initialStateId: StateIdSchema,
  defaultMaxIntentionalClicks: z.number().int().positive(),
  viewports: z.array(ViewportSchema),
  preconditions: z.array(z.string().min(1)),
  steps: z.array(
    z.object({
      stepNumber: z.number().int().positive(),
      stepId: z.string().min(1),
      pageId: PageIdSchema,
      filename: z.string().min(1),
      actionType: ActionTypeSchema,
      selector: z.string().min(1),
      expectedRole: SemanticRoleSchema,
      expectedAccessibleName: z.string().min(1),
      actionLabel: z.string().min(1),
      expectedDestinationFilename: z.string().min(1),
      expectsNavigation: z.boolean(),
      expectedTransition: z.string().min(1),
      decisionScope: DecisionScopeDescriptorSchema.optional(),
    }),
  ),
  goalCriteria: z.object({
    destinationPageId: PageIdSchema,
    destinationFilename: z.string().min(1),
    requiredVisibleSelectors: z.array(z.string().min(1)),
    expectedProductSku: z.string().min(1),
    expectedProductName: z.string().min(1),
    nonPaymentGuarantee: z.literal(true),
  }),
  deferredMetrics: z.array(z.string().min(1)),
});

const JourneyEvaluationResponseSchema = z.object({
  provenance: z.object({
    contractVersion: ContractVersionSchema,
    runnerVersion: RunnerVersionSchema,
    decisionComplexityMetricId: z.literal('hick-inspired-decision-complexity'),
    decisionComplexityMetricVersion: z.literal('hick-proxy/1.0.0'),
    projectId: ProjectIdSchema,
    revisionId: RevisionIdSchema,
    runId: RunIdSchema,
    journeyId: z.string().min(1),
    manifestVersion: z.string().min(1).nullable(),
    bundleSha256: Sha256Schema.nullable(),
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
    status: LifecycleStatusSchema,
    configuredClickBudget: z.number().int().positive(),
    viewports: z.array(
      z.object({
        viewportRunId: ViewportRunIdSchema,
        viewport: ViewportSchema,
        viewportKey: z.string().min(1),
        overallStatus: z.enum(['passed', 'failed', 'not_evaluated']),
        taskCompleted: z.boolean().nullable(),
        intentionalClickCount: z.number().int().nonnegative(),
        clickBudget: ClickBudgetSchema,
        totalDurationMs: z.number().nonnegative().nullable(),
        isScriptedAutomationTiming: z.literal(true),
        attemptedActions: ActionCountsSchema,
        completedActions: ActionCountsSchema,
        unsuccessfulAttempts: z.array(UnsuccessfulAttemptSchema),
        decisionComplexity: DecisionComplexitySchema,
        decisionPoints: z.array(DecisionPointSchema),
      }),
    ),
  }),
  interpretation: z.object({
    isMeasuredFact: z.literal(false),
    hasPolicyOrPassFailForce: z.literal(false),
    reference: z.object({
      citation: z.string().min(1),
      doi: z.string().min(1),
    }),
    summary: z.string().min(1),
    notes: z.array(z.string().min(1)),
  }),
  integrityFailures: z.array(IntegrityFailureSchema),
});

const JourneyManifestListResponseSchema = z.object({
  contractVersion: ContractVersionSchema,
  projectId: z.string().min(1),
  revisionId: z.string().min(1),
  manifests: z.array(JourneyManifestResponseSchema),
});

const JourneyRunListResponseSchema = z.object({
  contractVersion: ContractVersionSchema,
  projectId: z.string().min(1),
  revisionId: z.string().min(1),
  state: z.enum(['empty', 'available']),
  runs: z.array(JourneyRunResponseSchema),
});

export interface JourneyManifestListResponse {
  contractVersion: ApiJourneyManifestResponse['contractVersion'];
  projectId: string;
  revisionId: string;
  manifests: ApiJourneyManifestResponse[];
}

export interface JourneyRunListResponse {
  contractVersion: ApiJourneyRunResponse['contractVersion'];
  projectId: string;
  revisionId: string;
  state: 'empty' | 'available';
  runs: ApiJourneyRunResponse[];
}

export interface JourneyScope {
  projectId: string;
  revisionId: string;
  runId?: string;
}

export class JourneyRequestError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'JourneyRequestError';
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function journeyBasePath(projectId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/journeys`;
}

export function isPublishedCompletedRun(run: ApiJourneyRunResponse): boolean {
  return (
    (run.status === 'completed' ||
      run.status === 'completed_failed' ||
      run.status === 'partial' ||
      run.status === 'not_evaluated') &&
    run.viewportRuns.length > 0
  );
}

/**
 * Validates that a journey artifact handle is a same-origin relative API URL
 * strictly bound to the owning projectId, revisionId, runId, and artifactId.
 */
export function isSafeJourneyArtifactUrl(
  rawUrl: string,
  scope: {
    projectId: string;
    revisionId: string;
    runId: string;
    artifactId: string;
  },
): boolean {
  if (!rawUrl || !rawUrl.startsWith('/api/')) return false;
  if (rawUrl.includes('//') || rawUrl.includes('\\') || rawUrl.includes('..')) return false;

  const expectedPathname =
    `${journeyBasePath(scope.projectId)}` +
    `/runs/${encodeURIComponent(scope.runId)}` +
    `/artifacts/${encodeURIComponent(scope.artifactId)}`;

  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    if (parsed.origin !== 'http://localhost') return false;
    if (parsed.pathname !== expectedPathname) return false;
    const revParams = parsed.searchParams.getAll('revisionId');
    if (revParams.length !== 1 || revParams[0] !== scope.revisionId) return false;
    for (const key of parsed.searchParams.keys()) {
      if (key !== 'revisionId') return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Validates that a journey run payload and every embedded artifact handle
 * strictly belong to the requested project, revision, and optional run ID.
 */
export function isRunBoundToScope(
  run: ApiJourneyRunResponse,
  scope: JourneyScope,
): boolean {
  if (run.projectId !== scope.projectId) return false;
  if (run.revisionId !== scope.revisionId) return false;
  if (scope.runId && run.runId !== scope.runId) return false;

  for (const vpRun of run.viewportRuns) {
    for (const artifact of vpRun.artifacts) {
      if (artifact.viewportRunId !== vpRun.viewportRunId) return false;
      if (
        artifact.width !== vpRun.viewport.width ||
        artifact.height !== vpRun.viewport.height
      ) {
        return false;
      }
      if (
        !isSafeJourneyArtifactUrl(artifact.artifactUrl, {
          projectId: run.projectId,
          revisionId: run.revisionId,
          runId: run.runId,
          artifactId: artifact.artifactId,
        })
      ) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Validates that an evaluation response strictly matches the owning run's
 * provenance and viewportRunId/viewportKey bindings.
 */
export function isEvaluationBoundToScope(
  evaluation: ApiJourneyEvaluationResponse,
  run: ApiJourneyRunResponse,
): boolean {
  const { provenance } = evaluation;
  if (provenance.projectId !== run.projectId) return false;
  if (provenance.revisionId !== run.revisionId) return false;
  if (provenance.runId !== run.runId) return false;
  if (provenance.contractVersion !== run.contractVersion) return false;

  const vpRunById = new Map(run.viewportRuns.map((vp) => [vp.viewportRunId, vp]));
  for (const evalVp of evaluation.observed.viewports) {
    const matched = vpRunById.get(evalVp.viewportRunId);
    if (!matched || matched.viewportKey !== evalVp.viewportKey) return false;
  }
  return true;
}

async function fetchJourneyJson<T>(
  url: string,
  schema: z.ZodTypeAny,
  signal?: AbortSignal,
  bodyToPost?: CreateJourneyRunRequest,
): Promise<T> {
  const response = await fetch(url, {
    method: bodyToPost ? 'POST' : 'GET',
    headers: bodyToPost ? { 'Content-Type': 'application/json' } : undefined,
    body: bodyToPost ? JSON.stringify(bodyToPost) : undefined,
    cache: 'no-store',
    signal,
  }).catch((error: unknown) => {
    if (signal?.aborted) throw error;
    throw new JourneyRequestError(
      'Could not reach the journey API. Check your connection and try again.',
    );
  });

  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok || body === undefined) {
    const errorRecord =
      isPlainRecord(body) && isPlainRecord(body.error) ? body.error : undefined;
    const message =
      errorRecord && typeof errorRecord.message === 'string'
        ? errorRecord.message
        : `Journey request failed with status ${response.status}.`;
    const code =
      errorRecord && typeof errorRecord.code === 'string'
        ? errorRecord.code
        : response.status === 404
          ? 'not_found'
          : undefined;
    throw new JourneyRequestError(message, response.status, code);
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new JourneyRequestError(
      'The server returned a journey payload that did not match the approved contract.',
      response.status,
      'invalid_contract',
    );
  }
  return parsed.data as T;
}

export async function getJourneyManifests(
  projectId: string,
  revisionId: string,
  signal?: AbortSignal,
): Promise<ApiJourneyManifestResponse[]> {
  const url = `${journeyBasePath(projectId)}/manifests?revisionId=${encodeURIComponent(revisionId)}`;
  const data = await fetchJourneyJson<JourneyManifestListResponse>(
    url,
    JourneyManifestListResponseSchema,
    signal,
  );
  if (data.projectId !== projectId || data.revisionId !== revisionId) {
    throw new JourneyRequestError(
      'Journey manifest response did not match the selected project and revision.',
      undefined,
      'response_scope_mismatch',
    );
  }
  return data.manifests.filter(
    (m) => m.projectId === projectId && m.revisionId === revisionId,
  );
}

export async function getJourneyRuns(
  projectId: string,
  revisionId: string,
  signal?: AbortSignal,
): Promise<JourneyRunListResponse> {
  const url = `${journeyBasePath(projectId)}/runs?revisionId=${encodeURIComponent(revisionId)}`;
  const data = await fetchJourneyJson<JourneyRunListResponse>(
    url,
    JourneyRunListResponseSchema,
    signal,
  );
  if (data.projectId !== projectId || data.revisionId !== revisionId) {
    throw new JourneyRequestError(
      'Journey run list response did not match the selected project and revision.',
      undefined,
      'response_scope_mismatch',
    );
  }
  return data;
}

export async function getJourneyRun(
  projectId: string,
  revisionId: string,
  runId: string,
  signal?: AbortSignal,
): Promise<ApiJourneyRunResponse> {
  const url = `${journeyBasePath(projectId)}/runs/${encodeURIComponent(runId)}?revisionId=${encodeURIComponent(revisionId)}`;
  return fetchJourneyJson<ApiJourneyRunResponse>(url, JourneyRunResponseSchema, signal);
}

export async function getJourneyEvaluation(
  projectId: string,
  revisionId: string,
  runId: string,
  signal?: AbortSignal,
): Promise<ApiJourneyEvaluationResponse> {
  const url = `${journeyBasePath(projectId)}/runs/${encodeURIComponent(runId)}/evaluation?revisionId=${encodeURIComponent(revisionId)}`;
  return fetchJourneyJson<ApiJourneyEvaluationResponse>(
    url,
    JourneyEvaluationResponseSchema,
    signal,
  );
}

const JourneyAdmissionSchema = z.object({
  projectId: ProjectIdSchema,
  revisionId: RevisionIdSchema,
  runId: RunIdSchema,
  journeyId: z.literal('jrn_checkout_v1'),
});

export async function startCheckoutJourney(
  projectId: string,
  request: CreateJourneyRunRequest,
  signal: AbortSignal,
): Promise<string> {
  const admission = await fetchJourneyJson<z.infer<typeof JourneyAdmissionSchema>>(
    `${journeyBasePath(projectId)}/runs`, JourneyAdmissionSchema, signal, request,
  );
  if (admission.projectId !== projectId || admission.revisionId !== request.revisionId) {
    throw new JourneyRequestError('Journey admission did not match the requested scope.', undefined, 'response_scope_mismatch');
  }
  return admission.runId;
}
