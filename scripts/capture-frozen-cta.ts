import path from 'node:path';
import { runFrozenCapture } from '@/lib/project/intent/benchmark';
import { IntentCaptureStore } from '@/lib/project/intent/store';
import { ProjectStore } from '@/lib/project/backend/store';
import { FrozenFixtureError } from '@/lib/project/intent/fixtures';

async function main() {
  const projectDirectory = process.env.PROOFUI_PROJECT_DATA_DIR;
  if (!projectDirectory || !path.isAbsolute(projectDirectory)) {
    throw new Error('Set PROOFUI_PROJECT_DATA_DIR to an explicit absolute local project store.');
  }
  const [mode, projectId, revisionId, verifiedPairCaptureSetId, ...rest] = process.argv.slice(2);
  const scope = projectId && revisionId ? { projectId, revisionId } : undefined;
  if (rest.length || (mode === 'pair' && (Boolean(projectId) !== Boolean(revisionId) || verifiedPairCaptureSetId)) ||
      (mode === 'all' && (!scope || !verifiedPairCaptureSetId)) || (mode !== 'pair' && mode !== 'all')) {
    throw new Error('Usage: capture-frozen-cta.ts pair [projectId revisionId] | all projectId revisionId verifiedPairCaptureSetId');
  }
  const projects = new ProjectStore(projectDirectory);
  const store = new IntentCaptureStore(projects);
  const result = await runFrozenCapture(mode === 'pair' ? { mode, scope } :
    { mode, scope: scope!, verifiedPairCaptureSetId: verifiedPairCaptureSetId! }, projects, store);
  console.log(JSON.stringify(result, null, 2));
  if (result.set.observations.some(o =>
    o.evaluationStatus === 'not_evaluated' || (mode === 'pair' && o.evaluationStatus !== 'verified'))) {
    process.exitCode = 1;
  }
}

main().catch(error => {
  console.error(error instanceof FrozenFixtureError ? `${error.code}: ${error.message}` : error);
  process.exitCode = 1;
});
