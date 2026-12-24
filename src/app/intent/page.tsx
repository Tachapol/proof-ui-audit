import type { Metadata } from 'next';
import { IntentDashboardSession } from '@/components/intent/IntentDashboardSession';

export const metadata: Metadata = {
  title: 'CTA Intent Dashboard — ProofUI',
  description:
    'Inspection of observed primary CTA tokens, cross-page comparisons, screenshot evidence, and owner-approved CTA policy decisions.',
};

export default async function IntentDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{
    project?: string;
    revision?: string;
    captureSet?: string;
    policyVersion?: string;
    viewport?: string;
    page?: string;
  }>;
}) {
  const params = await searchParams;
  return (
    <IntentDashboardSession
      initialProjectId={params.project}
      initialRevisionId={params.revision}
      initialCaptureSetId={params.captureSet}
      initialPolicyVersion={params.policyVersion}
      initialViewport={params.viewport}
      initialPage={params.page}
    />
  );
}
