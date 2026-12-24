import type { Metadata } from 'next';
import { ProjectMapSession } from '@/components/project-map/ProjectMapSession';

export const metadata: Metadata = {
  title: 'Project Map — ProofUI',
  description: 'Inspect navigation and audit evidence across imported pages.',
};

export default async function ProjectMapPage({
  searchParams,
}: {
  searchParams: Promise<{
    project?: string;
    job?: string;
    journeyRun?: string;
    viewport?: string;
  }>;
}) {
  const params = await searchParams;
  return (
    <ProjectMapSession
      initialProjectId={params.project}
      initialJobId={params.job}
      initialJourneyRunId={params.journeyRun}
      initialJourneyViewport={params.viewport}
    />
  );
}
