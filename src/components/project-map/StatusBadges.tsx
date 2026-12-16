'use client';

import type {
  CrossPageFinding,
  EvaluationStatus,
  PageCoverageSummary,
  Provenance,
} from '@/lib/project';
import type { Priority } from '@/lib/schema/ux-issue';
import { EVALUATION_STATUS_LABELS, FINDING_SCOPE_LABELS } from '@/lib/project-map/view-types';

/** Small 6px dot used in compact lists and restrained headers */
export function StatusDot({ status }: { status: EvaluationStatus }) {
  const colorClass: Record<EvaluationStatus, string> = {
    passed: 'bg-[#2FA86E]',
    failed: 'bg-[#D95338]',
    needs_review: 'bg-[#E59E1D]',
    not_evaluated: 'bg-[#9E97B3]',
  };
  return (
    <span
      className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${colorClass[status]}`}
      aria-hidden="true"
    />
  );
}

export function StatusTextBadge({ status }: { status: EvaluationStatus }) {
  const textClass: Record<EvaluationStatus, string> = {
    passed: 'text-[#0E6B47]',
    failed: 'text-[#B42318]',
    needs_review: 'text-[#B54708]',
    not_evaluated: 'text-[#5E5A78]',
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border border-[#E5DFEF] bg-[#FAF9FC] px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${textClass[status]}`}
    >
      <StatusDot status={status} />
      {EVALUATION_STATUS_LABELS[status]}
    </span>
  );
}

export function PriorityTag({ priority }: { priority: Priority }) {
  const tone =
    priority === 'P0'
      ? 'text-[#B42318]'
      : priority === 'P1'
        ? 'text-[#B54708]'
        : 'text-[#5E5A78]';

  return (
    <span
      className={`font-mono text-[10.5px] font-semibold tracking-tight ${tone}`}
    >
      {priority}
    </span>
  );
}

export function ScopeLabel({ scope }: { scope: CrossPageFinding['findingScope'] }) {
  return (
    <span className="text-[11px] font-medium text-[#5E5A78]">
      {FINDING_SCOPE_LABELS[scope]}
    </span>
  );
}

export function ProvenanceLabel({ provenance }: { provenance: Provenance }) {
  const label =
    provenance.sourceKind === 'observed'
      ? `Observed (${Math.round(provenance.confidence * 100)}%)`
      : provenance.sourceKind === 'inferred'
        ? `Inferred (${Math.round(provenance.confidence * 100)}%)`
        : 'Designer Approved';

  return <span className="text-[11px] text-[#7C7694]">{label}</span>;
}

export function CoverageBar({
  coverage,
  showCounts = true,
  heightClass = 'h-[3px]',
}: {
  coverage: PageCoverageSummary;
  showCounts?: boolean;
  heightClass?: string;
}) {
  const count = coverage.passed + coverage.failed + coverage.needsReview + coverage.notEvaluated + coverage.notApplicable;
  const total = Math.max(1, count);
  const passPct = (coverage.passed / total) * 100;
  const failPct = (coverage.failed / total) * 100;
  const reviewPct = (coverage.needsReview / total) * 100;
  const nePct = (coverage.notEvaluated / total) * 100;

  return (
    <div className="space-y-1.5">
      <div
        className={`flex w-full overflow-hidden rounded-full bg-[#ECE7F4] ${heightClass}`}
        role="img"
        aria-label={`${coverage.passed} passed, ${coverage.failed} failed, ${coverage.needsReview} review, ${coverage.notEvaluated} not evaluated, ${coverage.notApplicable} not applicable out of ${count} metrics`}
      >
        {passPct > 0 && <div style={{ width: `${passPct}%` }} className="bg-[#2FA86E]" />}
        {failPct > 0 && <div style={{ width: `${failPct}%` }} className="bg-[#D95338]" />}
        {reviewPct > 0 && <div style={{ width: `${reviewPct}%` }} className="bg-[#E59E1D]" />}
        {nePct > 0 && <div style={{ width: `${nePct}%` }} className="bg-[#B8B0CA]" />}
      </div>

      {showCounts && (
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] tabular-nums text-[#5E5A78]">
          <span>
            <strong className="font-semibold text-[#1F1B2E]">{coverage.passed}</strong> pass
          </span>
          <span>
            <strong className="font-semibold text-[#B42318]">{coverage.failed}</strong> fail
          </span>
          <span>
            <strong className="font-semibold text-[#B54708]">{coverage.needsReview}</strong> review
          </span>
          <span>
            <strong className="font-semibold text-[#5E5A78]">{coverage.notEvaluated}</strong> N/E
          </span>
          <span>
            <strong className="font-semibold text-[#5E5A78]">{coverage.notApplicable}</strong> N/A
          </span>
        </div>
      )}
    </div>
  );
}
