import {
  escapeHtml,
  safeCodeFence,
  safeInlineCode,
  sanitizeMarkdownProse,
} from '@/lib/report/markdown-export';
import type { DesignerEvaluationReport } from './contract';
import { journeyChoices, journeyStepFields, journeySummary, type ReportField } from './journey-presentation';

function cell(value: string): string {
  return escapeHtml(sanitizeMarkdownProse(value)).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function journeyText(value: string): string {
  return escapeHtml(value).replace(/[\r\n]+/g, ' ').replace(/[\\`*_\[\]~]/g, '\\$&');
}

function journeyFields(fields: ReportField[]): string[] {
  return fields.map(([label, value, href]) =>
    `- **${label}** — ${journeyText(value)}${href ? ` · [Screenshot](${href})` : ''}`,
  );
}

function formatCoverageLine(c: {
  applicable: number;
  passed: number;
  failed: number;
  needsReview: number;
  notEvaluated: number;
  notApplicable: number;
}): string {
  return `applicable: ${c.applicable}, passed: ${c.passed}, failed: ${c.failed}, needsReview: ${c.needsReview}, notEvaluated: ${c.notEvaluated}, notApplicable: ${c.notApplicable}`;
}

export function formatDesignerEvaluationMarkdown(report: DesignerEvaluationReport): string {
  const lines: string[] = [];

  lines.push('# ProofUI Designer Evaluation Report');
  lines.push('');
  lines.push(`- **Contract Version**: ${safeInlineCode(report.contractVersion)}`);
  lines.push(`- **Generated At**: ${safeInlineCode(report.generatedAt)}`);
  lines.push(`- **Project**: ${cell(report.project.projectName)} (${safeInlineCode(report.project.projectId)})`);
  lines.push(`- **Revision**: ${safeInlineCode(report.project.revisionId)} · ${cell(report.project.revisionLabel)} (${safeInlineCode(report.project.revisionStatus)})`);
  lines.push(`- **Selected Audit Job**: ${report.selection.jobId ? safeInlineCode(report.selection.jobId) : 'None (not evaluated)'}`);
  lines.push(`- **Selected CTA Capture Set**: ${report.selection.captureSetId ? safeInlineCode(report.selection.captureSetId) : 'None (not evaluated)'}`);
  lines.push(`- **Selected Policy Version**: ${report.selection.policyVersion !== null ? `v${report.selection.policyVersion}` : 'None (observed & advisory only)'}`);
  lines.push('');

  lines.push('> [!IMPORTANT]');
  lines.push('> **Read-only · No collapsed composite score · CTA intent is not a WCAG result (`isWcagResult: false`, `constraintsOptimization: false`).**');
  lines.push('');

  // 1. Executive Summary
  lines.push('## 1. Executive Summary & Coverage');
  lines.push('');
  const s = report.executiveSummary;
  lines.push('| Dimension | Status / Value | Coverage / Details |');
  lines.push('| :--- | :--- | :--- |');
  lines.push(`| Pages in Project | ${s.totalPages} | ${s.pagesAuditedInSelectedJob}/${s.totalPages} audited in selected job |`);
  lines.push(`| Page-Level Audit (36 metrics) | ${safeInlineCode(s.pageAuditStatus)} | ${formatCoverageLine(s.pageAuditCoverage)} |`);
  lines.push(
    `| CTA Intent Evidence | ${safeInlineCode(s.ctaIntentStatus)} | ${
      s.ctaIntentSlotSummary
        ? `planned: ${s.ctaIntentSlotSummary.planned}, verified: ${s.ctaIntentSlotSummary.verified}, needsReview: ${s.ctaIntentSlotSummary.needsReview}, notEvaluated: ${s.ctaIntentSlotSummary.notEvaluated}, integrityFailures: ${s.ctaIntentSlotSummary.integrityFailures}`
        : 'Not selected'
    } |`,
  );
  lines.push(
    `| Approved CTA Policy | ${safeInlineCode(s.approvedPolicyStatus)} | ${
      s.approvedPolicyVersion !== null ? `Evaluating v${s.approvedPolicyVersion}` : 'Not selected'
    } · history: ${s.policyHistoryCount} version(s) (latest v${s.latestPolicyVersion}) |`,
  );
  lines.push(`| Revision-level journeys | ${safeInlineCode(s.journeyEvaluationStatus)} | ${report.userJourneys.evaluations.length} evaluation(s) recorded |`);
  const interactive = report.userJourneys.interactive;
  if (interactive) {
    lines.push(`| Interactive journey | ${safeInlineCode(interactive.observed.outcome)} | Pinned to ${safeInlineCode(interactive.provenance.viewportKey)} |`);
  }
  lines.push(
    `| Recommendations | ${s.recommendationCounts.total} total | P0: ${s.recommendationCounts.P0}, P1: ${s.recommendationCounts.P1}, P2: ${s.recommendationCounts.P2}, P3: ${s.recommendationCounts.P3} |`,
  );
  lines.push(`| Integrity Failures | ${s.integrityFailureCount} | Path-free artifact verification status |`);
  lines.push('');

  // 2. Project Map Overview
  lines.push('## 2. Project Map Overview');
  lines.push('');
  lines.push(`- **Graph Version**: ${report.projectMap.graphVersion}`);
  lines.push(`- **Entry Page ID**: ${safeInlineCode(report.projectMap.entryPageId)}`);
  lines.push(`- **Transition Edges**: ${report.projectMap.edgeSummary.total} total`);
  lines.push('');
  lines.push('| Route | Title | Selected Job Status | Stored Coverage | Content Hash (prefix) |');
  lines.push('| :--- | :--- | :--- | :--- | :--- |');
  for (const page of report.projectMap.pages) {
    lines.push(
      `| ${safeInlineCode(page.routePath)} | ${cell(page.title)} | ${safeInlineCode(page.selectedJobStatus)} | ${formatCoverageLine(page.storedCoverage)} | ${safeInlineCode(page.contentHash.slice(0, 12))} |`,
    );
  }
  lines.push('');

  if (report.projectMap.sharedComponents.length > 0) {
    lines.push('### Shared Component Clusters');
    lines.push('');
    lines.push('| Label | Role | Instances | Drift Count |');
    lines.push('| :--- | :--- | ---: | ---: |');
    for (const c of report.projectMap.sharedComponents) {
      lines.push(`| ${cell(c.label)} | ${safeInlineCode(c.componentRole)} | ${c.instanceCount} | ${c.driftCount} |`);
    }
    lines.push('');
  }

  // 3. Page-Level Audit Results
  lines.push('## 3. Page-Level Audit Results');
  lines.push('');
  if (report.pageAudit.status === 'not_evaluated' || !report.pageAudit.job) {
    lines.push(`*Not evaluated:* ${cell(report.pageAudit.notEvaluatedReason ?? 'No audit job selected.')}`);
    lines.push('');
  } else {
    const job = report.pageAudit.job;
    lines.push(`- **Job ID**: ${safeInlineCode(job.jobId)} (${safeInlineCode(job.status)}, mode: ${safeInlineCode(job.mode)})`);
    lines.push(`- **Scope**: ${safeInlineCode(job.targetType)} (${job.scopedPageCount} page(s))`);
    lines.push(`- **Tasks**: completed ${job.coverage.completedTasks}/${job.coverage.totalTasks}, failed ${job.coverage.failedTasks}, skipped ${job.coverage.skippedTasks}`);
    lines.push('');

    for (const page of report.pageAudit.pages) {
      lines.push(`### ${cell(page.routePath)} — ${cell(page.title)} (${safeInlineCode(page.taskStatus)})`);
      lines.push('');
      if (page.taskStatus !== 'completed' || !page.coverage) {
        lines.push(`*${page.taskStatus === 'not_in_job_scope' ? 'Not in selected job scope — excluded from denominators.' : `Task status: ${page.taskStatus}`}${page.error ? ` — ${cell(page.error)}` : ''}*`);
        lines.push('');
        continue;
      }
      lines.push(`- **Coverage**: ${formatCoverageLine(page.coverage)}`);
      lines.push('');
      const flagged = page.metrics.filter((m) => m.status === 'fail' || m.status === 'needsReview');
      if (flagged.length === 0) {
        lines.push('All applicable metrics passed or were not applicable / not evaluated.');
        lines.push('');
      } else {
        lines.push('| Metric | Priority | Status | Criterion | Summary |');
        lines.push('| :--- | :--- | :--- | :--- | :--- |');
        for (const m of flagged) {
          lines.push(
            `| ${cell(m.title)} (${safeInlineCode(m.metricId)}) | ${m.priority} | ${safeInlineCode(m.status)} | ${cell(m.criterion)} | ${cell(m.measuredSummary)} |`,
          );
        }
        lines.push('');
      }
    }
  }

  // 4. Cross-Page CTA Intent & Approved Policy
  lines.push('## 4. Cross-Page CTA Intent & Approved Policy');
  lines.push('');
  lines.push('*Design consistency evaluation only — `isWcagResult: false`, `constraintsOptimization: false`.*');
  lines.push('');

  if (report.ctaIntent.integrityFailures.length > 0) {
    lines.push('> [!WARNING]');
    lines.push('> **Artifact Integrity Failures Detected**');
    for (const f of report.ctaIntent.integrityFailures) {
      lines.push(`> - ${safeInlineCode(f.captureId)} / ${safeInlineCode(f.artifactId)}: ${safeInlineCode(f.code)} — ${cell(f.detail)}`);
    }
    lines.push('');
  }

  if (report.ctaIntent.status === 'not_evaluated' || !report.ctaIntent.captureSet) {
    lines.push(`*Not evaluated:* ${cell(report.ctaIntent.notEvaluatedReason ?? 'No CTA capture set selected.')}`);
    lines.push('');
  } else {
    const cs = report.ctaIntent.captureSet;
    lines.push(`- **Capture Set ID**: ${safeInlineCode(cs.captureSetId)} (${safeInlineCode(cs.status)})`);
    lines.push(`- **State / Render Mode**: ${safeInlineCode(cs.stateId)} · ${safeInlineCode(cs.renderMode)}`);
    lines.push(`- **Producer / Mapping**: ${cs.producerVersions.map((v) => safeInlineCode(v)).join(', ') || 'none'} · ${safeInlineCode(cs.workflowMappingVersion)}`);
    lines.push(`- **Bundle SHA-256**: ${cs.bundleSha256 ? safeInlineCode(cs.bundleSha256) : 'unavailable'}`);
    lines.push('');

    lines.push('### 4.1 Observed Tokens');
    lines.push('');
    if (report.ctaIntent.observedTokens.length === 0) {
      lines.push('No observed color tokens recorded.');
    } else {
      lines.push('| Normalized Color | Computed CSS | Verified | Slots | Locations |');
      lines.push('| :--- | :--- | :--- | ---: | :--- |');
      for (const tok of report.ctaIntent.observedTokens) {
        const locs = tok.locations.map((l) => `${l.route} (${l.viewportKey.replace('@1', '')})`).join(', ');
        lines.push(
          `| ${tok.normalized ? safeInlineCode(tok.normalized) : 'Diagnostic only'} | ${safeInlineCode(tok.computed)} | ${tok.verified ? 'Yes' : 'No'} | ${tok.slotCount} | ${cell(locs)} |`,
        );
      }
    }
    lines.push('');

    if (report.ctaIntent.evaluation) {
      lines.push('### 4.2 Per-Viewport Comparison (Observed / Inferred / Approved)');
      lines.push('');
      for (const vp of report.ctaIntent.evaluation.viewports) {
        lines.push(`#### ${vp.viewport.width}×${vp.viewport.height} (DPR ${vp.viewport.deviceScaleFactor})`);
        lines.push('');
        lines.push(`- **Observed Layer**: ${safeInlineCode(vp.observed.outcome)}${vp.observed.matchingColor ? ` (${safeInlineCode(vp.observed.matchingColor)})` : ''}`);
        lines.push(
          `- **Inferred Advisory Layer**: ${
            vp.inferred ? `${cell(vp.inferred.summary)} (advisory only, no policy force)` : 'Unavailable (incomplete comparable evidence)'
          }`,
        );
        if (vp.approved) {
          lines.push(
            `- **Approved Policy Layer (v${vp.approved.policyVersion})**: ${
              vp.approved.applicable
                ? `${safeInlineCode(vp.approved.outcome ?? 'not_evaluated')}${vp.approved.targetColor ? ` (target ${safeInlineCode(vp.approved.targetColor)})` : ''}`
                : `Not applicable (${safeInlineCode(vp.approved.inapplicabilityReason ?? 'scope_not_applicable')})`
            }`,
          );
          for (const slotOutcome of vp.approved.slotOutcomes) {
            lines.push(
              `  - ${safeInlineCode(slotOutcome.route)}: ${slotOutcome.normalizedColor ? safeInlineCode(slotOutcome.normalizedColor) : 'unverified'} → ${safeInlineCode(slotOutcome.outcome)}${slotOutcome.exceptionId ? ` (exception ${safeInlineCode(slotOutcome.exceptionId)})` : ''}`,
            );
          }
        } else {
          lines.push('- **Approved Policy Layer**: Not selected (observed & advisory only)');
        }
        lines.push('');
      }

      if (report.ctaIntent.evaluation.excludedSlots.length > 0) {
        lines.push('### 4.3 Excluded Non-Cohort Controls');
        lines.push('');
        lines.push('| Route | Viewport | Cohort | Role & Action |');
        lines.push('| :--- | :--- | :--- | :--- |');
        for (const ex of report.ctaIntent.evaluation.excludedSlots) {
          lines.push(
            `| ${safeInlineCode(ex.route)} | ${ex.viewport.width}×${ex.viewport.height} | ${ex.cohort ? safeInlineCode(ex.cohort) : 'unresolved'} | ${ex.browserRole ? `${cell(ex.browserRole)} · ${cell(ex.workflowAction ?? 'unmapped')}` : 'ambiguous / unresolved'} |`,
          );
        }
        lines.push('');
      }
    }

    lines.push('### 4.4 Evidence Handles (No Base64 / No Local Paths)');
    lines.push('');
    lines.push('| Route | Viewport | Status | Observation ID | Artifact Handle | SHA-256 (prefix) |');
    lines.push('| :--- | :--- | :--- | :--- | :--- | :--- |');
    for (const obs of report.ctaIntent.observations) {
      lines.push(
        `| ${safeInlineCode(obs.route)} | ${obs.viewport.width}×${obs.viewport.height} | ${safeInlineCode(obs.evaluationStatus)} | ${safeInlineCode(obs.observationId.slice(0, 14))} | ${obs.artifact ? safeInlineCode(obs.artifact.href) : '—'} | ${obs.artifact ? safeInlineCode(obs.artifact.sha256.slice(0, 12)) : '—'} |`,
      );
    }
    lines.push('');
  }

  lines.push('### 4.5 Immutable Policy History');
  lines.push('');
  if (report.ctaIntent.policyHistory.versions.length === 0) {
    lines.push('No policy versions have been recorded for this project.');
  } else {
    lines.push('| Version | Action | Target | Exceptions | Decided By | Decided At | Rationale |');
    lines.push('| :--- | :--- | :--- | ---: | :--- | :--- | :--- |');
    for (const ver of report.ctaIntent.policyHistory.versions) {
      lines.push(
        `| v${ver.policyVersion} | ${safeInlineCode(ver.action)} | ${ver.rule ? safeInlineCode(ver.rule.targetColor) : 'None'} | ${ver.exceptions.length} | ${cell(ver.decidedBy)} (${safeInlineCode(ver.authMode)}) | ${safeInlineCode(ver.decidedAt)} | ${cell(ver.rationale)} |`,
      );
    }
  }
  lines.push('');

  // 5. User Journeys
  lines.push('## 5. User Journey Evaluations');
  lines.push('');
  if (report.userJourneys.status === 'not_evaluated') {
    if (!interactive) {
      lines.push(`*Not evaluated:* ${cell(report.userJourneys.notEvaluatedReason ?? 'No journey evaluations recorded.')}`);
    }
  } else {
    lines.push('| Journey ID | Status | Environment | Task Completed | Actions | Duration (ms, scripted) |');
    lines.push('| :--- | :--- | :--- | :--- | ---: | ---: |');
    for (const je of report.userJourneys.evaluations) {
      lines.push(
        `| ${safeInlineCode(je.journeyId)} | ${safeInlineCode(je.overallStatus)} | ${safeInlineCode(je.executionEnvironment)} | ${je.taskCompleted === null ? 'null' : String(je.taskCompleted)} | ${je.intentionalActionCounts.total} | ${je.scriptedDurationMs ?? 'null'} |`,
      );
    }
  }
  lines.push('');

  if (interactive) {
    lines.push('### Interactive Checkout Journey', '', '#### Recorded observations', '');
    lines.push(...journeyFields(journeySummary(interactive)), '');
    lines.push(`Decision complexity uses ${interactive.observed.decisionComplexity.formula}.`, '');
    for (const step of interactive.observed.steps) {
      lines.push(`#### Step ${step.stepNumber} — ${journeyText(step.actionLabel)}`, '');
      lines.push(...journeyFields(journeyStepFields(step)), '');
      for (const { label, candidates } of journeyChoices(step)) {
        lines.push(`**${label} (${candidates.length})**`, '');
        lines.push(...candidates.map((candidate) => `- ${journeyText(candidate.text)}`), '');
      }
    }
    lines.push('#### Designer interpretation', '');
    lines.push(...interactive.interpretation.notes.map((note) => `- ${journeyText(note)}`), '');
  }

  // 6. Prioritized Recommendations
  lines.push('## 6. Prioritized Recommendations');
  lines.push('');
  if (report.prioritizedRecommendations.length === 0) {
    lines.push('No failing, review-needed, or policy-violation findings are present in the selected scope.');
  } else {
    for (let i = 0; i < report.prioritizedRecommendations.length; i++) {
      const rec = report.prioritizedRecommendations[i];
      lines.push(`### ${i + 1}. [${rec.priority}] ${cell(rec.title)}`);
      lines.push('');
      lines.push(`- **Domain**: ${safeInlineCode(rec.sourceDomain)} · **WCAG Result**: ${rec.isWcagResult ? 'Yes' : 'No'} · **Status**: ${safeInlineCode(rec.status)}`);
      lines.push(`- **Criterion / Rule**: ${cell(rec.criterionOrRule)}`);
      lines.push(`- **Affected Pages**: ${rec.affectedPages.map((p) => safeInlineCode(p.routePath)).join(', ') || 'None'}`);
      lines.push(`- **Evidence Refs**: ${rec.evidenceRefs.map((e) => safeInlineCode(e)).join(', ') || 'None'}`);
      lines.push(`- **Summary**: ${cell(rec.summary)}`);
      lines.push(`- **Recommended Action**: ${cell(rec.recommendation)}`);
      lines.push(`- **Rationale**: ${cell(rec.rationale)}`);
      lines.push('');
    }
  }

  // 7. Provenance, Disclaimers & Limitations
  lines.push('## 7. Scope, Disclaimers & Technical Provenance');
  lines.push('');
  lines.push(
    safeCodeFence(
      JSON.stringify(
        {
          contractVersion: report.contractVersion,
          projectId: report.project.projectId,
          revisionId: report.project.revisionId,
          bundleSha256: report.project.bundleSha256,
          frozenFixtureRef: report.project.frozenFixtureRef,
          invariants: report.invariants,
        },
        null,
        2,
      ),
      'json',
    ),
  );
  lines.push('');
  lines.push('### Disclaimers');
  for (const d of report.disclaimers) {
    lines.push(`- ${cell(d)}`);
  }
  lines.push('');
  lines.push('### Limitations');
  for (const l of report.limitations) {
    lines.push(`- ${cell(l)}`);
  }
  lines.push('');

  return lines.join('\n');
}
