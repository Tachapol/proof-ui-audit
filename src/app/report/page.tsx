import type { Metadata } from 'next';
import { EvaluationReportSession } from '@/components/report/EvaluationReportSession';

export const metadata: Metadata = {
  title: 'Designer Evaluation Report — ProofUI',
  description:
    'Read-only, evidence-based Designer Evaluation Report combining project map coverage, 36-metric page audits, CTA intent layers, and approved policy history.',
};

export default async function EvaluationReportPage({
  searchParams,
}: {
  searchParams: Promise<{
    project?: string;
    revision?: string;
    job?: string;
    captureSet?: string;
    policyVersion?: string;
    journeyRun?: string;
    viewport?: string;
  }>;
}) {
  const params = await searchParams;
  return (
    <EvaluationReportSession
      initialProjectId={params.project}
      initialRevisionId={params.revision}
      initialJobId={params.job}
      initialCaptureSetId={params.captureSet}
      initialPolicyVersion={params.policyVersion}
      initialJourneyRunId={params.journeyRun}
      initialJourneyViewport={params.viewport}
    />
  );
}
