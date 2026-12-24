import { JobIdSchema, PageNodeIdSchema, ProjectIdSchema } from '@/lib/project/ids';
import { ImportRequestSchema, MAX_REQUEST_BYTES, ProjectApiError, StartAuditSchema } from '@/lib/project/backend/contracts';
import { projectAuditOrigin } from '@/lib/project/backend/config';
import { buildImportedProject } from '@/lib/project/backend/import';
import { json, parse, parseBody, respond } from '@/lib/project/backend/http';
import { auditSelection, cancelAudit, enqueueAudit, getJob, jobEnvelope, jobPath, pageAuditResult } from '@/lib/project/backend/jobs';
import { ProjectStore } from '@/lib/project/backend/store';
import { jobAvailability, workerHealth } from '@/lib/project/backend/worker-health';
import { handleIntentGet, handleIntentPost } from '@/lib/project/intent/api';
import { handleJourneyGet, handleJourneyPost } from '@/lib/project/journey/api';
import { handleProjectReportGet } from '@/lib/project/report/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ parts?: string[] }> };

function notFound(): never {
  throw new ProjectApiError('not_found', 'Project resource does not exist.');
}

export function GET(request: Request, context: RouteContext) {
  return respond(async () => {
    const store = new ProjectStore();
    const parts = (await context.params).parts ?? [];
    if (parts.length === 0) {
      const projects = [];
      for (const projectId of await store.listIds()) {
        const { project } = await store.read(projectId);
        projects.push({
          projectId, projectName: project.projectName,
          revisionId: project.revision.revisionId, pageCount: project.graph.pages.length,
        });
      }
      return json({ projects });
    }

    if (parts.length === 1 && parts[0] === 'worker') return json({ worker: workerHealth() });

    const [id, resource, jobParam, action, pageParam] = parts;
    const projectId = parse(ProjectIdSchema, id);
    if (parts.length >= 2 && resource === 'intent') {
      return handleIntentGet(request, projectId, parts.slice(2));
    }
    if (parts.length >= 2 && resource === 'journeys') {
      return handleJourneyGet(request, projectId, parts.slice(2));
    }
    if (parts.length === 2 && resource === 'report') {
      return handleProjectReportGet(request, projectId);
    }
    const snapshot = await store.read(projectId);
    if (parts.length === 1) return json({ project: snapshot.project, auditSelection: auditSelection(snapshot) });
    if (parts.length === 2 && resource === 'graph') return json({ graph: snapshot.project.graph });
    if (resource !== 'jobs' || (parts.length !== 3 && !(parts.length === 5 && action === 'results'))) {
      return notFound();
    }

    const job = getJob(snapshot, parse(JobIdSchema, jobParam));
    if (parts.length === 3) return json({ ...jobEnvelope(snapshot, job), ...jobAvailability(job) });
    const pageId = parse(PageNodeIdSchema, pageParam);
    const result = pageAuditResult(snapshot, job, pageId);
    if (!result) return notFound();
    return json(result);
  });
}

export function POST(request: Request, context: RouteContext) {
  return respond(async () => {
    const store = new ProjectStore();
    const parts = (await context.params).parts ?? [];
    if (parts.length === 0) {
      const input = await parseBody(request, ImportRequestSchema, MAX_REQUEST_BYTES);
      const imported = buildImportedProject(input);
      await store.create(imported);
      const { projectId, revision, graph } = imported.project;
      return json({ projectId, revision, graph }, 201, `/api/projects/${projectId}`);
    }

    const [id, resource, jobParam, action] = parts;
    const projectId = parse(ProjectIdSchema, id);
    if (parts.length >= 2 && resource === 'intent') {
      return handleIntentPost(request, projectId, parts.slice(2));
    }
    if (parts.length >= 2 && resource === 'journeys') {
      return handleJourneyPost(request, projectId, parts.slice(2));
    }
    if (resource !== 'jobs') return notFound();
    if (parts.length === 2) {
      if (!projectAuditOrigin()) throw new ProjectApiError('worker_disabled', 'Project audit worker is disabled.');
      const input = await parseBody(request, StartAuditSchema, 16 * 1024);
      const { created, envelope } = await enqueueAudit(store, projectId, input);
      return json(envelope, created ? 202 : 200, jobPath(projectId, envelope.job.jobId));
    }
    if (parts.length === 4 && action === 'cancel') {
      return json(await cancelAudit(store, projectId, parse(JobIdSchema, jobParam)));
    }
    return notFound();
  });
}
