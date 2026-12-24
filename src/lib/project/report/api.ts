import { JobIdSchema, RevisionIdSchema } from '../ids';
import { ProjectApiError } from '../backend/contracts';
import { parse } from '../backend/http';
import { ProjectStore } from '../backend/store';
import { IntentCaptureManager } from '../intent/capture-jobs';
import { SetIdSchema } from '../intent/contract';
import { IntentPolicyError, IntentPolicyStore } from '../intent/policy-store';
import { IntentCaptureStore, IntentStoreError, type InspectedCaptureSet } from '../intent/store';
import { JourneyRunIdSchema, journeyViewportKey, prescribedJourneyViewports } from '../journey/contract';
import { JourneyRunStore, JourneyStoreError } from '../journey/store';
import { buildInteractiveJourneyReport } from './journey';
import { buildDesignerEvaluationReport } from './builder';
import { DesignerEvaluationReportSchema } from './contract';
import { formatDesignerEvaluationMarkdown } from './markdown';

export type ReportApiDependencies = {
  projects: ProjectStore;
  captureStore: IntentCaptureStore;
  policyStore: IntentPolicyStore;
  captureManager: IntentCaptureManager;
  journeyStore?: JourneyRunStore;
};

function defaultDeps(): ReportApiDependencies {
  const projects = new ProjectStore();
  const captureStore = new IntentCaptureStore(projects);
  const policyStore = new IntentPolicyStore(projects, captureStore.directory);
  const captureManager = new IntentCaptureManager(projects, captureStore);
  return { projects, captureStore, policyStore, captureManager };
}

function mapReportError(error: unknown): never {
  if (error instanceof ProjectApiError) throw error;
  if (error instanceof IntentStoreError || error instanceof JourneyStoreError) {
    throw new ProjectApiError(
      error.code,
      error.message,
      undefined,
      error.artifactReasonCode ? { reasonCode: error.artifactReasonCode } : undefined,
    );
  }
  if (error instanceof IntentPolicyError) {
    throw new ProjectApiError(error.code, error.message, undefined, error.details);
  }
  throw error;
}

function parseOptionalPositiveInt(raw: string | null, name: string): number | null {
  if (raw === null || raw === '') return null;
  if (!/^[1-9]\d*$/.test(raw)) {
    throw new ProjectApiError('invalid_request', `${name} must be a positive integer.`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new ProjectApiError('invalid_request', `${name} must be a valid positive integer.`);
  }
  return value;
}

function parseFormat(raw: string | null): 'json' | 'markdown' {
  if (raw === null || raw === '' || raw === 'json') return 'json';
  if (raw === 'markdown' || raw === 'md') return 'markdown';
  throw new ProjectApiError('invalid_request', 'format must be one of: json, markdown, md.');
}

function safeFileSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'report';
}

export async function handleProjectReportGet(
  request: Request,
  projectId: string,
  deps: ReportApiDependencies = defaultDeps(),
): Promise<Response> {
  try {
    const url = new URL(request.url);
    const rawRevisionId = url.searchParams.get('revisionId');
    const rawJobId = url.searchParams.get('jobId');
    const rawCaptureSetId = url.searchParams.get('captureSetId');
    const rawPolicyVersion = url.searchParams.get('policyVersion');
    const format = parseFormat(url.searchParams.get('format'));
    const rawDownload = url.searchParams.get('download');
    const download = rawDownload === '1' || rawDownload === 'true';

    const requestedRevisionId = rawRevisionId ? parse(RevisionIdSchema, rawRevisionId) : null;
    const requestedJobId = rawJobId ? parse(JobIdSchema, rawJobId) : null;
    const requestedCaptureSetId = rawCaptureSetId ? parse(SetIdSchema, rawCaptureSetId) : null;
    const requestedPolicyVersion = parseOptionalPositiveInt(rawPolicyVersion, 'policyVersion');

    const rawRunId = url.searchParams.get('journeyRunId');
    const viewport = url.searchParams.get('viewport');
    const runId = rawRunId === null ? null : parse(JourneyRunIdSchema, rawRunId);
    if ((runId === null) !== (viewport === null) || (runId && !requestedRevisionId)) {
      throw new ProjectApiError('invalid_request', 'Pin a revision, journey run and viewport together.');
    }
    if (viewport !== null && !prescribedJourneyViewports.some((vp) => journeyViewportKey(vp) === viewport)) {
      throw new ProjectApiError('invalid_request', 'Unsupported journey viewport.');
    }

    const snapshot = await deps.projects.read(projectId);
    const currentRevisionId = snapshot.project.revision.revisionId;
    if (requestedRevisionId !== null && requestedRevisionId !== currentRevisionId) {
      throw new ProjectApiError(
        'conflict',
        'Requested revisionId does not match the current project revision.',
      );
    }

    const revisionId = currentRevisionId;

    let job = null;
    if (requestedJobId !== null) {
      job = snapshot.project.jobs.find((item) => item.jobId === requestedJobId) ?? null;
      if (!job) {
        throw new ProjectApiError('not_found', 'Audit job does not exist on this project.');
      }
      if (job.lockedRevisionId !== revisionId) {
        throw new ProjectApiError(
          'conflict',
          'Audit job is locked to a different project revision.',
        );
      }
    }

    let inspectedCaptureSet: InspectedCaptureSet | null = null;
    let captureRecord = null;
    if (requestedCaptureSetId !== null) {
      const scope = { projectId, revisionId };
      captureRecord = await deps.captureManager.getRequestRecord(scope, requestedCaptureSetId);
      try {
        inspectedCaptureSet = await deps.captureStore.inspect(scope, requestedCaptureSetId);
      } catch (error) {
        if (error instanceof IntentStoreError && error.code === 'not_found' && captureRecord) {
          throw new ProjectApiError(
            'conflict',
            `Capture set is not yet published (status: ${captureRecord.status}).`,
            undefined,
            { status: captureRecord.status },
          );
        }
        throw error;
      }
    }

    const policyHistory = await deps.policyStore.listVersions(projectId);
    // Explicit policyVersion pinning only — NEVER auto-select latestVersion.
    const selectedPolicy =
      requestedPolicyVersion === null
        ? null
        : await deps.policyStore.readVersion(projectId, requestedPolicyVersion);

    const interactiveJourney = runId && viewport
      ? buildInteractiveJourneyReport(
          snapshot,
          await (deps.journeyStore ?? new JourneyRunStore(deps.projects)).inspect({ projectId, revisionId }, runId),
          viewport,
        )
      : undefined;

    const report = DesignerEvaluationReportSchema.parse(
      buildDesignerEvaluationReport({
        snapshot,
        job,
        inspectedCaptureSet,
        captureRecord,
        selectedPolicy,
        policyHistory,
        interactiveJourney,
      }),
    );

    const safeProject = safeFileSegment(projectId);
    const safeRev = safeFileSegment(revisionId.slice(0, 14));
    const headers = new Headers({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });

    if (format === 'markdown') {
      const body = formatDesignerEvaluationMarkdown(report);
      headers.set('Content-Type', 'text/markdown; charset=utf-8');
      headers.set(
        'Content-Disposition',
        `attachment; filename="proofui-evaluation-report-${safeProject}-${safeRev}.md"`,
      );
      return new Response(body, { status: 200, headers });
    }

    if (download) {
      headers.set(
        'Content-Disposition',
        `attachment; filename="proofui-evaluation-report-${safeProject}-${safeRev}.json"`,
      );
    }
    headers.set('Content-Type', 'application/json; charset=utf-8');
    return new Response(JSON.stringify(report, null, 2), { status: 200, headers });
  } catch (error) {
    return mapReportError(error);
  }
}
