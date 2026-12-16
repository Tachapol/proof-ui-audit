'use client';

import { useState, type ReactNode } from 'react';
import { AlertTriangle, FolderOpen, RefreshCw } from 'lucide-react';
import styles from './project-map.module.css';

export function LoadingStateView() {
  return (
    <div
      role="status" aria-label="Loading Project Map workspace"
      className="flex h-full w-full items-center justify-center p-8"
    >
      <div className="w-full max-w-3xl space-y-4">
        <div className={`${styles.skeletonBlock} h-5 w-48 rounded`} />
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="rounded-xl border border-[#E5DFEF] bg-white p-2.5 space-y-2.5">
              <div className={`${styles.skeletonBlock} h-24 w-full rounded-lg`} />
              <div className={`${styles.skeletonBlock} h-3.5 w-2/3 rounded`} />
              <div className={`${styles.skeletonBlock} h-2.5 w-1/2 rounded`} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function ErrorStateView({ message, onRetry, children }: { message: string; onRetry: () => void; children?: ReactNode }) {
  return (
    <div
      role="region"
      aria-label="Workspace error"
      className="flex h-full w-full items-center justify-center p-6"
    >
      <div className="w-full max-w-md rounded-xl border border-[#E5DFEF] bg-white p-6 text-center shadow-xs">
        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg bg-[#FEF3F2] text-[#B42318]">
          <AlertTriangle className="h-5 w-5" aria-hidden="true" />
        </div>
        <h2 className="mt-3 text-sm font-semibold text-[#1F1B2E]">
          Unable to load project
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-[#5E5A78]">
          {message}
        </p>
        <div className="mt-5 flex flex-wrap gap-2 justify-center">
          {children}
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#7052B8] px-3.5 text-xs font-medium text-white hover:bg-[#5F43A3]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry workspace load
          </button>
        </div>
      </div>
    </div>
  );
}

export function EmptyStateView({ onImport, onBack, busy, error }: {
  onImport: (name: string, files: File[]) => void; onBack?: () => void; busy: boolean; error?: string;
}) {
  const [name, setName] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  return (
    <div className="flex h-full w-full items-center justify-center p-4">
      <form onSubmit={(event) => {
        event.preventDefault();
        onImport(name.trim(), files);
      }} className="w-full min-w-0 max-w-md space-y-3 rounded-xl border border-dashed border-[#D3CAE6] bg-white p-5 shadow-xs">
        <FolderOpen className="h-6 w-6 text-[#7052B8]" aria-hidden="true" />
        <h2 className="text-sm font-semibold text-[#1F1B2E]">{onBack ? 'Import another project' : 'No projects yet'}</h2>
        <p className="text-xs text-[#5E5A78]">Import HTML pages with filenames that match their links. Files should include any CSS and other assets needed by the audit.</p>
        <label className="block space-y-1 text-xs font-medium">
          <span>Project name</span>
          <input required maxLength={160} value={name} onChange={(event) => setName(event.target.value)}
            className="block w-full rounded-lg border border-[#E5DFEF] px-2.5 py-2" />
        </label>
        <label className="block min-w-0 space-y-1 text-xs font-medium">
          <span>HTML files</span>
          <input required multiple type="file" accept=".html,.htm,text/html"
            onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
            className="block w-full min-w-0 text-xs" />
        </label>
        {error && <p role="alert" className="break-words text-xs text-[#B42318]">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button disabled={busy || !name.trim() || !files.length}
            className="rounded-lg bg-[#7052B8] px-3 py-2 text-xs font-medium text-white disabled:opacity-50">
            {busy ? 'Importing…' : 'Import project'}
          </button>
          {onBack && <button type="button" disabled={busy} onClick={onBack} className="rounded-lg border px-3 py-2 text-xs">Back to project</button>}
        </div>
      </form>
    </div>
  );
}
