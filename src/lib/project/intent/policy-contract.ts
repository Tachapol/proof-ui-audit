import { z } from 'zod';
import {
  ExceptionIdSchema,
  IntentRuleIdSchema,
  PageNodeIdSchema,
  ProjectIdSchema,
  RevisionIdSchema,
  Sha256HexSchema,
  StateNodeIdSchema,
} from '../ids';
import {
  contractVersion,
  SetIdSchema,
  stateId,
  ViewportSchema,
  type CaptureReason,
  type CaptureViewport,
  type Observation,
} from './contract';
import {
  BrowserRoleSchema,
  CanonicalWorkflowActionSchema,
  NativeWorkflowActionSchema,
  WORKFLOW_MAPPING_VERSION,
} from './workflow-action';

const uuidId = (prefix: string) =>
  z.string().regex(
    new RegExp(`^${prefix}_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`),
  );

export const DecisionIdSchema = uuidId('dec');
export const PolicyRuleIdSchema = IntentRuleIdSchema;
export const PolicyExceptionIdSchema = ExceptionIdSchema;
export const ObservationIdSchema = z.string().regex(/^obs_[a-f0-9]{64}$/);
export const NormalizedHexColorSchema = z.string().regex(/^#[0-9A-F]{6}$/);

export type NormalizedHexColor = z.infer<typeof NormalizedHexColorSchema>;

const uniqueStrings = (values: string[]) => new Set(values).size === values.length;
export const viewportKey = (vp: CaptureViewport) => `${vp.width}x${vp.height}@${vp.deviceScaleFactor}`;
const uniqueViewports = (values: CaptureViewport[]) => new Set(values.map(viewportKey)).size === values.length;

const ExplicitRuleScopeSchema = z.object({
  pageIds: z.array(PageNodeIdSchema).min(1).refine(uniqueStrings, 'Duplicate pageIds in rule scope.'),
  elementKeys: z.array(z.string().min(1)).min(1).refine(uniqueStrings, 'Duplicate elementKeys in rule scope.'),
  browserRoles: z.array(BrowserRoleSchema).min(1).refine(uniqueStrings, 'Duplicate browserRoles in rule scope.'),
  stateIds: z.array(StateNodeIdSchema).min(1).refine(uniqueStrings, 'Duplicate stateIds in rule scope.'),
  viewports: z.array(ViewportSchema).min(1).refine(uniqueViewports, 'Duplicate viewports in rule scope.'),
}).strict();

export const RuleScopeSchema = z.object({
  pageIds: z.union([z.literal('all'), ExplicitRuleScopeSchema.shape.pageIds]),
  elementKeys: z.union([z.literal('all'), ExplicitRuleScopeSchema.shape.elementKeys]),
  browserRoles: z.union([z.literal('all'), ExplicitRuleScopeSchema.shape.browserRoles]),
  stateIds: z.union([z.literal('all'), ExplicitRuleScopeSchema.shape.stateIds]),
  viewports: z.union([z.literal('all'), ExplicitRuleScopeSchema.shape.viewports]),
}).strict();
export type RuleScope = z.infer<typeof RuleScopeSchema>;

export const ExceptionScopeSchema = z.object({
  pageId: z.union([z.literal('all'), PageNodeIdSchema]),
  elementKey: z.union([z.literal('all'), z.string().min(1)]),
  browserRole: z.enum(['link', 'button', 'all']),
  stateId: z.union([z.literal('all'), StateNodeIdSchema]),
  viewport: z.union([z.literal('all'), ViewportSchema]),
}).strict();
export type ExceptionScope = z.infer<typeof ExceptionScopeSchema>;

export const EvidenceReferenceSchema = z.object({
  revisionId: RevisionIdSchema,
  captureSetId: SetIdSchema,
  observationIds: z.array(ObservationIdSchema).min(1).refine(uniqueStrings, 'Duplicate observationIds in evidence reference.'),
}).strict();
export type EvidenceReference = z.infer<typeof EvidenceReferenceSchema>;

export const CtaPolicyRuleSchema = z.object({
  ruleId: PolicyRuleIdSchema,
  cohort: z.literal('checkout_progression'),
  property: z.literal('background-color'),
  targetColor: NormalizedHexColorSchema,
  applicableRevisionIds: z.array(RevisionIdSchema).min(1).refine(uniqueStrings, 'Duplicate revision IDs.'),
  scope: RuleScopeSchema,
  rationale: z.string().trim().min(3).max(2000),
  approvedBy: z.string().min(1),
  approvedAt: z.string().datetime(),
}).strict();
export type CtaPolicyRule = z.infer<typeof CtaPolicyRuleSchema>;

export const CtaScopedExceptionSchema = z.object({
  exceptionId: PolicyExceptionIdSchema,
  ruleId: PolicyRuleIdSchema,
  policyVersion: z.number().int().positive(),
  allowedColor: NormalizedHexColorSchema,
  applicableRevisionIds: z.array(RevisionIdSchema).min(1).refine(uniqueStrings, 'Duplicate revision IDs.'),
  scope: ExceptionScopeSchema,
  rationale: z.string().trim().min(3).max(2000),
  approvedBy: z.string().min(1),
  approvedAt: z.string().datetime(),
}).strict();
export type CtaScopedException = z.infer<typeof CtaScopedExceptionSchema>;

export const PolicyActionSchema = z.enum([
  'standardize',
  'approve_scoped_exception',
  'keep_pending_review',
]);
export type PolicyAction = z.infer<typeof PolicyActionSchema>;

export const CtaPolicyVersionSchema = z.object({
  contractVersion: z.literal(contractVersion),
  decisionId: DecisionIdSchema,
  projectId: ProjectIdSchema,
  policyVersion: z.number().int().positive(),
  priorPolicyVersion: z.number().int().nonnegative(),
  action: PolicyActionSchema,
  status: z.enum(['approved', 'pending_review']),
  constraintsOptimization: z.literal(false),
  applicableRevisionIds: z.array(RevisionIdSchema).min(1).refine(uniqueStrings, 'Duplicate revision IDs.'),
  rule: CtaPolicyRuleSchema.nullable(),
  exceptions: z.array(CtaScopedExceptionSchema),
  evidenceRefs: z.array(EvidenceReferenceSchema).min(1),
  rationale: z.string().trim().min(3).max(2000),
  decidedBy: z.string().min(1),
  decidedAt: z.string().datetime(),
  authMode: z.enum(['local_workspace', 'token_authenticated', 'owner_session']),
}).strict().superRefine((policy, ctx) => {
  if (policy.priorPolicyVersion !== policy.policyVersion - 1) {
    ctx.addIssue({
      code: 'custom',
      path: ['priorPolicyVersion'],
      message: 'priorPolicyVersion must equal policyVersion - 1.',
    });
  }
  if (policy.status === 'approved' && !policy.rule) {
    ctx.addIssue({
      code: 'custom',
      path: ['rule'],
      message: 'Approved policy version requires a non-null rule.',
    });
  }
  if (policy.status === 'pending_review' && (policy.rule !== null || policy.exceptions.length > 0)) {
    ctx.addIssue({
      code: 'custom',
      path: ['status'],
      message: 'Pending review policy version cannot carry an approved rule or exceptions.',
    });
  }
});
export type CtaPolicyVersion = z.infer<typeof CtaPolicyVersionSchema>;

export type PolicyActor = { actorId: string; authMode: 'owner_session' | 'token_authenticated' };

const approvalFields = {
  applicableRevisionIds: z.tuple([RevisionIdSchema]),
  evidenceRefs: z.tuple([EvidenceReferenceSchema]),
  rationale: z.string().trim().min(3).max(2000),
};

const StandardizeRequestSchema = z.object({
  ...approvalFields,
  action: z.literal('standardize'),
  expectedPriorVersion: z.number().int().nonnegative(),
  cohort: z.literal('checkout_progression'),
  property: z.literal('background-color'),
  targetColor: NormalizedHexColorSchema,
  scope: ExplicitRuleScopeSchema,
}).strict();

const ApproveScopedExceptionRequestSchema = z.object({
  ...approvalFields,
  action: z.literal('approve_scoped_exception'),
  expectedPriorVersion: z.number().int().positive(),
  ruleId: PolicyRuleIdSchema,
  allowedColor: NormalizedHexColorSchema,
  scope: z.object({
    pageId: PageNodeIdSchema,
    elementKey: z.string().min(1).refine(key => key !== 'all', 'Exception element must be explicit.'),
    browserRole: BrowserRoleSchema,
    stateId: StateNodeIdSchema,
    viewport: ViewportSchema,
  }).strict(),
}).strict();

export const PolicyDecisionRequestSchema = z.discriminatedUnion('action', [
  StandardizeRequestSchema,
  ApproveScopedExceptionRequestSchema,
]);
export type PolicyDecisionRequest = z.infer<typeof PolicyDecisionRequestSchema>;

export const CreateCaptureSetRequestSchema = z.object({
  revisionId: RevisionIdSchema,
  idempotencyKey: z.string().trim().min(8).max(128),
  pageIds: z.array(PageNodeIdSchema).min(1).max(5).refine(uniqueStrings, 'Duplicate pageIds.'),
  stateId: z.literal(stateId),
  viewports: z.array(ViewportSchema).min(1).max(2).refine(uniqueViewports, 'Duplicate viewports.'),
  renderMode: z.literal('frozen_original_http'),
  verifiedPairCaptureSetId: SetIdSchema.optional(),
}).strict();
export type CreateCaptureSetRequest = z.infer<typeof CreateCaptureSetRequestSchema>;

export const ApiArtifactRefSchema = z.object({
  id: uuidId('art'),
  captureId: uuidId('cap'),
  href: z.string().min(1),
  mimeType: z.literal('image/png'),
  sha256: Sha256HexSchema,
  byteLength: z.number().int().positive(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
}).strict();
export type ApiArtifactRef = z.infer<typeof ApiArtifactRefSchema>;

export const ApiClassificationSchema = z.object({
  cohort: z.string().min(1),
  method: z.literal('semantic_context'),
  version: z.literal(1),
  browserRole: BrowserRoleSchema,
  nativeAction: NativeWorkflowActionSchema,
  workflowAction: CanonicalWorkflowActionSchema.nullable(),
  workflowMappingVersion: z.literal(WORKFLOW_MAPPING_VERSION),
  basis: z.string().min(1),
}).strict();
export type ApiClassification = z.infer<typeof ApiClassificationSchema>;

export type ApiObservation = Omit<Observation, 'artifact' | 'classification'> & {
  classification: ApiClassification | null;
  artifact: ApiArtifactRef | null;
};

export type CaptureSetLifecycleStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'partial'
  | 'failed'
  | 'interrupted';

export type ArtifactFailureReasonCode = 'screenshot_missing' | 'artifact_integrity_mismatch';

export type IntegrityFailure = {
  captureId: string;
  observationId: string;
  artifactId: string;
  code: 'artifact_integrity_mismatch';
  reasonCode?: ArtifactFailureReasonCode;
  detail: string;
};

export type ApiCaptureSetSummary = {
  planned: number;
  attempted: number;
  verified: number;
  needsReview: number;
  notEvaluated: number;
  integrityFailures: number;
};

export type ApiCaptureSetResponse = {
  contractVersion: typeof contractVersion;
  projectId: string;
  revisionId: string;
  captureSetId: string;
  status: CaptureSetLifecycleStatus;
  bundleSha256: string | null;
  stateId: string;
  renderMode: 'frozen_original_http';
  screenshotLimitBytes: number | null;
  producerVersions: string[];
  workflowMappingVersion: typeof WORKFLOW_MAPPING_VERSION;
  isWcagResult: false;
  constraintsOptimization: false;
  summary: ApiCaptureSetSummary;
  observations: ApiObservation[];
  integrityFailures: IntegrityFailure[];
  timings: {
    fixtureVerificationMs: number;
    chromiumLaunchMs: number;
    chromiumLaunches: number;
    sessionMs: number;
    attemptedSlots: number;
    blockedRequests: number;
  } | null;
  error: { code: string; message: string } | null;
  createdAt: string | null;
  updatedAt: string | null;
  completedAt: string | null;
};

export type ObservedOutcome = 'not_evaluated' | 'equal' | 'difference_needs_review';
export type ApprovedPolicyOutcome =
  | 'not_evaluated'
  | 'conforms'
  | 'approved_exception'
  | 'policy_violation';
export type EffectiveComparisonOutcome = ObservedOutcome | ApprovedPolicyOutcome;

export type SlotPolicyOutcome =
  | 'not_evaluated'
  | 'not_applicable'
  | 'conforms'
  | 'approved_exception'
  | 'policy_violation';

export type EvaluatedSlotPolicy = {
  observationId: string;
  pageId: string;
  route: string;
  elementKey: string | null;
  browserRole: 'link' | 'button' | null;
  workflowAction: string | null;
  normalizedColor: string | null;
  outcome: SlotPolicyOutcome;
  exceptionId: string | null;
  reason: CaptureReason | null;
};

export type ExcludedSlot = {
  captureId: string;
  observationId: string;
  pageId: string;
  route: string;
  viewport: CaptureViewport;
  cohort: string | null;
  browserRole: 'link' | 'button' | null;
  workflowAction: string | null;
  exclusionReason: 'outside_approved_cohort';
};

export type ViewportEvaluation = {
  viewport: CaptureViewport;
  viewportKey: string;
  cohort: 'checkout_progression';
  missingSlots: string[];
  incompatibleReasons: CaptureReason[];
  observed: {
    sourceKind: 'observed';
    outcome: ObservedOutcome;
    matchingColor: string | null;
    slots: ApiObservation[];
  };
  inferred: {
    sourceKind: 'inferred';
    method: 'cohort_color_observation';
    version: 1;
    advisoryOnly: true;
    hasPolicyForce: false;
    summary: string;
    observationIds: string[];
  } | null;
  approved: {
    sourceKind: 'designer_approved';
    policyVersion: number;
    ruleId: string | null;
    targetColor: string | null;
    applicable: boolean;
    inapplicabilityReason: 'policy_not_approved' | 'revision_not_applicable' | 'scope_not_applicable' | null;
    outcome: ApprovedPolicyOutcome | null;
    slotOutcomes: EvaluatedSlotPolicy[];
  } | null;
  effectiveOutcome: EffectiveComparisonOutcome;
  isWcagResult: false;
  constraintsOptimization: false;
};

export type IntentEvaluationResponse = {
  contractVersion: typeof contractVersion;
  workflowMappingVersion: typeof WORKFLOW_MAPPING_VERSION;
  projectId: string;
  revisionId: string;
  captureSetId: string;
  bundleSha256: string;
  stateId: string;
  renderMode: 'frozen_original_http';
  producerVersions: string[];
  policyVersion: number | null;
  policyStatus: 'approved' | 'pending_review' | null;
  isWcagResult: false;
  constraintsOptimization: false;
  integrityFailures: IntegrityFailure[];
  excludedCount: number;
  excludedSlots: ExcludedSlot[];
  viewports: ViewportEvaluation[];
  evaluatedAt: string;
};
