import type {
  ApiCaptureSetResponse,
  ApiObservation,
  CaptureSetLifecycleStatus,
  ExcludedSlot,
  IntegrityFailure,
  IntentEvaluationResponse,
  ViewportEvaluation,
} from '@/lib/project/intent/policy-contract';

export type {
  ApiCaptureSetResponse,
  ApiObservation,
  CaptureSetLifecycleStatus,
  ExcludedSlot,
  IntegrityFailure,
  IntentEvaluationResponse,
  ViewportEvaluation,
};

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
