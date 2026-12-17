import crypto from 'node:crypto';
import type { ProjectSummary } from './backend/measurements';
import {
  CHECKLIST_METRICS,
  type BatchAuditReport,
  type ChecklistMetricDefinition,
  type ChecklistStatus,
  type ChecklistSummary,
} from '@/lib/checklist/types';
import {
  effectiveReviewDisposition,
  type AuditRun,
  type AuditStatus,
  type GroupedUXIssue,
  type Viewport,
} from '@/lib/schema/ux-issue';
import {
  PROJECT_SCHEMA_VERSION,
  createDeterministicId,
  OperationalMetricMetaSchema,
  type Applicability,
  type EvaluationStatus,
  type OperationalMetricMeta,
  type PageNodeId,
  type ProjectOwnership,
  type RevisionId,
} from './ids';
import {
  CrossPageFindingSchema,
  EvidenceRecordSchema,
  ProjectGraphSchema,
  type CrossPageFinding,
  type EvidenceRecord,
  type ProjectGraph,
  type ProjectPageNode,
} from './schema';

const EMPTY_SHA256 = crypto.createHash('sha256').update('', 'utf8').digest('hex');

export function mapChecklistStatusToEvaluation(status: ChecklistStatus): {
  status: EvaluationStatus;
  applicability: Applicability;
  notEvaluatedReason?: string;
} {
  switch (status) {
    case 'pass':
      return { status: 'passed', applicability: 'applicable' };
    case 'fail':
      return { status: 'failed', applicability: 'applicable' };
    case 'needsReview':
      return { status: 'needs_review', applicability: 'applicable' };
    case 'notApplicable':
      return {
        status: 'not_evaluated',
        applicability: 'not_applicable',
        notEvaluatedReason: 'Checklist metric reported notApplicable for this page DOM.',
      };
  }
}

export function mapAuditStatusToEvaluation(status: AuditStatus): {
  status: EvaluationStatus;
  applicability: Applicability;
} {
  switch (status) {
    case 'pass':
      return { status: 'passed', applicability: 'applicable' };
    case 'candidateFail':
      return { status: 'failed', applicability: 'applicable' };
    case 'needsReview':
      return { status: 'needs_review', applicability: 'applicable' };
  }
}

export function adaptChecklistMetricDefinition(
  def: ChecklistMetricDefinition
): OperationalMetricMeta {
  const isAdvisory =
    def.id === 'touch-target-spacing' ||
    def.id === 'heading-hierarchy' ||
    def.criterion.startsWith('Project Advisory') ||
    def.criterion.startsWith('Apple HIG') ||
    def.criterion.startsWith('Material Design') ||
    def.criterion.startsWith('Nielsen');

  return OperationalMetricMetaSchema.parse({
    metricId: def.id,
    scope: 'page',
    pillar: def.pillar,
    group: def.group,
    title: def.title,
    criterion: def.criterion,
    defaultPriority: def.priority,
    measurementMethod: def.source === 'audit-rule' ? 'audit_rule' : 'dom_check',
    validationStatus: def.criterion.startsWith('WCAG')
      ? 'wcag_standard'
      : isAdvisory
        ? 'project_advisory'
        : 'heuristic_uncalibrated',
    implementationVersion: 'v1.0-semester1',
    knownLimitations:
      def.source === 'dom-check'
        ? ['Single rendered resting state only unless explicitly exercised via Playwright journey.']
        : ['Rule-specific coverage per configured audit viewports.'],
  });
}

export function adaptChecklistMetricDefinitions(): OperationalMetricMeta[] {
  return CHECKLIST_METRICS.map(adaptChecklistMetricDefinition);
}

export function adaptChecklistSummaryToEvidence(params: {
  ownership: ProjectOwnership;
  pageId: PageNodeId;
  summary: ChecklistSummary | ProjectSummary;
  viewport?: Viewport;
  recordedAt?: string;
}): EvidenceRecord[] {
  const recordedAt = params.recordedAt ?? new Date().toISOString();

  return params.summary.items.map((item) => {
    const details = 'measurements' in item ? item : undefined;
    const mapped = item.status === 'notEvaluated'
      ? { status: 'not_evaluated', applicability: item.applicability, notEvaluatedReason: item.measuredSummary }
      : mapChecklistStatusToEvaluation(item.status);
    const measured = details?.measurements.filter((entry) =>
      entry.executionStatus === 'completed' || entry.executionStatus === 'partial');
    const viewport = details ? (measured?.length === 1 ? measured[0].viewport : undefined) : params.viewport;
    const metricDef = CHECKLIST_METRICS.find((m) => m.id === item.id);
    const evidenceKind =
      metricDef?.source === 'audit-rule'
        ? item.id === 'touch-target-spacing' || item.id === 'heading-hierarchy'
          ? 'pilot_advisory'
          : 'wcag_rule'
        : 'dom_measurement';

    return EvidenceRecordSchema.parse({
      schemaVersion: PROJECT_SCHEMA_VERSION,
      ownership: params.ownership,
      evidenceId: createDeterministicId(
        'evd',
        `${params.ownership.revisionId}:${params.pageId}:checklist:${item.id}`
      ),
      evidenceKind,
      pageId: params.pageId,
      viewport,
      selector: item.rawSelectors?.[0] || item.samples?.[0],
      metricId: item.id,
      metricVersion: 'v1.0-semester1',
      status: mapped.status,
      applicability: mapped.applicability,
      notEvaluatedReason: details && item.status === 'notApplicable' ? item.measuredSummary : mapped.notEvaluatedReason,
      observed: {
        affectedCount: item.affectedCount,
        samples: item.samples,
        rawSelectors: item.rawSelectors ?? [],
        viewportLabel: item.viewport,
        ...(details && {
          viewportMeasurements: details.measurements,
          occurrences: details.occurrences,
        }),
      },
      expected: {
        criterion: item.criterion,
        priority: item.priority,
        recommendation: item.recommendation,
      },
      measuredSummary: item.measuredSummary,
      artifactRefs: [],
      sandboxAnnotations: [],
      provenance: {
        sourceKind: 'observed',
        method: 'deterministic_dom',
        confidence: item.status === 'notEvaluated' ? 0 : item.status === 'needsReview' ? 0.6 : 1,
        producerVersion: 'v1.0-semester1',
        recordedAt,
      },
    });
  });
}

function adaptGroupedIssueToFindingAndEvidence(params: {
  ownership: ProjectOwnership;
  pageId: PageNodeId;
  run: AuditRun;
  group: GroupedUXIssue;
}): { evidence: EvidenceRecord; finding: CrossPageFinding } {
  const { ownership, pageId, run, group } = params;
  const rep = group.representative;
  const mapped = mapAuditStatusToEvaluation(group.status);
  const evidenceId = createDeterministicId(
    'evd',
    `${ownership.revisionId}:${pageId}:run:${run.id}:${group.fingerprint}`
  );

  const evidence = EvidenceRecordSchema.parse({
    schemaVersion: PROJECT_SCHEMA_VERSION,
    ownership,
    evidenceId,
    evidenceKind: rep.metric ? 'pilot_advisory' : 'wcag_rule',
    pageId,
    viewport: rep.viewport,
    selector: rep.selector,
    boundingBox: rep.boundingBox,
    metricId: rep.ruleId,
    metricVersion: rep.metric?.metricVersion ?? 'v1.0-semester1',
    status: mapped.status,
    applicability: mapped.applicability,
    observed: {
      ...rep.measured,
      rawOccurrencesCount: group.rawOccurrencesCount,
    },
    expected: {
      ...rep.expected,
      wcagCriterion: rep.wcagCriterion,
    },
    measuredSummary: rep.description,
    artifactRefs: rep.screenshotPath
      ? [
          {
            kind: 'screenshot',
            pathOrUri: rep.screenshotPath,
            viewport: rep.viewport,
          },
        ]
      : [],
    sandboxAnnotations: [],
    provenance: {
      sourceKind: 'observed',
      method: 'deterministic_dom',
      confidence: group.status === 'needsReview' ? 0.6 : 1,
      producerVersion: 'v1.0-semester1',
      recordedAt: run.timestamp,
    },
  });

  const disposition = effectiveReviewDisposition(group);
  const finding = CrossPageFindingSchema.parse({
    schemaVersion: PROJECT_SCHEMA_VERSION,
    ownership,
    findingId: createDeterministicId(
      'fnd',
      `${ownership.revisionId}:${pageId}:${run.id}:${group.fingerprint}`
    ),
    findingScope: 'page_local',
    category: rep.ruleId,
    metricIds: [rep.ruleId],
    title: rep.title,
    description: rep.description,
    status: mapped.status,
    applicability: mapped.applicability,
    priority: group.currentPriority,
    priorityRationale: rep.priorityRationale,
    affectedPageIds: [pageId],
    affectedStateIds: [],
    affectedJourneyIds: [],
    evidenceIds: [evidenceId],
    proposedFix: group.proposedFix
      ? {
          summary: `CSS override for ${group.proposedFix.selector}`,
          targetScope: 'page_local',
          recommendedCssOrPatch: group.proposedFix.css,
          verificationStatus: 'unverified',
        }
      : undefined,
    provenance: {
      sourceKind: 'observed',
      method: 'adapter_import',
      confidence: group.status === 'needsReview' ? 0.6 : 1,
      producerVersion: 'v1.0-semester1',
      recordedAt: run.timestamp,
    },
    designerReview:
      disposition && group.reviewedAt && group.reviewer
        ? {
            disposition,
            reason: group.reviewReason || group.designerReason || 'Imported disposition',
            reviewer: group.reviewer,
            reviewedAt: group.reviewedAt,
          }
        : undefined,
    dependencyEntityIds: [pageId],
  });

  return { evidence, finding };
}

/**
 * Compatibility adapter bridging Track B (`AuditRun` / `GroupedUXIssue` / `PilotMetricResult`)
 * into unified Project v2.0.0 `EvidenceRecord[]` and `CrossPageFinding[]`.
 */
export function adaptLegacyAuditRunToProjectRecords(params: {
  ownership: ProjectOwnership;
  pageId: PageNodeId;
  run: AuditRun;
}): { evidence: EvidenceRecord[]; findings: CrossPageFinding[] } {
  const evidence: EvidenceRecord[] = [];
  const findings: CrossPageFinding[] = [];

  for (const group of params.run.groupedIssues) {
    const converted = adaptGroupedIssueToFindingAndEvidence({
      ownership: params.ownership,
      pageId: params.pageId,
      run: params.run,
      group,
    });
    evidence.push(converted.evidence);
    findings.push(converted.finding);
  }

  for (const pilot of params.run.metricResults || []) {
    if (pilot.executionStatus === 'skipped' || pilot.executionStatus === 'error') {
      evidence.push(
        EvidenceRecordSchema.parse({
          schemaVersion: PROJECT_SCHEMA_VERSION,
          ownership: params.ownership,
          evidenceId: createDeterministicId(
            'evd',
            `${params.ownership.revisionId}:${params.pageId}:pilot:${pilot.metricId}:${pilot.viewport.width}`
          ),
          evidenceKind: 'pilot_advisory',
          pageId: params.pageId,
          viewport: pilot.viewport,
          selector: pilot.scopeSelector ?? undefined,
          metricId: pilot.metricId,
          metricVersion: pilot.metricVersion,
          status: 'not_evaluated',
          applicability:
            pilot.applicability === 'not_applicable' ? 'not_applicable' : 'unknown',
          notEvaluatedReason: pilot.reason || `Pilot executionStatus=${pilot.executionStatus}`,
          observed: { limitations: pilot.limitations, executionStatus: pilot.executionStatus },
          expected: { unit: pilot.unit },
          measuredSummary: pilot.reason || 'Pilot check not evaluated',
          artifactRefs: [],
          sandboxAnnotations: [],
          provenance: {
            sourceKind: 'observed',
            method: 'adapter_import',
            confidence: 0,
            producerVersion: 'v1.0-semester1',
            recordedAt: params.run.timestamp,
          },
        })
      );
    }
  }

  return { evidence, findings };
}

/**
 * Compatibility adapter bridging Track A's client-side `BatchAuditReport` into
 * a validated Project v2.0.0 `ProjectGraph` + `EvidenceRecord[]` + `CrossPageFinding[]`.
 */
export function adaptBatchAuditReportToProjectSeed(params: {
  projectId: ProjectOwnership['projectId'];
  revisionId: RevisionId;
  report: BatchAuditReport;
  pageContentHashes?: Record<string, string>;
}): {
  graph: ProjectGraph;
  evidence: EvidenceRecord[];
  findings: CrossPageFinding[];
} {
  const ownership: ProjectOwnership = {
    projectId: params.projectId,
    revisionId: params.revisionId,
    ownerScope: 'workspace',
    workspaceKey: params.report.projectName,
  };

  const pages: ProjectPageNode[] = [];
  const evidence: EvidenceRecord[] = [];
  const findings: CrossPageFinding[] = [];

  for (const pageEntry of params.report.pages) {
    const pageId = createDeterministicId('page', `${params.projectId}:${pageEntry.page}`);
    const contentHash = params.pageContentHashes?.[pageEntry.page] || EMPTY_SHA256;

    pages.push({
      pageId,
      routePath: `/${pageEntry.page.replace(/^\/+/, '')}`,
      canonicalFilename: pageEntry.page,
      title: pageEntry.page,
      contentHash,
      sourceMode: 'static_bundle',
      viewportsAudited: [
        { width: 1280, height: 800 },
        { width: 320, height: 640 },
      ],
      sharedComponentIds: [],
      legacyAuditRefs: {
        auditRunIds: [],
        checklistPageHint: pageEntry.page,
      },
      coverage: {
        applicable: pageEntry.summary.totalMetrics,
        passed: pageEntry.summary.totalPassed,
        failed: pageEntry.summary.totalFailed,
        needsReview: pageEntry.summary.totalNeedsReview,
        notEvaluated: pageEntry.summary.totalNotApplicable,
        notApplicable: pageEntry.summary.totalNotApplicable,
      },
    });

    const pageEvidence = adaptChecklistSummaryToEvidence({
      ownership,
      pageId,
      summary: pageEntry.summary,
      recordedAt: params.report.auditedAt,
    });
    evidence.push(...pageEvidence);

    for (const item of pageEntry.summary.priorityList) {
      const mapped = mapChecklistStatusToEvaluation(item.status);
      const matchingEv = pageEvidence.find((e) => e.metricId === item.id);
      if (!matchingEv) continue;

      findings.push(
        CrossPageFindingSchema.parse({
          schemaVersion: PROJECT_SCHEMA_VERSION,
          ownership,
          findingId: createDeterministicId(
            'fnd',
            `${params.revisionId}:${pageId}:checklist:${item.id}`
          ),
          findingScope: 'page_local',
          category: item.pillar,
          metricIds: [item.id],
          title: `${item.title} (${pageEntry.page})`,
          description: item.measuredSummary,
          status: mapped.status,
          applicability: mapped.applicability,
          priority: item.priority,
          priorityRationale: `${item.criterion}: ${item.recommendation}`,
          affectedPageIds: [pageId],
          affectedStateIds: [],
          affectedJourneyIds: [],
          evidenceIds: [matchingEv.evidenceId],
          provenance: {
            sourceKind: 'observed',
            method: 'adapter_import',
            confidence: item.status === 'needsReview' ? 0.6 : 1,
            producerVersion: 'v1.0-semester1',
            recordedAt: params.report.auditedAt,
          },
          dependencyEntityIds: [pageId],
        })
      );
    }
  }

  const graph = ProjectGraphSchema.parse({
    schemaVersion: PROJECT_SCHEMA_VERSION,
    ownership,
    graphVersion: 1,
    createdAt: params.report.auditedAt,
    updatedAt: params.report.auditedAt,
    entryPageId: pages[0].pageId,
    pages,
    states: [],
    edges: [],
    dependencies: [],
  });

  return { graph, evidence, findings };
}
