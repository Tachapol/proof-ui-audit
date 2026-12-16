import type {
  CrossPageFinding,
  EvaluationStatus,
  ProjectJobRecord,
  UserJourneyEvaluation,
} from '@/lib/project';

export type MapViewMode = 'graph' | 'tree';

export type InspectorTabId = 'issues' | 'intent' | 'journey';

export type DevPanelTabId = 'states' | 'dag' | 'telemetry';

export type FindingScopeFilter =
  | 'all'
  | CrossPageFinding['findingScope'];

export type JourneyOverlayMode = 'off' | UserJourneyEvaluation['executionEnvironment'];

export const EVALUATION_STATUS_LABELS: Record<EvaluationStatus, string> = {
  passed: 'Passed',
  failed: 'Failed',
  needs_review: 'Review',
  not_evaluated: 'N/E',
};

export const FINDING_SCOPE_LABELS: Record<CrossPageFinding['findingScope'], string> = {
  shared_component: 'Shared Component',
  cross_page_consistency: 'Cross-Page Drift',
  page_local: 'Page-Local',
  journey: 'Journey / Interaction',
};

export const JOB_TASK_KIND_LABELS: Record<ProjectJobRecord['tasks'][number]['kind'], string> = {
  build_graph: 'Build Project Graph',
  extract_intent: 'Extract Design Intent',
  audit_page: 'Audit Page DOM & WCAG',
  cross_page_diff: 'Cross-Page Consistency Diff',
  run_journey: 'Playwright Checkout Journey',
  plan_optimization: 'Plan Global Fixes',
  optimize_page: 'Optimize Page',
  verify_candidate: 'Verify Candidate',
  build_report: 'Compile Review Report',
};
