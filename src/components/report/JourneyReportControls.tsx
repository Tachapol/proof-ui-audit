'use client';

import { useEffect, useRef, useState } from 'react';
import {
  getJourneyManifests, getJourneyRun, getJourneyRuns, isRunBoundToScope,
  JourneyRequestError, startCheckoutJourney,
} from '@/lib/project-map/journey-api';
import type { ApiJourneyManifestResponse, ApiJourneyRunResponse } from '@/lib/project/journey/contract';
import styles from './evaluation-report.module.css';

interface Props {
  projectId: string;
  revisionId: string;
  pinnedRunId: string | null;
  pinnedViewport: string | null;
  onSelect: (runId: string | null, viewport: string | null) => void;
}

function requestMessage(error: unknown): string {
  if (error instanceof JourneyRequestError && error.status === 409) {
    return error.code === 'active_journey_conflict'
      ? 'Another journey is running. Try again after it finishes.'
      : 'The journey could not start for this revision. Check the pinned revision.';
  }
  if (error instanceof JourneyRequestError && error.status === 503) {
    return 'The frozen benchmark fixture is unavailable or failed integrity verification.';
  }
  return error instanceof Error ? error.message : 'Could not reach the journey API.';
}

export function JourneyReportControls({ projectId, revisionId, pinnedRunId, pinnedViewport, onSelect }: Props) {
  const [runs, setRuns] = useState<ApiJourneyRunResponse[]>([]);
  const [manifest, setManifest] = useState<ApiJourneyManifestResponse | null>(null);
  const [budget, setBudget] = useState('');
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [executionError, setExecutionError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [executing, setExecuting] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const executionRef = useRef<AbortController | null>(null);
  const admissionKey = useRef<{ budget: number; key: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setListError(null);
    getJourneyRuns(projectId, revisionId, signal)
      .then(({ runs }) => {
        if (runs.some((run) => !isRunBoundToScope(run, { projectId, revisionId }))) {
          throw new JourneyRequestError('Journey history does not match the selected project and revision.');
        }
        if (!signal.aborted) {
          setRuns([...runs].sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '')));
        }
      })
      .catch((error: unknown) => {
        if (!signal.aborted) setListError(requestMessage(error));
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [projectId, revisionId, refresh]);

  useEffect(() => {
    const controller = new AbortController();
    getJourneyManifests(projectId, revisionId, controller.signal)
      .then((manifests) => {
        if (controller.signal.aborted) return;
        const checkout = manifests.find(({ journeyId }) => journeyId === 'jrn_checkout_v1');
        setManifest(checkout ?? null);
        if (checkout) setBudget(String(checkout.defaultMaxIntentionalClicks));
        else setExecutionError('Checkout Journey is unavailable for this revision.');
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setExecutionError(requestMessage(error));
      });
    return () => controller.abort();
  }, [projectId, revisionId]);

  useEffect(() => () => executionRef.current?.abort(), []);

  const selected = runs.find((run) => run.runId === pinnedRunId);
  const budgetValue = Number(budget);
  const validBudget = Number.isInteger(budgetValue) && budgetValue >= 1 && budgetValue <= 25;

  async function execute() {
    if (!manifest || !validBudget || executionRef.current) return;
    const controller = new AbortController();
    executionRef.current = controller;
    const { signal } = controller;
    setExecutionError(null);
    setExecuting(true);
    setStatus('Starting Checkout Journey…');
    try {
      if (admissionKey.current?.budget !== budgetValue) {
        admissionKey.current = { budget: budgetValue, key: crypto.randomUUID() };
      }
      const runId = await startCheckoutJourney(projectId, {
        revisionId,
        journeyId: 'jrn_checkout_v1',
        viewports: manifest.viewports,
        maxIntentionalClicks: budgetValue,
        captureScreenshots: true,
        idempotencyKey: admissionKey.current.key,
      }, signal);
      setStatus('Checkout Journey running…');
      const deadline = Date.now() + 60_000;
      while (!signal.aborted && Date.now() < deadline) {
        const run = await getJourneyRun(projectId, revisionId, runId, signal);
        if (!isRunBoundToScope(run, { projectId, revisionId, runId })) {
          throw new JourneyRequestError('Journey status does not match the admitted run.');
        }
        if (run.status !== 'queued' && run.status !== 'running') {
          admissionKey.current = null;
          setStatus(`Checkout Journey finished (${run.status}). Select the run to preview its evidence.`);
          setRefresh((value) => value + 1);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 800));
      }
      if (!signal.aborted) setStatus('Checkout Journey is still running. Refresh the run list to check its status.');
    } catch (error) {
      if (!signal.aborted) {
        setStatus('');
        setExecutionError(requestMessage(error));
      }
    } finally {
      executionRef.current = null;
      if (!signal.aborted) setExecuting(false);
    }
  }

  return (
    <section className={`${styles.section} ${styles.noPrint}`} aria-labelledby="journey-selection-heading">
      <div className={styles.sectionHeader}>
        <h2 id="journey-selection-heading" className={styles.sectionTitle}>Checkout Journey evidence</h2>
      </div>
      <div className={styles.journeyControls}>
        <div className={styles.filterField}>
          <label htmlFor="report-journey-run" className={styles.fieldLabel}>Journey run</label>
          <select id="report-journey-run" className={styles.select} value={pinnedRunId ?? ''}
            onChange={(event) => onSelect(event.target.value || null, null)}>
            <option value="">Choose a run</option>
            {pinnedRunId && !selected && <option value={pinnedRunId}>{pinnedRunId} · pinned</option>}
            {runs.map((run) => (
              <option key={run.runId} value={run.runId} disabled={!run.viewportRuns.length && run.runId !== pinnedRunId}>
                {run.completedAt ? new Date(run.completedAt).toLocaleString() : 'Pending'} · {run.status} · {run.runId}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.filterField}>
          <label htmlFor="report-journey-viewport" className={styles.fieldLabel}>Journey viewport</label>
          <select id="report-journey-viewport" className={styles.select}
            value={pinnedViewport ?? ''} disabled={!selected?.viewportRuns.length}
            onChange={(event) => onSelect(pinnedRunId, event.target.value || null)}>
            <option value="">Choose a viewport</option>
            {pinnedViewport && !selected?.viewportRuns.some((vp) => vp.viewportKey === pinnedViewport) &&
              <option value={pinnedViewport}>{pinnedViewport} · pinned</option>}
            {selected?.viewportRuns.map((vp) => (
              <option key={vp.viewportRunId} value={vp.viewportKey}>{vp.viewportKey}</option>
            ))}
          </select>
        </div>
        {(pinnedRunId !== null || pinnedViewport !== null) && (
          <button type="button" className={styles.button} onClick={() => onSelect(null, null)}>Clear journey selection</button>
        )}
        <button type="button" className={styles.button} disabled={loading}
          onClick={() => setRefresh((value) => value + 1)}>Refresh runs</button>
      </div>
      {loading && <p className={styles.mutedText} role="status">Loading journey runs…</p>}
      {listError && <p className={styles.noticeAlert} role="alert">{listError}</p>}
      {(pinnedRunId === null) !== (pinnedViewport === null) && (
        <p className={styles.mutedText}>Choose a journey run and viewport to preview and export its evidence.</p>
      )}
      <form className={styles.journeyControls} onSubmit={(event) => { event.preventDefault(); void execute(); }}>
        <div>
          <label htmlFor="report-click-budget" className={styles.fieldLabel}>Click budget (study target)</label>
          <input id="report-click-budget" className={styles.input} type="number" required min={1} max={25}
            value={budget} disabled={!manifest || executing} onChange={(event) => setBudget(event.target.value)} />
        </div>
        <button type="submit" className={styles.button} disabled={!manifest || executing || !validBudget}>
          Run Checkout Journey
        </button>
      </form>
      <p className={styles.mutedText}>Runs the frozen benchmark at both viewports and stops at Simulated Checkout, before reservation or payment.</p>
      {status && <p role="status">{status}</p>}
      {executionError && <p className={styles.noticeAlert} role="alert">{executionError}</p>}
    </section>
  );
}
