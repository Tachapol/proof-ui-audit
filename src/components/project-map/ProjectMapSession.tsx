'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import type { ProjectWorkspaceDocument } from '@/lib/project';
import {
  getGraph, getWorkspace, isActiveJob, jobPath, jsonPost, projectPath, projectRequest, projectsPath,
  ProjectRequestError, type JobResponse, type ProjectListItem,
} from '@/lib/project-map/api';
import { EmptyStateView, ErrorStateView, LoadingStateView } from './MapStateViews';
import { ProjectMapWorkspace } from './ProjectMapWorkspace';
import styles from './project-map.module.css';

const errorText = (error: unknown) => error instanceof Error ? error.message : 'The project operation failed.';

export function ProjectMapSession({ initialProjectId }: { initialProjectId?: string }) {
  const [projects, setProjects] = useState<ProjectListItem[]>();
  const [selectedId, setSelectedId] = useState(initialProjectId);
  const [listError, setListError] = useState<string>();
  const [listReload, setListReload] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState<string>();

  function selectProject(id: string) {
    const url = new URL(window.location.href);
    url.searchParams.set('project', id);
    window.history.replaceState(null, '', url);
    setSelectedId(id);
    setImportOpen(false);
  }

  useEffect(() => {
    const controller = new AbortController();
    projectRequest<{ projects: ProjectListItem[] }>(projectsPath, { signal: controller.signal })
      .then(({ projects }) => {
        setProjects(projects);
        setSelectedId((current) => current ?? projects[0]?.projectId);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setListError(errorText(error));
      });
    return () => controller.abort();
  }, [listReload]);

  async function importProject(name: string, files: File[]) {
    setImportBusy(true);
    setImportError(undefined);
    try {
      if (files.some((file) => file.size > 1024 * 1024)) throw new Error('Each HTML file must be 1 MiB or smaller.');
      const pages = await Promise.all(files.map(async (file) => ({
        filename: file.name, routePath: '/' + file.name, html: await file.text(),
      })));
      const entryRoute = pages.find(({ filename }) => filename.toLowerCase() === 'index.html')?.routePath;
      const { projectId, revision } = await projectRequest<{ projectId: string; revision: ProjectWorkspaceDocument['revision'] }>(
        projectsPath, jsonPost({ projectName: name, entryRoute, pages }),
      );
      setProjects((current) => [...(current ?? []), { projectId, projectName: name, revisionId: revision.revisionId, pageCount: pages.length }]);
      selectProject(projectId);
    } catch (error) {
      setImportError(errorText(error));
    } finally {
      setImportBusy(false);
    }
  }

  return selectedId && projects && !importOpen ? (
    <ActiveProject key={selectedId} id={selectedId} projects={projects} onSelect={selectProject} onImport={() => setImportOpen(true)} />
  ) : (
    <div className={`studio-workspace ${styles.workspaceRoot} [color-scheme:light]`}>
      <header className="flex min-h-12 items-center gap-3 border-b border-[#E5DFEF] bg-white px-4">
        <Link href="/" className="text-xs text-[#5E5A78] hover:underline">← Studio</Link>
        <h1 className="text-sm font-semibold text-[#1F1B2E]">Project Map</h1>
      </header>
      {listError ? (
        <ErrorStateView message={listError} onRetry={() => { setListError(undefined); setListReload((count) => count + 1); }} />
      ) : !projects ? <LoadingStateView /> : (
        <EmptyStateView busy={importBusy} error={importError} onImport={importProject}
          onBack={selectedId ? () => setImportOpen(false) : undefined} />
      )}
    </div>
  );
}

function ActiveProject({ id, projects, onSelect, onImport }: {
  id: string; projects: ProjectListItem[]; onSelect: (id: string) => void; onImport: () => void;
}) {
  const [document, setDocument] = useState<ProjectWorkspaceDocument>();
  const [job, setJob] = useState<JobResponse>();
  const [loadError, setLoadError] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [pollError, setPollError] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const operation = useRef<AbortController | null>(null);
  const pendingKey = useRef<string | undefined>(undefined);
  const pendingKeyName = `proofui:project-audit:${id}`;

  const readPendingKey = useCallback(() => {
    try { return sessionStorage.getItem(pendingKeyName) ?? undefined; } catch { return undefined; }
  }, [pendingKeyName]);

  const savePendingKey = useCallback((key?: string) => {
    pendingKey.current = key;
    try {
      if (key) sessionStorage.setItem(pendingKeyName, key);
      else sessionStorage.removeItem(pendingKeyName);
    } catch { /* Storage can be disabled. The current page can still retry. */ }
  }, [pendingKeyName]);

  useEffect(() => () => operation.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const [project, graph] = await Promise.all([getWorkspace(id, signal), getGraph(id, signal)]);
        // Concurrent reads may see different checkpoints. Use the newer graph snapshot.
        const current = graph.graphVersion >= project.graph.graphVersion ? graph : project.graph;
        const latest = project.jobs.findLast(isActiveJob) ?? project.jobs.at(-1);
        const response = latest ? await projectRequest<JobResponse>(jobPath(id, latest.jobId), { signal }) : undefined;
        const snapshot = response ? await getWorkspace(id, signal) : { ...project, graph: current };
        if (!signal.aborted) {
          const submissionKey = pendingKey.current ?? readPendingKey();
          if (submissionKey && snapshot.jobs.some((item) => item.idempotencyKey === submissionKey)) {
            savePendingKey(undefined);
          }
          setDocument(snapshot);
          setJob(response);
          setLoadError(undefined);
          setPollError(undefined);
        }
      } catch (error) {
        if (!signal.aborted) setLoadError(errorText(error));
      }
    }
    void load();
    return () => controller.abort();
  }, [id, readPendingKey, refresh, savePendingKey]);

  const activeJobId = !busy && isActiveJob(job?.job) ? job?.job.jobId : undefined;
  // Keep the same poll alive through progress updates, and invalidate it on explicit retries.
  useEffect(() => {
    if (!activeJobId) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await projectRequest<JobResponse>(jobPath(id, activeJobId!), { signal });
        const snapshot = await getWorkspace(id, signal);
        if (signal.aborted) return;
        setDocument(snapshot);
        setJob(response);
        setPollError(undefined);
        if (isActiveJob(response.job)) timer = setTimeout(poll, 1000);
      } catch (error) {
        if (!signal.aborted) {
          setPollError(errorText(error));
          timer = setTimeout(poll, 3000);
        }
      }
    }
    timer = setTimeout(poll, 700);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [id, activeJobId, refresh]);

  async function mutate(cancel: boolean) {
    if (!document || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setActionError(undefined);
    try {
      let response: JobResponse;
      if (cancel && job) {
        response = await projectRequest<JobResponse>(`${jobPath(id, job.job.jobId)}/cancel`, { method: 'POST', signal: controller.signal });
      } else {
        const key = pendingKey.current ?? readPendingKey() ?? Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) => part.toString(16).padStart(8, '0')).join('');
        savePendingKey(key);
        response = await projectRequest<JobResponse>(`${projectPath(id)}/jobs`, {
          ...jsonPost({ revisionId: document.revision.revisionId, idempotencyKey: key }), signal: controller.signal,
        });
        savePendingKey(undefined);
      }
      if (controller.signal.aborted) return;
      setJob(response);
      setRefresh((count) => count + 1);
    } catch (error) {
      if (!controller.signal.aborted) {
        if (!cancel && error instanceof ProjectRequestError && error.status && error.status < 500) savePendingKey(undefined);
        setActionError(errorText(error));
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      operation.current = null;
    }
  }

  if (!document) return (
    <div className={`studio-workspace ${styles.workspaceRoot}`}>
      {loadError ? <ErrorStateView message={loadError} onRetry={() => { setLoadError(undefined); setRefresh((count) => count + 1); }}>
        <ProjectPicker projects={projects} id={id} onSelect={onSelect} />
      </ErrorStateView> : <LoadingStateView />}
    </div>
  );

  return <ProjectMapWorkspace
    document={document} job={job} busy={busy} error={actionError ?? pollError ?? loadError}
    onRefresh={() => setRefresh((count) => count + 1)}
    onStart={() => void mutate(false)} onCancel={() => void mutate(true)} onImport={onImport}
    projectPicker={<ProjectPicker projects={projects} id={id} onSelect={onSelect} />}
  />;
}

function ProjectPicker({ id, projects, onSelect }: { id: string; projects: ProjectListItem[]; onSelect: (id: string) => void }) {
  return <select aria-label="Select project" value={id} onChange={(event) => onSelect(event.target.value)}
    className="min-w-0 max-w-[148px] truncate rounded-lg border border-[#E5DFEF] bg-white px-2 py-1 text-xs text-[#1F1B2E] xl:max-w-[200px]">
    {!projects.some((project) => project.projectId === id) && <option value={id}>Unavailable project</option>}
    {projects.map((project) => <option key={project.projectId} value={project.projectId}>{project.projectName}</option>)}
  </select>;
}
