import type {
  ApiCaptureSetResponse,
  ApiObservation,
  ApprovedPolicyOutcome,
  CaptureSetLifecycleStatus,
  CtaPolicyRule,
  CtaPolicyVersion,
  CtaScopedException,
  EffectiveComparisonOutcome,
  EvaluatedSlotPolicy,
  ExcludedSlot,
  IntegrityFailure,
  IntentEvaluationResponse,
  ViewportEvaluation,
} from '@/lib/project/intent/policy-contract';

export type {
  ApiCaptureSetResponse,
  ApiObservation,
  ApprovedPolicyOutcome,
  CaptureSetLifecycleStatus,
  CtaPolicyRule,
  CtaPolicyVersion,
  CtaScopedException,
  EffectiveComparisonOutcome,
  EvaluatedSlotPolicy,
  ExcludedSlot,
  IntegrityFailure,
  IntentEvaluationResponse,
  ViewportEvaluation,
};

export type M4AuthMode = CtaPolicyVersion['authMode'] | 'owner_session';
export type M4PolicyVersion = Omit<CtaPolicyVersion, 'authMode'> & {
  authMode: M4AuthMode;
};
export type M4InapplicabilityReason =
  | 'policy_not_approved'
  | 'revision_not_applicable'
  | 'scope_not_applicable'
  | null;
export type M4ApprovedViewportEvaluation = Omit<
  NonNullable<ViewportEvaluation['approved']>,
  'inapplicabilityReason'
> & {
  inapplicabilityReason: M4InapplicabilityReason;
};
export type M4ViewportEvaluation = Omit<ViewportEvaluation, 'approved'> & {
  approved: M4ApprovedViewportEvaluation | null;
};
export type M4IntentEvaluationResponse = Omit<IntentEvaluationResponse, 'viewports'> & {
  viewports: M4ViewportEvaluation[];
};

export interface OwnerSessionInfo {
  reviewerId: string;
  expiresAt: string;
}

export interface OwnerSessionStatus {
  writesEnabled: boolean;
  browserApprovalAvailable: boolean;
  session: OwnerSessionInfo | null;
}

export interface PolicyHistoryResponse {
  contractVersion: string;
  projectId: string;
  latestVersion: number;
  constraintsOptimization: false;
  versions: M4PolicyVersion[];
}

export interface ExplicitViewport {
  width: number;
  height: number;
  deviceScaleFactor: number;
}

export interface StandardizePolicyPayload {
  action: 'standardize';
  expectedPriorVersion: number;
  cohort: 'checkout_progression';
  property: 'background-color';
  targetColor: string;
  applicableRevisionIds: [string];
  scope: {
    pageIds: string[];
    elementKeys: string[];
    browserRoles: Array<'link' | 'button'>;
    stateIds: string[];
    viewports: ExplicitViewport[];
  };
  evidenceRefs: [
    {
      revisionId: string;
      captureSetId: string;
      observationIds: string[];
    },
  ];
  rationale: string;
}

export interface ApproveScopedExceptionPayload {
  action: 'approve_scoped_exception';
  expectedPriorVersion: number;
  ruleId: string;
  allowedColor: string;
  applicableRevisionIds: [string];
  scope: {
    pageId: string;
    elementKey: string;
    browserRole: 'link' | 'button';
    stateId: string;
    viewport: ExplicitViewport;
  };
  evidenceRefs: [
    {
      revisionId: string;
      captureSetId: string;
      observationIds: [string];
    },
  ];
  rationale: string;
}

export type PolicyDecisionPayload = StandardizePolicyPayload | ApproveScopedExceptionPayload;

export interface IntentProjectSummary {
  projectId: string;
  projectName: string;
  revisionId: string;
  pageCount: number;
}

export interface CaptureSetListResponse {
  contractVersion: string;
  workflowMappingVersion: string;
  projectId: string;
  revisionId: string;
  state: 'empty' | 'available';
  captureSets: ApiCaptureSetResponse[];
}

export type ViewportFilter = 'all' | '1280x800@1' | '320x640@1';
export type StatusFilter = 'all' | 'verified' | 'needs_review' | 'not_evaluated';

export interface ObservedColorToken {
  key: string;
  normalized: string | null;
  computed: string;
  property: 'background-color';
  verified: boolean;
  occurrences: Array<{
    observationId: string;
    route: string;
    viewportKey: string;
    accessibleName: string | null;
    browserRole: string | null;
    workflowAction: string | null;
  }>;
}
