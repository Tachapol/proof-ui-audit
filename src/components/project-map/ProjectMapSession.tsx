'use client';

import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import Link from 'next/link';
import type { ProjectWorkspaceDocument } from '@/lib/project';
import {
  getGraph,
  getJobStatus,
  getProjects,
  getWorkspace,
  isActiveJob,
  isTerminalJob,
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

function syncUrlParams(projectId: string, jobId?: string, clearJourney = false) {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('project', projectId);
    if (jobId) url.searchParams.set('job', jobId);
    else url.searchParams.delete('job');
    if (clearJourney) {
      url.searchParams.delete('journeyRun');
      url.searchParams.delete('viewport');
    }
    window.history.replaceState(null, '', url);
  } catch {
    // Ignore history restrictions
  }
}

interface PendingSubmissionEntry {
  key: string;
  revisionId?: string;
  selectionSuperseded?: boolean;
}

function parsePendingEntry(raw: string | undefined): PendingSubmissionEntry | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as { key?: unknown }).key === 'string'
    ) {
      const entry = parsed as { key: string; revisionId?: unknown; selectionSuperseded?: unknown };
      return {
        key: entry.key,
        revisionId: typeof entry.revisionId === 'string' ? entry.revisionId : undefined,
        selectionSuperseded: entry.selectionSuperseded === true,
      };
    }
  } catch {
    // Legacy bare key string compatibility
  }
  return { key: raw };
}

export function ProjectMapSession({
  initialProjectId,
  initialJobId,
  initialJourneyRunId,
  initialJourneyViewport,
}: {
  initialProjectId?: string;
  initialJobId?: string;
  initialJourneyRunId?: string;
  initialJourneyViewport?: string;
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
    syncUrlParams(id, undefined, true);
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
      initialJourneyRunId={selectedId === initialProjectId ? initialJourneyRunId : undefined}
      initialJourneyViewport={selectedId === initialProjectId ? initialJourneyViewport : undefined}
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
  initialJourneyRunId,
  initialJourneyViewport,
  projects,
  onSelect,
  onImport,
}: {
  id: string;
  initialJobId?: string;
  initialJourneyRunId?: string;
  initialJourneyViewport?: string;
  projects: ProjectListItem[];
  onSelect: (id: string) => void;
  onImport: () => void;
}) {
  const [state, dispatch] = useReducer(projectSessionReducer, id, (pid) =>
    createInitialSessionState(pid, initialJobId)
  );
  const [refresh, setRefresh] = useState(0);
  const clearActionOnLoadRef = useRef(false);
  const loadControllerRef = useRef<AbortController | null>(null);
  const selectControllerRef = useRef<AbortController | null>(null);
  const operationRef = useRef<AbortController | null>(null);
  const pollControllerRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);
  const selectionEpochRef = useRef(0);
  const mutationSeqRef = useRef(0);
  const committedJobIdRef = useRef<string | undefined>(undefined);
  const pendingEntryRef = useRef<PendingSubmissionEntry | undefined>(undefined);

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

  const readPendingEntry = useCallback((): PendingSubmissionEntry | undefined => {
    return pendingEntryRef.current ?? parsePendingEntry(readStorage(pendingKeyName));
  }, [pendingKeyName, readStorage]);

  const savePendingEntry = useCallback(
    (entry?: PendingSubmissionEntry) => {
      pendingEntryRef.current = entry;
      writeStorage(pendingKeyName, entry ? JSON.stringify(entry) : undefined);
    },
    [pendingKeyName, writeStorage]
  );

  const committedJobId = state.job?.job.jobId;
  const hasWorkspace = Boolean(state.document);
  // The reducer commits the job. Persist that same selection before the
  // browser paints, regardless of which request produced the result.
  useLayoutEffect(() => {
    if (!hasWorkspace) return;
    committedJobIdRef.current = committedJobId;
    writeStorage(selectedJobKeyName, committedJobId);
    syncUrlParams(id, committedJobId);
  }, [id, hasWorkspace, committedJobId, selectedJobKeyName, writeStorage]);

  useEffect(() => {
    return () => {
      loadControllerRef.current?.abort();
      selectControllerRef.current?.abort();
      operationRef.current?.abort();
      pollControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    loadControllerRef.current?.abort();
    const controller = new AbortController();
    loadControllerRef.current = controller;
    const { signal } = controller;
    const seq = ++seqRef.current;
    const startEpoch = selectionEpochRef.current;

    async function load() {
      try {
        const [workspace, graph] = await Promise.all([
          getWorkspace(id, signal),
          getGraph(id, signal),
        ]);
        if (signal.aborted || selectionEpochRef.current !== startEpoch) return;

        const project = workspace.project;
        let currentSelection: AuditSelection | undefined = workspace.auditSelection;
        const currentGraph =
          graph.graphVersion >= project.graph.graphVersion ? graph : project.graph;
        const baselineRevisionId =
          currentSelection?.revisionId ?? project.revision.revisionId;

        const pending = readPendingEntry();
        const reconciledJob = pending
          ? project.jobs.find(
              (item) =>
                item.idempotencyKey === pending.key &&
                item.lockedRevisionId === (pending.revisionId ?? baselineRevisionId)
            )
          : undefined;

        const chosenJobRecord = pickDeterministicFallbackJob(
          project.jobs,
          [
            committedJobIdRef.current,
            initialJobId,
            readStorage(selectedJobKeyName),
          ],
          {
            revisionId: baselineRevisionId,
            auditSelection: currentSelection,
            reconciledJobId: pending?.selectionSuperseded ? undefined : reconciledJob?.jobId,
          }
        );

        let response: JobResponse | undefined;
        let freshDocument: ProjectWorkspaceDocument = { ...project, graph: currentGraph };
        if (chosenJobRecord) {
          try {
            response = await getJobStatus(id, chosenJobRecord.jobId, signal);
          } catch (error) {
            if (signal.aborted || selectionEpochRef.current !== startEpoch) return;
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

          if (signal.aborted || selectionEpochRef.current !== startEpoch) return;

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
            if (signal.aborted || selectionEpochRef.current !== startEpoch) return;
            freshDocument = {
              ...latestWs.project,
              graph:
                latestWs.project.graph.graphVersion >= currentGraph.graphVersion
                  ? latestWs.project.graph
                  : currentGraph,
            };
            currentSelection = latestWs.auditSelection ?? currentSelection;
          }
        }

        if (signal.aborted || selectionEpochRef.current !== startEpoch) return;

        const reconciledPendingKey = Boolean(
          pending &&
            freshDocument.jobs.some(
              (item) =>
                item.idempotencyKey === pending.key &&
                item.lockedRevisionId === (pending.revisionId ?? baselineRevisionId)
            )
        );
        if (reconciledPendingKey) {
          savePendingEntry(undefined);
        }

        const clearActionError = clearActionOnLoadRef.current;
        clearActionOnLoadRef.current = false;

        dispatch({
          type: 'LOAD_SUCCEEDED',
          seq,
          selectionEpoch: startEpoch,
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
        if (!signal.aborted && selectionEpochRef.current === startEpoch) {
          dispatch({
            type: 'LOAD_FAILED',
            seq,
            selectionEpoch: startEpoch,
            projectId: id,
            message: errorText(error),
          });
        }
      }
    }

    void load();
    return () => {
      controller.abort();
      if (loadControllerRef.current === controller) {
        loadControllerRef.current = null;
      }
    };
  }, [
    id,
    initialJobId,
    selectedJobKeyName,
    refresh,
    readStorage,
    readPendingEntry,
    savePendingEntry,
  ]);

  const activeJobId =
    !state.busy && !state.pendingSelectionJobId && isActiveJob(state.job?.job)
      ? committedJobId : undefined;
  const activePollUrl = state.jobPollUrl;
  const selectionEpoch = state.selectionEpoch;

  // M1: Poll ONLY the compact JobResponse endpoint; trigger one workspace sync on terminal transition.
  useEffect(() => {
    if (!activeJobId) return;
    pollControllerRef.current?.abort();
    const controller = new AbortController();
    pollControllerRef.current = controller;
    const { signal } = controller;
    const pollEpoch = selectionEpoch;
    const polledJobId = activeJobId;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let errorCount = 0;
    let polling = false;

    async function poll() {
      if (polling || signal.aborted || pollEpoch !== selectionEpochRef.current) return;
      polling = true;
      const seq = ++seqRef.current;
      try {
        const response = activePollUrl
          ? await getJobStatus(activePollUrl, undefined, signal, id)
          : await getJobStatus(id, polledJobId, signal);

        if (signal.aborted || pollEpoch !== selectionEpochRef.current) return;
        if (response.job.jobId !== polledJobId) throw new Error('The audit response did not match the selected job.');
        errorCount = 0;

        if (isTerminalJob(response.job)) {
          // Fetch the final authoritative workspace snapshot BEFORE transitioning job state to terminal
          // so effect cleanup from `activeJobId -> undefined` never aborts the terminal sync.
          let synced = false;
          try {
            const finalWs = await getWorkspace(id, signal);
            if (!signal.aborted && pollEpoch === selectionEpochRef.current) {
              dispatch({
                type: 'TERMINAL_SYNC_SUCCEEDED',
                seq: ++seqRef.current,
                selectionEpoch: pollEpoch,
                projectId: id,
                document: finalWs.project,
                auditSelection: finalWs.auditSelection,
                job: response,
                pollUrl: normalizeSameOriginLocation(response.jobUrl) ?? response.location,
                cancelUrl: normalizeSameOriginLocation(response.cancelUrl),
              });
              synced = true;
            }
          } catch {
            // Fall through and commit terminal job state from compact JobResponse below
          }
          if (!synced && !signal.aborted && pollEpoch === selectionEpochRef.current) {
            dispatch({
              type: 'POLL_SUCCEEDED',
              seq,
              selectionEpoch: pollEpoch,
              projectId: id,
              job: response,
            });
          }
          return;
        }

        dispatch({
          type: 'POLL_SUCCEEDED',
          seq,
          selectionEpoch: pollEpoch,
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
        if (signal.aborted || pollEpoch !== selectionEpochRef.current) return;
        errorCount += 1;
        dispatch({
          type: 'POLL_FAILED',
          seq,
          selectionEpoch: pollEpoch,
          projectId: id,
          jobId: polledJobId,
          message: errorText(error),
        });
        const backoff = Math.min(8000, 2000 * Math.pow(1.5, Math.min(errorCount, 4)));
        timer = setTimeout(poll, Math.round(backoff));
      } finally {
        polling = false;
      }
    }

    const onVisibilityChange = () => {
      if (
        !polling &&
        !signal.aborted &&
        pollEpoch === selectionEpochRef.current &&
        typeof globalThis.document !== 'undefined' &&
        !globalThis.document.hidden
      ) {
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
      if (pollControllerRef.current === controller) {
        pollControllerRef.current = null;
      }
      if (timer) clearTimeout(timer);
      if (typeof globalThis.document !== 'undefined') {
        globalThis.document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [id, activeJobId, activePollUrl, selectionEpoch, state.pollResumeNonce, refresh]);

  async function mutate(cancel: boolean) {
    if (!state.document || operationRef.current || (cancel && !state.job)) return;
    pollControllerRef.current?.abort();
    const selectionPending = Boolean(selectControllerRef.current);
    if (!cancel) {
      loadControllerRef.current?.abort();
    }

    const controller = new AbortController();
    operationRef.current = controller;
    const kind: 'start' | 'cancel' = cancel ? 'cancel' : 'start';
    const targetJobId = cancel ? state.job?.job.jobId : undefined;
    const mutationId = ++mutationSeqRef.current;
    const opEpoch =
      !cancel && !selectionPending ? ++selectionEpochRef.current : selectionEpochRef.current;
    const seq = ++seqRef.current;
    const targetRevisionId = state.document.revision.revisionId;
    dispatch({
      type: 'MUTATE_STARTED',
      projectId: id,
      mutationId,
      kind,
      targetJobId,
      selectionEpoch: opEpoch,
      seq,
    });

    const existingPending = !cancel ? readPendingEntry() : undefined;
    const key =
      !cancel
        ? existingPending && existingPending.revisionId === targetRevisionId
          ? existingPending.key
          : Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) =>
              part.toString(16).padStart(8, '0')
            ).join('')
        : '';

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
        savePendingEntry({ key, revisionId: targetRevisionId, selectionSuperseded: selectionPending });
        response = await postProjectJob(
          id,
          { revisionId: targetRevisionId, idempotencyKey: key },
          controller.signal
        );
      }

      if (controller.signal.aborted) return;
      if (cancel && response.job.jobId !== targetJobId) {
        throw new Error('The cancellation response did not match the requested job.');
      }
      if (!cancel) savePendingEntry(undefined);
      dispatch({
        type: 'MUTATE_SUCCEEDED',
        seq,
        selectionEpoch: opEpoch,
        startedSelectionEpoch: opEpoch,
        mutationId,
        kind,
        projectId: id,
        job: response,
        pollUrl: normalizeSameOriginLocation(response.jobUrl) ?? response.location,
        cancelUrl: normalizeSameOriginLocation(response.cancelUrl),
      });

      if (!isActiveJob(response.job) && !selectControllerRef.current &&
          (cancel ? committedJobIdRef.current === targetJobId :
            !selectionPending && selectionEpochRef.current === opEpoch)) {
        clearActionOnLoadRef.current = true;
        setRefresh((count) => count + 1);
      }
    } catch (error) {
      if (controller.signal.aborted) return;

      if (!cancel && error instanceof ProjectRequestError) {
        if (error.status && error.status < 500) {
          savePendingEntry(undefined);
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
              dispatch({
                type: 'ACTIVE_CONFLICT_ATTACHED',
                seq,
                selectionEpoch: opEpoch,
                startedSelectionEpoch: opEpoch,
                mutationId,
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
            seq,
            selectionEpoch: opEpoch,
            startedSelectionEpoch: opEpoch,
            mutationId,
            kind,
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

      // Recover accepted submissions after dropped responses or >=500 failures using idempotencyKey
      const isLostResponse =
        !cancel &&
        (!(error instanceof ProjectRequestError) ||
          error.status === undefined ||
          error.status >= 500);
      if (isLostResponse && key) {
        try {
          const recoveredWs = await getWorkspace(id, controller.signal);
          if (controller.signal.aborted) return;
          const persisted = recoveredWs.project.jobs.find(
            (item) =>
              item.idempotencyKey === key && item.lockedRevisionId === targetRevisionId
          );
          if (persisted) {
            const recoveredEnvelope = await getJobStatus(
              id,
              persisted.jobId,
              controller.signal
            );
            if (controller.signal.aborted) return;
            savePendingEntry(undefined);
            dispatch({
              type: 'MUTATE_SUCCEEDED',
              seq: ++seqRef.current,
              selectionEpoch: opEpoch,
              startedSelectionEpoch: opEpoch,
              mutationId,
              kind,
              projectId: id,
              document: recoveredWs.project,
              auditSelection: recoveredWs.auditSelection,
              job: recoveredEnvelope,
              pollUrl:
                normalizeSameOriginLocation(recoveredEnvelope.jobUrl) ??
                recoveredEnvelope.location,
              cancelUrl: normalizeSameOriginLocation(recoveredEnvelope.cancelUrl),
            });
            return;
          }
        } catch {
          // Retain pendingEntry in sessionStorage so refresh/retry reconciles without duplicate jobs
        }
      }

      dispatch({
        type: 'MUTATE_FAILED',
        seq,
        selectionEpoch: opEpoch,
        startedSelectionEpoch: opEpoch,
        mutationId,
        kind,
        projectId: id,
        message: errorText(error),
      });
    } finally {
      if (operationRef.current === controller) {
        operationRef.current = null;
      }
    }
  }

  const handleSelectJob = useCallback(
    async (targetJobId: string) => {
      if (!state.document) return;
      const targetIdToken = targetJobId.startsWith('/api/')
        ? targetJobId.slice(targetJobId.lastIndexOf('/') + 1)
        : targetJobId;

      const pending = readPendingEntry();
      if (pending && !pending.selectionSuperseded) {
        savePendingEntry({ ...pending, selectionSuperseded: true });
      }

      selectControllerRef.current?.abort();
      pollControllerRef.current?.abort();
      const epoch = ++selectionEpochRef.current;
      const seq = ++seqRef.current;

      if (targetIdToken === committedJobId) {
        selectControllerRef.current = null;
        dispatch({ type: 'RESUME_POLLING', projectId: id, selectionEpoch: epoch, seq });
        return;
      }

      const controller = new AbortController();
      selectControllerRef.current = controller;
      dispatch({ type: 'SELECT_JOB_STARTED', projectId: id, jobId: targetIdToken, selectionEpoch: epoch, seq });

      try {
        const response = targetJobId.startsWith('/api/')
          ? await getJobStatus(targetJobId, undefined, controller.signal, id)
          : await getJobStatus(id, targetJobId, controller.signal);

        if (controller.signal.aborted || epoch !== selectionEpochRef.current) return;
        if (response.job.jobId !== targetIdToken) throw new Error('The audit response did not match the requested job.');
        dispatch({
          type: 'SELECT_JOB',
          seq,
          selectionEpoch: epoch,
          projectId: id,
          job: response,
          pollUrl: normalizeSameOriginLocation(response.jobUrl) ?? response.location,
          cancelUrl: normalizeSameOriginLocation(response.cancelUrl),
        });
      } catch (error) {
        if (controller.signal.aborted || epoch !== selectionEpochRef.current) return;
        dispatch({
          type: 'SELECT_JOB_FAILED',
          seq,
          selectionEpoch: epoch,
          projectId: id,
          message: errorText(error),
        });
      } finally {
        if (selectControllerRef.current === controller) {
          selectControllerRef.current = null;
        }
      }
    },
    [id, state.document, committedJobId, readPendingEntry, savePendingEntry]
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
      initialJourneyRunId={initialJourneyRunId}
      initialJourneyViewport={initialJourneyViewport}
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
