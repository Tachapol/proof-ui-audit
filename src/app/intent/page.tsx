import type { Metadata } from 'next';
import { IntentDashboardSession } from '@/components/intent/IntentDashboardSession';

export const metadata: Metadata = {
  title: 'CTA Intent Dashboard — ProofUI',
  description:
    'Read-only inspection of observed primary CTA tokens, cross-page comparisons, and screenshot evidence.',
};

export default async function IntentDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{
    project?: string;
    revision?: string;
    captureSet?: string;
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
      initialViewport={params.viewport}
      initialPage={params.page}
    />
  );
}
