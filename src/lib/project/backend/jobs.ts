import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { CHECKLIST_METRICS } from '@/lib/checklist/types';
import { PageMeasurementError, summarizeProjectMeasurements, type PageMeasurements } from './measurements';
import { adaptChecklistSummaryToEvidence } from '../adapters';
import { createDeterministicId, PROJECT_SCHEMA_VERSION } from '../ids';
import type { AuditCheckpoint, JobTaskItem, ProjectJobRecord } from '../schema';
import { ProjectApiError, type StartAuditSchema } from './contracts';
import type { ProjectSnapshot, ProjectStore } from './store';

const now = () => new Date().toISOString();
const active = (job: ProjectJobRecord) => job.status === 'queued' || job.status === 'running';

export function getJob(snapshot: ProjectSnapshot, jobId: string) {
  const job = snapshot.project.jobs.find((item) => item.jobId === jobId);
  if (!job) throw new ProjectApiError('not_found', 'Job does not exist.');
  return job;
}

function updateProgress(job: ProjectJobRecord) {
  const count = (status: JobTaskItem['status']) => job.tasks.filter((task) => task.status === status).length;
  const completed = count('completed');
  const failed = count('failed');
  job.coverage = {
    totalTasks: job.tasks.length,
    completedTasks: completed,
    failedTasks: failed,
    skippedTasks: count('skipped'),
  };
  if (count('pending') + count('running') > 0) return;

  if (job.cancellationRequestedAt) job.status = 'cancelled';
  else if (completed === job.tasks.length) job.status = 'completed';
  else job.status = completed > 0 ? 'completed_partial' : 'failed';
  job.completedAt = now();
}

function firstActiveJob(jobs: ProjectJobRecord[], revisionId: string) {
  return jobs.filter((job) => job.lockedRevisionId === revisionId && active(job))
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt))[0];
}

export function auditSelection({ project }: ProjectSnapshot) {
  const revisionId = project.revision.revisionId;
  const activeJob = firstActiveJob(project.jobs, revisionId);
  const latestJob = project.jobs.findLast((job) => job.lockedRevisionId === revisionId);
  return {
    revisionId,
    activeJobId: activeJob?.jobId ?? null,
    defaultJobId: (activeJob ?? latestJob)?.jobId ?? null,
  };
}

function committedPageResult(snapshot: ProjectSnapshot, job: ProjectJobRecord, task: JobTaskItem) {
  const result = snapshot.results[job.jobId]?.[task.targetId];
  if (task.status !== 'completed' || task.kind !== 'audit_page' || !result) return undefined;

  // Older checkpoints are stored by job and page. The completed task supplies their timestamp.
  const checkpoint = result.checkpoint ?? (task.completedAt ? {
    jobId: job.jobId, revisionId: job.lockedRevisionId, completedAt: task.completedAt,
  } : null);
  return { pageId: task.targetId, ...result, checkpoint, evidence: result.evidence ?? null };
}

export function pageAuditResult(snapshot: ProjectSnapshot, job: ProjectJobRecord, pageId: string) {
  const task = job.tasks.find((item) => item.targetId === pageId);
  return task && committedPageResult(snapshot, job, task);
}

export function jobEnvelope(snapshot: ProjectSnapshot, job: ProjectJobRecord) {
  const { tasks } = job;
  const finishedPages = tasks.filter((task) => task.status !== 'pending' && task.status !== 'running').length;
  const path = jobPath(snapshot.project.projectId, job.jobId);
  return {
    job,
    jobUrl: path,
    cancelUrl: `${path}/cancel`,
    progress: { totalPages: tasks.length, finishedPages, percent: Math.floor(finishedPages * 100 / tasks.length) },
    pages: tasks.map((task) => {
      const result = committedPageResult(snapshot, job, task);
      return {
        pageId: task.targetId,
        status: task.status,
        attemptCount: task.attemptCount,
        coverage: result?.coverage,
        checkpoint: result?.checkpoint,
        resultsUrl: result ? `${path}/results/${task.targetId}` : undefined,
      };
    }),
  };
}

export function jobPath(projectId: string, jobId: string) {
  return `/api/projects/${projectId}/jobs/${jobId}`;
}

export async function enqueueAudit(store: ProjectStore, projectId: string, input: z.infer<typeof StartAuditSchema>) {
  return store.update(projectId, (snapshot) => {
    const { project } = snapshot;
    const { revisionId, pageIds, idempotencyKey } = input;
    if (revisionId !== project.revision.revisionId) {
      throw new ProjectApiError('conflict', 'Revision does not match the imported baseline.');
    }
    const targetType = pageIds ? 'selected_pages' : 'project';
    const selected = new Set(pageIds);
    const targets = project.graph.pages.map((page) => page.pageId).filter((id) => !pageIds || selected.has(id));
    if (pageIds && pageIds.length !== targets.length) {
      throw new ProjectApiError('invalid_request', 'Page IDs must be unique and part of the revision.');
    }
    // Resolve idempotent replays before applying the active-job constraint.
    const activeJob = firstActiveJob(project.jobs, revisionId);
    const activeJobLink = activeJob && {
      jobId: activeJob.jobId, revisionId, url: jobPath(projectId, activeJob.jobId),
    };
    const existing = project.jobs.find((job) => job.idempotencyKey === idempotencyKey);
    if (existing) {
      if (existing.lockedRevisionId !== revisionId ||
          existing.scope.targetType !== targetType || existing.scope.pageIds.join() !== targets.join()) {
        throw new ProjectApiError('conflict', 'Idempotency key already used for a different revision or scope.', activeJobLink);
      }
      return { changed: false, value: { created: false, envelope: jobEnvelope(snapshot, existing) } };
    }
    if (activeJobLink) {
      throw new ProjectApiError('active_job_conflict', 'An audit is already active for this project revision.', activeJobLink);
    }
    const jobId = 'job_' + randomUUID();
    const job: ProjectJobRecord = {
      schemaVersion: PROJECT_SCHEMA_VERSION, ownership: project.graph.ownership, jobId, mode: 'quick_audit',
      scope: { targetType, pageIds: targets, journeyIds: [] },
      status: 'queued', lockedRevisionId: revisionId, idempotencyKey, createdAt: now(),
      tasks: targets.map((targetId) => ({
        taskId: createDeterministicId('task', JSON.stringify([jobId, targetId])),
        kind: 'audit_page', targetId, dependsOnTaskIds: [], status: 'pending',
        attemptCount: 0, maxAttempts: 2, cacheHit: false,
      })),
      coverage: { totalTasks: targets.length, completedTasks: 0, failedTasks: 0, skippedTasks: 0 },
    };
    project.jobs.push(job);
    return { changed: true, value: { created: true, envelope: jobEnvelope(snapshot, job) } };
  });
}

export function cancelAudit(store: ProjectStore, projectId: string, jobId: string) {
  return store.update(projectId, (snapshot) => {
    const job = getJob(snapshot, jobId);
    if (!active(job) || job.cancellationRequestedAt) {
      return { changed: false, value: jobEnvelope(snapshot, job) };
    }
    job.cancellationRequestedAt = now();
    for (const task of job.tasks.filter((item) => item.status === 'pending')) {
      task.status = 'cancelled';
      task.completedAt = now();
    }
    updateProgress(job);
    return { changed: true, value: jobEnvelope(snapshot, job) };
  });
}

type AuditPage = (html: string) => Promise<PageMeasurements>;

export class ProjectAuditWorker {
  private tick: Promise<boolean> | undefined;
  private readonly metricIds = new Set(CHECKLIST_METRICS.map(({ id }) => id));

  constructor(private readonly store: ProjectStore, private readonly auditPage: AuditPage) {}

  runOnce(): Promise<boolean> {
    return this.tick ??= this.processNext().finally(() => { this.tick = undefined; });
  }

  private async processNext() {
    const waiting: { projectId: string; job: ProjectJobRecord }[] = [];
    for (const projectId of await this.store.listIds()) {
      try {
        const { project } = await this.store.read(projectId);
        for (const job of project.jobs.filter(active)) waiting.push({ projectId, job });
      } catch (error) {
        console.error('Could not read project audit queue', projectId, error);
      }
    }
    waiting.sort((left, right) => left.job.createdAt.localeCompare(right.job.createdAt));
    const next = waiting[0];
    if (!next) return false;

    const { projectId, job: { jobId } } = next;
    const claim = await this.store.update(projectId, (snapshot) => {
      const job = getJob(snapshot, jobId);
      if (!active(job)) return { changed: false, value: undefined };
      // Any running task here was interrupted before its result transaction committed.
      for (const task of job.tasks.filter((item) => item.status === 'running')) {
        if (job.cancellationRequestedAt) task.status = 'cancelled';
        else task.status = task.attemptCount < task.maxAttempts ? 'pending' : 'failed';
        task.error = 'Audit worker was interrupted.';
        if (task.status !== 'pending') task.completedAt = now();
      }

      const task = job.tasks.find((item) => item.status === 'pending');
      if (!task) {
        updateProgress(job);
        return { changed: true, value: undefined };
      }
      job.startedAt ??= now();
      job.status = 'running';
      task.status = 'running';
      task.startedAt = now();
      task.attemptCount++;
      const html = snapshot.htmlByPage[task.targetId];
      return { changed: true, value: { pageId: task.targetId, html, ownership: job.ownership, attemptCount: task.attemptCount } };
    });
    if (!claim) return true;

    const { pageId, html, ownership, attemptCount } = claim;
    let failure = 'Page audit could not be completed.';
    const result = await this.evaluate(html, pageId, ownership).catch((error: unknown) => {
      if (error instanceof PageMeasurementError) failure = error.message;
      console.error('Project page audit failed', projectId, jobId, pageId, error);
      return undefined;
    });

    await this.store.update(projectId, (snapshot) => {
      const job = getJob(snapshot, jobId);
      const task = job.tasks.find((item) => item.targetId === pageId)!;
      // A late result from a superseded attempt must never publish a checkpoint.
      if (!active(job) || task.status !== 'running' || task.attemptCount !== attemptCount) {
        return { changed: false, value: undefined };
      }

      const completedAt = now();
      if (result) {
        const { summary, coverage } = result;
        const checkpoint: AuditCheckpoint = { jobId, revisionId: job.lockedRevisionId, completedAt };
        const evidence = result.evidence.map((item) => ({ ...item, auditCheckpoint: checkpoint }));
        (snapshot.results[jobId] ??= {})[pageId] = { summary, coverage, checkpoint, evidence };
        task.status = 'completed';
        task.error = undefined;
        task.checkpointRef = `${jobId}/${pageId}`;
        const { project } = snapshot;
        project.evidence = project.evidence.filter((item) => item.pageId !== pageId).concat(evidence);
        const page = project.graph.pages.find((item) => item.pageId === pageId)!;
        page.coverage = coverage;
        page.viewportsAudited = result.viewports;
        page.latestAuditCheckpoint = checkpoint;
        project.graph.updatedAt = completedAt;
        project.graph.graphVersion++;
      } else {
        task.status = job.cancellationRequestedAt ? 'cancelled' :
          task.attemptCount < task.maxAttempts ? 'pending' : 'failed';
        task.error = failure;
      }
      if (task.status !== 'pending') task.completedAt = completedAt;
      updateProgress(job);
      return { changed: true, value: undefined };
    });
    return true;
  }

  private async evaluate(html: string, pageId: string, ownership: ProjectJobRecord['ownership']) {
    if (!html) throw new Error('Imported page HTML is missing.');
    const input = await this.auditPage(html);
    const summary = summarizeProjectMeasurements(input);
    const viewports = new Map<string, { width: number; height: number }>();
    for (const item of summary.items) {
      for (const measurement of item.measurements) {
        if (measurement.executionStatus === 'completed' || measurement.executionStatus === 'partial') {
          const { viewport } = measurement;
          viewports.set(`${viewport.width}x${viewport.height}`, viewport);
        }
      }
    }
    const ids = new Set(summary.items.map(({ id }) => id));
    if (summary.items.length !== this.metricIds.size || ids.size !== this.metricIds.size ||
        [...ids].some((id) => !this.metricIds.has(id))) {
      throw new Error('Checklist returned an incomplete metric set.');
    }
    const evidence = adaptChecklistSummaryToEvidence({ ownership, pageId, summary });
    const coverage = {
      applicable: 0, passed: 0, failed: 0, needsReview: 0, notEvaluated: 0, notApplicable: 0,
    };
    for (const item of evidence) {
      if (item.applicability === 'applicable') coverage.applicable++;
      if (item.applicability === 'not_applicable') coverage.notApplicable++;
      else if (item.status === 'not_evaluated') coverage.notEvaluated++;
      else if (item.status === 'needs_review') coverage.needsReview++;
      else coverage[item.status]++;
    }
    return { summary, coverage, evidence, viewports: [...viewports.values()] };
  }
}
