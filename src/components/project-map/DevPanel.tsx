'use client';

import { X } from 'lucide-react';
import type { ProjectJobRecord, ProjectPageNode, ProjectRevision } from '@/lib/project';
import type { WorkerHealth } from '@/lib/project/backend/worker-health';
import { isActiveJob, type AuditSelection, type JobResponse } from '@/lib/project-map/api';
import { countAuditOutcomes } from '@/lib/project-map/session-state';
import { JOB_TASK_KIND_LABELS, type DevPanelTabId } from '@/lib/project-map/view-types';

const tabs: { id: DevPanelTabId; label: string }[] = [
  { id: 'states', label: 'Status' },
  { id: 'dag', label: 'Tasks' },
  { id: 'telemetry', label: 'Revision' },
];

export function DevPanel({
  open,
  onClose,
  activeTab,
  onTabChange,
  auditSelection,
  job,
  worker,
  diagnostics,
  jobs,
  onSelectJob,
  pages,
  revision,
}: {
  open: boolean;
  onClose: () => void;
  activeTab: DevPanelTabId;
  onTabChange: (tab: DevPanelTabId) => void;
  auditSelection?: AuditSelection;
  job?: JobResponse;
  worker?: WorkerHealth;
  diagnostics?: JobResponse['diagnostics'];
  jobs: ProjectJobRecord[];
  onSelectJob: (jobId: string) => void;
  pages: ProjectPageNode[];
  revision: ProjectRevision;
}) {
  if (!open) return null;

  const pageTitleById = new Map(pages.map((p) => [p.pageId, p.title]));
  const outcomes = job ? countAuditOutcomes(job) : undefined;
  const activeQueue = jobs.filter(isActiveJob);

  return (
    <section
      aria-label="Project audit details"
      className="flex min-w-0 max-h-[45vh] shrink-0 flex-col border-t border-[#E5DFEF] bg-white"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFEBF7] bg-[#FAF9FC] px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1" role="group" aria-label="Audit detail view">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={activeTab === tab.id}
                onClick={() => onTabChange(tab.id)}
                className={`rounded-md px-2 py-1 text-[11px] ${
                  activeTab === tab.id
                    ? 'bg-[#EAE4F6] font-semibold text-[#4E3494]'
                    : 'text-[#5E5A78] hover:text-[#1F1B2E]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {activeQueue.length > 1 && (
            <span className="text-[11px] text-[#B54708] font-medium">
              · {activeQueue.length} active jobs in FIFO queue
            </span>
          )}
        </div>
        <button
          type="button"
          aria-label="Close audit details"
          onClick={onClose}
          className="inline-flex h-6 w-6 items-center justify-center rounded text-[#5E5A78] hover:bg-[#EEEAF6] hover:text-[#1F1B2E]"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      <div className="overflow-auto p-3 text-xs text-[#5E5A78] space-y-3">
        {activeTab === 'states' && (
          <div className="space-y-2.5">
            {job && outcomes ? (
              <p className="text-[#1F1B2E]">
                Selected job <code className="font-mono text-[11px]">{job.job.jobId}</code> ·{' '}
                <strong>{job.job.status.replaceAll('_', ' ')}</strong> · {outcomes.completed} of{' '}
                {outcomes.total} completed
                {outcomes.failed > 0 && ` · ${outcomes.failed} failed`}
                {outcomes.cancelled > 0 && ` · ${outcomes.cancelled} cancelled`}
              </p>
            ) : (
              <p>No audit has been started for this project.</p>
            )}

            {(worker || diagnostics) && (
              <section aria-label="Worker diagnostics" className="rounded-lg border border-[#E5DFEF] px-3 py-2">
                <h3 className="font-medium text-[#1F1B2E]">Worker diagnostics</h3>
                <dl className="mt-1 grid gap-x-3 gap-y-1 break-words sm:grid-cols-[auto_minmax(0,1fr)]">
                  {Object.entries({
                    'Readiness': worker?.status,
                    'Reason': worker?.reason,
                    'Phase': worker?.phase,
                    'Worker started': worker?.startedAt,
                    'Last heartbeat': worker?.lastHeartbeatAt,
                    'Last probe': worker?.lastProbeAt,
                    'Last successful probe': worker?.lastSuccessfulProbeAt,
                    ...(diagnostics && {
                      'Job diagnostic': diagnostics.code,
                      'Stalled': diagnostics.stalled ? 'yes' : 'no',
                      'Last job progress': diagnostics.lastProgressAt,
                      'Page ID': diagnostics.pageId,
                      'Next poll delay': `${diagnostics.pollAfterMs} ms`,
                    }),
                  }).map(([label, value]) => (
                    <div key={label} className="contents">
                      <dt>{label}</dt>
                      <dd className="min-w-0 font-mono">{value ?? '—'}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}

            {auditSelection && (
              <p className="text-[11px] text-[#5E5A78]">
                Active revision <code className="font-mono">{auditSelection.revisionId}</code> · Default:{' '}
                <code className="font-mono">{auditSelection.defaultJobId ?? 'none'}</code> · Active:{' '}
                <code className="font-mono">{auditSelection.activeJobId ?? 'none'}</code>
              </p>
            )}

            {jobs.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-medium text-[#7C7694]">
                  Recorded jobs ({jobs.length})
                </div>
                <ul className="divide-y divide-[#F1EDF8] rounded-lg border border-[#E5DFEF] bg-white">
                  {[...jobs].reverse().map((item) => {
                    const selected = item.jobId === job?.job.jobId;
                    const fifoIndex = activeQueue.findIndex((q) => q.jobId === item.jobId);
                    return (
                      <li key={item.jobId} className="flex items-center justify-between gap-2 px-3 py-1.5">
                        <div className="min-w-0 truncate">
                          <code className="font-mono text-[11px] text-[#1F1B2E]">
                            {item.jobId}
                          </code>
                          <span className="ml-2 text-[11px] text-[#5E5A78]">
                            {item.status.replaceAll('_', ' ')} · {item.coverage.completedTasks}/
                            {item.coverage.totalTasks} completed
                            {fifoIndex > 0 ? ` · #${fifoIndex + 1} in queue` : ''}
                          </span>
                        </div>
                        <button
                          type="button"
                          aria-pressed={selected}
                          onClick={() => onSelectJob(item.jobId)}
                          className={`h-6 shrink-0 rounded border px-2 text-[11px] font-medium ${
                            selected
                              ? 'border-[#7052B8] bg-[#7052B8] text-white'
                              : 'border-[#E5DFEF] bg-white text-[#1F1B2E] hover:bg-[#F5F3F9]'
                          }`}
                        >
                          {selected ? 'Inspecting' : 'Switch'}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        )}

        {activeTab === 'dag' &&
          (job ? (
            <ul className="divide-y divide-[#F1EDF8] rounded-lg border border-[#E5DFEF] bg-white">
              {job.job.tasks.map((task) => (
                <li key={task.taskId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
                  <div className="min-w-0">
                    <span className="font-medium text-[#1F1B2E]">
                      {pageTitleById.get(task.targetId) ?? JOB_TASK_KIND_LABELS[task.kind]}
                    </span>
                    <span className="ml-2 text-[11px] text-[#7C7694]">
                      {JOB_TASK_KIND_LABELS[task.kind]} · {task.attemptCount}{' '}
                      {task.attemptCount === 1 ? 'attempt' : 'attempts'}
                    </span>
                    {task.error && (
                      <div className="text-[11px] text-[#B42318] break-words">{task.error}</div>
                    )}
                  </div>
                  <span className="font-mono text-[11px] uppercase text-[#5E5A78]">
                    {task.status}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p>Audit tasks will appear after submission.</p>
          ))}

        {activeTab === 'telemetry' && (
          <p className="[overflow-wrap:anywhere]">
            {revision.label} · {revision.status} · Schema {revision.schemaVersion}
            <br />
            Bundle SHA-256 <code className="font-mono">{revision.bundleSha256}</code>
          </p>
        )}
      </div>
    </section>
  );
}
