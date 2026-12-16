'use client';

import { X } from 'lucide-react';
import type { ProjectRevision } from '@/lib/project';
import type { JobResponse } from '@/lib/project-map/api';
import { JOB_TASK_KIND_LABELS, type DevPanelTabId } from '@/lib/project-map/view-types';

const tabs: { id: DevPanelTabId; label: string }[] = [
  { id: 'states', label: 'Status' }, { id: 'dag', label: 'Tasks' }, { id: 'telemetry', label: 'Revision' },
];

export function DevPanel({ open, onClose, activeTab, onTabChange, job, revision }: {
  open: boolean; onClose: () => void; activeTab: DevPanelTabId; onTabChange: (tab: DevPanelTabId) => void;
  job?: JobResponse; revision: ProjectRevision;
}) {
  if (!open) return null;
  return (
    <section aria-label="Project audit details" className="flex min-w-0 max-h-[45vh] shrink-0 flex-col border-t border-[#E5DFEF] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFEBF7] bg-[#FAF9FC] px-3 py-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Audit detail view">
          {tabs.map((tab) => (
            <button key={tab.id} type="button" aria-pressed={activeTab === tab.id} onClick={() => onTabChange(tab.id)}
              className={`rounded-md px-2 py-1 text-[11px] ${activeTab === tab.id ? 'bg-[#EAE4F6] font-semibold text-[#4E3494]' : 'text-[#5E5A78]'}`}>
              {tab.label}
            </button>
          ))}
        </div>
        <button type="button" aria-label="Close audit details" onClick={onClose}><X className="h-4 w-4" aria-hidden="true" /></button>
      </div>
      <div className="overflow-auto p-3 text-xs text-[#5E5A78]">
        {activeTab === 'states' && (job ? (
          <p>Audit {job.job.status.replaceAll('_', ' ')} · {job.progress.finishedPages} of {job.progress.totalPages} pages finished.</p>
        ) : <p>No audit has been started for this project.</p>)}
        {activeTab === 'dag' && (job ? (
          <ul className="space-y-1">
            {job.job.tasks.map((task) => <li key={task.taskId} className="break-words">
              {JOB_TASK_KIND_LABELS[task.kind]} · {task.status} · {task.attemptCount} {task.attemptCount === 1 ? 'attempt' : 'attempts'}
              {task.error && ` · ${task.error}`}
            </li>)}
          </ul>
        ) : <p>Audit tasks will appear after submission.</p>)}
        {activeTab === 'telemetry' && (
          <p className="[overflow-wrap:anywhere]">
            {revision.label} · {revision.status} · Schema {revision.schemaVersion}<br />
            Bundle SHA-256 <code>{revision.bundleSha256}</code>
          </p>
        )}
      </div>
    </section>
  );
}
