import type { Metadata } from 'next';
import { ProjectMapSession } from '@/components/project-map/ProjectMapSession';

export const metadata: Metadata = {
  title: 'Project Map — ProofUI',
  description: 'Inspect navigation and audit evidence across imported pages.',
};

export default async function ProjectMapPage({
  searchParams,
}: {
  searchParams: Promise<{ project?: string }>;
}) {
  return <ProjectMapSession initialProjectId={(await searchParams).project} />;
}
