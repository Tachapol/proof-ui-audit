'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import Link from 'next/link';
import type { ProjectWorkspaceDocument } from '@/lib/project';
import {
  getGraph,
  getJobStatus,
  getProjects,
  getWorkspace,
  isActiveJob,
  isTerminalJob,
  jobCheckpointFingerprint,
  jsonPost,
  normalizeSameOriginLocation,
  postCancelJob,
  postProjectJob,
  ProjectRequestError,
  projectRequest,
  projectsPath,
  type AuditSelection,
  type JobResponse,
  type ProjectListItem,
} from '@/lib/project-map/api';
import {
  createInitialSessionState,
  formatActiveJobConflictMessage,
  pickDeterministicFallbackJob,
  projectSessionReducer,
} from '@/lib/project-map/session-state';
import { EmptyStateView, ErrorStateView, LoadingStateView } from './MapStateViews';
import { ProjectMapWorkspace } from './ProjectMapWorkspace';
import styles from './project-map.module.css';

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : 'The project operation failed.';

function syncUrlParams(projectId: string, jobId?: string) {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('project', projectId);
    if (jobId) url.searchParams.set('job', jobId);
    else url.searchParams.delete('job');
    window.history.replaceState(null, '', url);
  } catch {
    // Ignore history restrictions
  }
}

export function ProjectMapSession({
  initialProjectId,
  initialJobId,
}: {
  initialProjectId?: string;
  initialJobId?: string;
}) {
  const [projects, setProjects] = useState<ProjectListItem[]>();
  const [selectedId, setSelectedId] = useState(initialProjectId);
  const [preferredJobId, setPreferredJobId] = useState(initialJobId);
  const [listError, setListError] = useState<string>();
  const [listReload, setListReload] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState<string>();

  function selectProject(id: string) {
    syncUrlParams(id, undefined);
    setPreferredJobId(undefined);
    setSelectedId(id);
    setImportOpen(false);
  }

  useEffect(() => {
    const controller = new AbortController();
    getProjects(controller.signal)
      .then((list) => {
        setProjects(list);
        setSelectedId((current) => current ?? list[0]?.projectId);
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
      if (files.some((file) => file.size > 1024 * 1024)) {
        throw new Error('Each HTML file must be 1 MiB or smaller.');
      }
      const pages = await Promise.all(
        files.map(async (file) => ({
          filename: file.name,
          routePath: '/' + file.name,
          html: await file.text(),
        }))
      );
      const entryRoute = pages.find(({ filename }) => filename.toLowerCase() === 'index.html')?.routePath;
      const { projectId, revision } = await projectRequest<{
        projectId: string;
        revision: ProjectWorkspaceDocument['revision'];
      }>(projectsPath, jsonPost({ projectName: name, entryRoute, pages }));
      setProjects((current) => [
        ...(current ?? []),
        {
          projectId,
          projectName: name,
          revisionId: revision.revisionId,
          pageCount: pages.length,
        },
      ]);
      selectProject(projectId);
    } catch (error) {
      setImportError(errorText(error));
    } finally {
      setImportBusy(false);
    }
  }

  return selectedId && projects && !importOpen ? (
    <ActiveProject
      key={selectedId}
      id={selectedId}
      initialJobId={selectedId === initialProjectId ? preferredJobId : undefined}
      projects={projects}
      onSelect={selectProject}
      onImport={() => setImportOpen(true)}
    />
  ) : (
    <div className={`studio-workspace ${styles.workspaceRoot} [color-scheme:light]`}>
      <header className="flex min-h-12 items-center gap-3 border-b border-[#E5DFEF] bg-white px-4">
        <Link href="/" className="text-xs text-[#5E5A78] hover:underline">
          ← Studio
        </Link>
        <h1 className="text-sm font-semibold text-[#1F1B2E]">Project Map</h1>
      </header>
      {listError ? (
        <ErrorStateView
          message={listError}
          onRetry={() => {
            setListError(undefined);
            setListReload((count) => count + 1);
          }}
        />
      ) : !projects ? (
        <LoadingStateView />
      ) : (
        <EmptyStateView
          busy={importBusy}
          error={importError}
          onImport={importProject}
          onBack={selectedId ? () => setImportOpen(false) : undefined}
        />
      )}
    </div>
  );
}

function ActiveProject({
  id,
  initialJobId,
  projects,
  onSelect,
  onImport,
}: {
  id: string;
  initialJobId?: string;
  projects: ProjectListItem[];
  onSelect: (id: string) => void;
  onImport: () => void;
}) {
  const [state, dispatch] = useReducer(projectSessionReducer, id, (pid) =>
    createInitialSessionState(pid, initialJobId)
  );
  const [refresh, setRefresh] = useState(0);
  const clearActionOnLoadRef = useRef(false);
  const operationRef = useRef<AbortController | null>(null);
  const pollControllerRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);
  const pollSeqRef = useRef(0);
  const trackedJobIdRef = useRef<string | undefined>(initialJobId);
  const lastFingerprintRef = useRef<string>('');
  const pendingKey = useRef<string | undefined>(undefined);

  const pendingKeyName = `proofui:project-audit:${id}`;
  const selectedJobKeyName = `proofui:project-selected-job:${id}`;

  const readStorage = useCallback((key: string) => {
    try {
      return sessionStorage.getItem(key) ?? undefined;
    } catch {
      return undefined;
    }
  }, []);

  const writeStorage = useCallback((key: string, value?: string) => {
    try {
      if (value) sessionStorage.setItem(key, value);
      else sessionStorage.removeItem(key);
    } catch {
      // Storage may be disabled in private sessions
    }
  }, []);

  const savePendingKey = useCallback(
    (key?: string) => {
      pendingKey.current = key;
      writeStorage(pendingKeyName, key);
    },
    [pendingKeyName, writeStorage]
  );

  const bindTrackedJob = useCallback(
    (jobId?: string) => {
      trackedJobIdRef.current = jobId;
      writeStorage(selectedJobKeyName, jobId);
      syncUrlParams(id, jobId);
    },
    [id, selectedJobKeyName, writeStorage]
  );

  useEffect(() => {
    return () => {
      operationRef.current?.abort();
      pollControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const seq = ++loadSeqRef.current;

    async function load() {
      try {
        const [workspace, graph] = await Promise.all([
          getWorkspace(id, signal),
          getGraph(id, signal),
        ]);
        const project = workspace.project;
        let currentSelection: AuditSelection | undefined = workspace.auditSelection;
        const currentGraph =
          graph.graphVersion >= project.graph.graphVersion ? graph : project.graph;

        const chosenJobRecord = pickDeterministicFallbackJob(
          project.jobs,
          [
            trackedJobIdRef.current,
            initialJobId,
            readStorage(selectedJobKeyName),
          ],
          {
            revisionId: currentSelection?.revisionId ?? project.revision.revisionId,
            auditSelection: currentSelection,
          }
        );

        let response: JobResponse | undefined;
        let freshDocument: ProjectWorkspaceDocument = { ...project, graph: currentGraph };
        if (chosenJobRecord) {
          try {
            response = await getJobStatus(id, chosenJobRecord.jobId, signal);
          } catch (error) {
            if (
              error instanceof ProjectRequestError &&
              error.status === 404 &&
              currentSelection?.defaultJobId &&
              currentSelection.defaultJobId !== chosenJobRecord.jobId
            ) {
              response = await getJobStatus(id, currentSelection.defaultJobId, signal);
            } else {
              throw error;
            }
          }

          // Only sync full workspace once on load if checkpoint finished concurrently between fetches
          const recordFinished =
            chosenJobRecord.coverage.completedTasks +
            chosenJobRecord.coverage.failedTasks +
            (chosenJobRecord.coverage.skippedTasks ?? 0);
          if (
            response.job.status !== chosenJobRecord.status ||
            response.progress.finishedPages !== recordFinished
          ) {
            const latestWs = await getWorkspace(id, signal);
            freshDocument = {
              ...latestWs.project,
              graph:
                latestWs.project.graph.graphVersion >= currentGraph.graphVersion
                  ? latestWs.project.graph
                  : currentGraph,
            };
            currentSelection = latestWs.auditSelection ?? currentSelection;
          }
          lastFingerprintRef.current = jobCheckpointFingerprint(response);
          bindTrackedJob(response.job.jobId);
        } else {
          bindTrackedJob(undefined);
        }

        if (signal.aborted) return;

        const submissionKey = pendingKey.current ?? readStorage(pendingKeyName);
        const reconciledPendingKey = Boolean(
          submissionKey && freshDocument.jobs.some((item) => item.idempotencyKey === submissionKey)
        );
        if (reconciledPendingKey) {
          savePendingKey(undefined);
        }

        const clearActionError = clearActionOnLoadRef.current;
        clearActionOnLoadRef.current = false;

        dispatch({
          type: 'LOAD_SUCCEEDED',
          seq,
          projectId: id,
          document: freshDocument,
          auditSelection: currentSelection,
          job: response,
          pollUrl: normalizeSameOriginLocation(response?.jobUrl) ?? response?.location,
          cancelUrl: normalizeSameOriginLocation(response?.cancelUrl),
          reconciledPendingKey,
          clearActionError,
        });
      } catch (error) {
        if (!signal.aborted) {
          dispatch({
            type: 'LOAD_FAILED',
            seq,
            projectId: id,
            message: errorText(error),
          });
        }
      }
    }

    void load();
    return () => controller.abort();
  }, [
    id,
    initialJobId,
    pendingKeyName,
    selectedJobKeyName,
    refresh,
    readStorage,
    savePendingKey,
    bindTrackedJob,
  ]);

  const activeJobId =
    !state.busy && isActiveJob(state.job?.job) ? state.job?.job.jobId : undefined;
  const activePollUrl = state.jobPollUrl;

  // M1: Poll ONLY the compact JobResponse endpoint; trigger one workspace sync on terminal transition.
  useEffect(() => {
    if (!activeJobId) return;
    pollControllerRef.current?.abort();
    const controller = new AbortController();
    pollControllerRef.current = controller;
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let errorCount = 0;
    let polling = false;

    async function poll() {
      if (polling || signal.aborted) return;
      polling = true;
      const seq = ++pollSeqRef.current;
      try {
        const response = activePollUrl
          ? await getJobStatus(activePollUrl, undefined, signal, id)
          : await getJobStatus(id, activeJobId!, signal);

        if (signal.aborted) return;
        errorCount = 0;

        const nextFingerprint = jobCheckpointFingerprint(response);
        const changed = nextFingerprint !== lastFingerprintRef.current;
        if (changed) {
          lastFingerprintRef.current = nextFingerprint;
        }

        if (isTerminalJob(response.job)) {
          // Fetch the final authoritative workspace snapshot BEFORE transitioning job state to terminal
          // so effect cleanup from `activeJobId -> undefined` never aborts the terminal sync.
          let synced = false;
          try {
            const finalWs = await getWorkspace(id, signal);
            if (!signal.aborted) {
              dispatch({
                type: 'LOAD_SUCCEEDED',
                seq: ++loadSeqRef.current,
                projectId: id,
                document: finalWs.project,
                auditSelection: finalWs.auditSelection,
                job: response,
                pollUrl: normalizeSameOriginLocation(response.jobUrl) ?? response.location,
                cancelUrl: normalizeSameOriginLocation(response.cancelUrl),
                reconciledPendingKey: false,
                clearActionError: true,
              });
              synced = true;
            }
          } catch {
            // Fall through and commit terminal job state from compact JobResponse below
          }
          if (!synced && !signal.aborted) {
            dispatch({
              type: 'POLL_SUCCEEDED',
              seq,
              projectId: id,
              job: response,
            });
          }
          return;
        }

        dispatch({
          type: 'POLL_SUCCEEDED',
          seq,
          projectId: id,
          job: response,
        });

        const baseDelay =
          typeof globalThis.document !== 'undefined' && globalThis.document.hidden
            ? 5000
            : response.job.status === 'queued'
              ? 1400
              : 1000;
        timer = setTimeout(poll, Math.max(baseDelay, response.diagnostics?.pollAfterMs ?? 0));
      } catch (error) {
        if (signal.aborted) return;
        errorCount += 1;
        dispatch({
          type: 'POLL_FAILED',
          seq,
          projectId: id,
          jobId: activeJobId!,
          message: errorText(error),
        });
        const backoff = Math.min(8000, 2000 * Math.pow(1.5, Math.min(errorCount, 4)));
        timer = setTimeout(poll, Math.round(backoff));
      } finally {
        polling = false;
      }
    }

    const onVisibilityChange = () => {
      if (!polling && typeof globalThis.document !== 'undefined' && !globalThis.document.hidden) {
        if (timer) clearTimeout(timer);
        timer = setTimeout(poll, 60);
      }
    };

    if (typeof globalThis.document !== 'undefined') {
      globalThis.document.addEventListener('visibilitychange', onVisibilityChange);
    }

    timer = setTimeout(poll, 700);
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
      if (typeof globalThis.document !== 'undefined') {
        globalThis.document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [id, activeJobId, activePollUrl, refresh]);

  async function mutate(cancel: boolean) {
    if (!state.document || operationRef.current) return;
    // Invalidate any in-flight poll before mutating state
    pollControllerRef.current?.abort();
    pollSeqRef.current += 1;

    const controller = new AbortController();
    operationRef.current = controller;
    dispatch({ type: 'MUTATE_STARTED', projectId: id });

    try {
      let response: JobResponse;
      if (cancel && state.job) {
        response = await postCancelJob(
          id,
          state.job.job.jobId,
          controller.signal,
          state.cancelUrl ?? state.job.cancelUrl
        );
      } else {
        const key =
          pendingKey.current ??
          readStorage(pendingKeyName) ??
          Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) =>
            part.toString(16).padStart(8, '0')
          ).join('');
        savePendingKey(key);
        response = await postProjectJob(
          id,
          { revisionId: state.document.revision.revisionId, idempotencyKey: key },
          controller.signal
        );
        savePendingKey(undefined);
      }

      if (controller.signal.aborted) return;

      lastFingerprintRef.current = jobCheckpointFingerprint(response);
      bindTrackedJob(response.job.jobId);
      dispatch({
        type: 'MUTATE_SUCCEEDED',
        projectId: id,
        job: response,
        pollUrl: normalizeSameOriginLocation(response.jobUrl) ?? response.location,
        cancelUrl: normalizeSameOriginLocation(response.cancelUrl),
      });

      if (!isActiveJob(response.job)) {
        clearActionOnLoadRef.current = true;
        setRefresh((count) => count + 1);
      }
    } catch (error) {
      if (controller.signal.aborted) return;

      if (!cancel && error instanceof ProjectRequestError) {
        if (error.status && error.status < 500) {
          savePendingKey(undefined);
        }

        // H3 409 active_job_conflict: attach cleanly to the server-returned active job ID and polling URL
        if (
          error.status === 409 &&
          error.code === 'active_job_conflict' &&
          error.activeJob &&
          (error.activeJob.url || error.activeJob.jobId)
        ) {
          try {
            const activeEnvelope = error.activeJob.url
              ? await getJobStatus(error.activeJob.url, undefined, controller.signal, id)
              : await getJobStatus(id, error.activeJob.jobId, controller.signal);
            if (!controller.signal.aborted) {
              lastFingerprintRef.current = jobCheckpointFingerprint(activeEnvelope);
              bindTrackedJob(activeEnvelope.job.jobId);
              dispatch({
                type: 'ACTIVE_CONFLICT_ATTACHED',
                projectId: id,
                job: activeEnvelope,
                pollUrl:
                  normalizeSameOriginLocation(activeEnvelope.jobUrl) ??
                  activeEnvelope.location ??
                  error.activeJob.url,
                cancelUrl: normalizeSameOriginLocation(activeEnvelope.cancelUrl),
                message: formatActiveJobConflictMessage(activeEnvelope),
              });
              return;
            }
          } catch {
            // Fall through to MUTATE_FAILED below if attaching to active job fails
          }
        }

        // Distinct 409 key-scope conflict: preserve explicit error & expose activeJob ref without adopting caller scope
        if (error.status === 409 && error.code === 'conflict') {
          dispatch({
            type: 'MUTATE_FAILED',
            projectId: id,
            message: error.message,
            conflict: error.activeJob?.jobId
              ? {
                  code: 'conflict',
                  message: error.message,
                  activeJobId: error.activeJob.jobId,
                  activeJobUrl: error.activeJob.url,
                }
              : undefined,
          });
          return;
        }
      }

      dispatch({
        type: 'MUTATE_FAILED',
        projectId: id,
        message: errorText(error),
      });
    } finally {
      operationRef.current = null;
    }
  }

  const handleSelectJob = useCallback(
    async (targetJobId: string) => {
      if (!state.document || targetJobId === trackedJobIdRef.current) return;
      pollControllerRef.current?.abort();
      pollSeqRef.current += 1;
      try {
        const response = targetJobId.startsWith('/api/')
          ? await getJobStatus(targetJobId, undefined, undefined, id)
          : await getJobStatus(id, targetJobId);
        lastFingerprintRef.current = jobCheckpointFingerprint(response);
        bindTrackedJob(response.job.jobId);
        dispatch({
          type: 'SELECT_JOB',
          projectId: id,
          job: response,
          pollUrl: normalizeSameOriginLocation(response.jobUrl) ?? response.location,
          cancelUrl: normalizeSameOriginLocation(response.cancelUrl),
        });
      } catch (error) {
        dispatch({
          type: 'MUTATE_FAILED',
          projectId: id,
          message: errorText(error),
        });
      }
    },
    [id, state.document, bindTrackedJob]
  );

  if (!state.document) {
    return (
      <div className={`studio-workspace ${styles.workspaceRoot}`}>
        {state.loadError ? (
          <ErrorStateView
            message={state.loadError}
            onRetry={() => {
              clearActionOnLoadRef.current = true;
              setRefresh((count) => count + 1);
            }}
          >
            <ProjectPicker projects={projects} id={id} onSelect={onSelect} />
          </ErrorStateView>
        ) : (
          <LoadingStateView />
        )}
      </div>
    );
  }

  return (
    <ProjectMapWorkspace
      document={state.document}
      auditSelection={state.auditSelection}
      job={state.job}
      busy={state.busy}
      error={state.actionError ?? state.pollError ?? state.loadError}
      conflictNotice={state.conflictNotice}
      onDismissConflict={() =>
        dispatch({ type: 'DISMISS_CONFLICT_NOTICE', projectId: id })
      }
      onRefresh={() => {
        clearActionOnLoadRef.current = true;
        setRefresh((count) => count + 1);
      }}
      onStart={() => void mutate(false)}
      onCancel={() => void mutate(true)}
      onSelectJob={(jobId) => void handleSelectJob(jobId)}
      onImport={onImport}
      projectPicker={<ProjectPicker projects={projects} id={id} onSelect={onSelect} />}
    />
  );
}

function ProjectPicker({
  id,
  projects,
  onSelect,
}: {
  id: string;
  projects: ProjectListItem[];
  onSelect: (id: string) => void;
}) {
  return (
    <select
      aria-label="Select project"
      value={id}
      onChange={(event) => onSelect(event.target.value)}
      className="min-w-0 max-w-[148px] truncate rounded-lg border border-[#E5DFEF] bg-white px-2 py-1 text-xs text-[#1F1B2E] xl:max-w-[200px]"
    >
      {!projects.some((project) => project.projectId === id) && (
        <option value={id}>Unavailable project</option>
      )}
      {projects.map((project) => (
        <option key={project.projectId} value={project.projectId}>
          {project.projectName}
        </option>
      ))}
    </select>
  );
}
