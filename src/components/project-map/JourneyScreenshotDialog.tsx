'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type {
  ApiJourneyStepArtifact,
  DecisionPointEvidence,
} from '@/lib/project/journey/contract';
import { isSafeJourneyArtifactUrl } from '@/lib/project-map/journey-api';
import styles from './project-map.module.css';

interface JourneyScreenshotDialogProps {
  open: boolean;
  projectId: string;
  revisionId: string;
  runId: string;
  viewportKey: string;
  stepNumber: number;
  stepLabel: string;
  artifact: ApiJourneyStepArtifact | null;
  decisionPoint: DecisionPointEvidence | null;
  /** True only when this artifact captures the DOM state immediately before the step action. */
  isPreActionArtifact: boolean;
  onClose: () => void;
}

export function JourneyScreenshotDialog({
  open,
  projectId,
  revisionId,
  runId,
  viewportKey,
  stepNumber,
  stepLabel,
  artifact,
  decisionPoint,
  isPreActionArtifact,
  onClose,
}: JourneyScreenshotDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [imageError, setImageError] = useState(false);
  const [showCandidateBoxes, setShowCandidateBoxes] = useState(false);

  const scopeKey = artifact
    ? `${projectId}:${revisionId}:${runId}:${artifact.viewportRunId}:${artifact.artifactId}`
    : '';

  useEffect(() => {
    setImageError(false);
    setShowCandidateBoxes(false);
  }, [scopeKey]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && artifact) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, artifact]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleClose);

    // Light-dismiss fallback for browsers without native dialog closedby="any".
    let cleanupFallback: (() => void) | undefined;
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e: PointerEvent) => {
        const rect = dialog.getBoundingClientRect();
        return (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        );
      };
      let pressedOutside = false;
      const onPointerDown = (e: PointerEvent) => {
        pressedOutside = outside(e);
      };
      const onPointerUp = (e: PointerEvent) => {
        if (pressedOutside && outside(e) && dialog.open) dialog.close();
      };
      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);
      cleanupFallback = () => {
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
      };
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      cleanupFallback?.();
    };
  }, [onClose]);

  const safeUrl =
    artifact &&
    isSafeJourneyArtifactUrl(artifact.artifactUrl, {
      projectId,
      revisionId,
      runId,
      artifactId: artifact.artifactId,
    })
      ? artifact.artifactUrl
      : null;

  const canOverlayCandidates = Boolean(
    isPreActionArtifact &&
      artifact &&
      decisionPoint &&
      decisionPoint.status === 'observed' &&
      decisionPoint.viewport.width === artifact.width &&
      decisionPoint.viewport.height === artifact.height &&
      decisionPoint.actualPathname === artifact.actualPathname &&
      decisionPoint.candidates.some((c) => c.inDecisionScope && c.boundingBox.width > 0 && c.boundingBox.height > 0),
  );

  const visibleCandidates =
    canOverlayCandidates && showCandidateBoxes && decisionPoint && artifact
      ? decisionPoint.candidates.filter(
          (c) =>
            c.inDecisionScope &&
            c.visible &&
            c.boundingBox.width > 0 &&
            c.boundingBox.height > 0 &&
            c.boundingBox.x >= 0 &&
            c.boundingBox.y >= 0 &&
            c.boundingBox.x < artifact.width &&
            c.boundingBox.y < artifact.height,
        )
      : [];

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className={styles.journeyDialog}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      {open && artifact && (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E5DFEF] bg-white px-4 py-3">
            <div className="min-w-0">
              <h1 id={titleId} className="text-sm font-semibold text-[#1F1B2E]">
                Journey Step {stepNumber} Screenshot · {viewportKey}
              </h1>
              <p className="mt-0.5 text-[11.5px] text-[#5E5A78]">
                {stepLabel} · {artifact.capturePhase} ({isPreActionArtifact ? 'pre-action DOM' : 'post-action result'}) ·{' '}
                <code className="font-mono">{artifact.actualPathname}</code>
              </p>
            </div>
            <form method="dialog">
              <button
                type="submit"
                value="close"
                autoFocus
                className="inline-flex h-7 items-center rounded-lg border border-[#E5DFEF] bg-[#FAF9FC] px-3 text-xs font-medium text-[#1F1B2E] hover:border-[#CFC4EC]"
              >
                Close
              </button>
            </form>
          </div>

          <div className="space-y-4 overflow-auto p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5E5A78]">
              <span className="font-mono">
                {artifact.width}×{artifact.height} px · {artifact.byteLength.toLocaleString()} bytes
              </span>
              {canOverlayCandidates && safeUrl && !imageError && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-[#1F1B2E]">
                  <input
                    type="checkbox"
                    checked={showCandidateBoxes}
                    onChange={(e) => setShowCandidateBoxes(e.target.checked)}
                    className="accent-[#7052B8]"
                  />
                  Show pre-action decision-scope candidates
                </label>
              )}
            </div>

            {safeUrl && !imageError ? (
              <div className="flex justify-center rounded-lg border border-[#E5DFEF] bg-[#F3F0F8] p-3">
                <div className="relative inline-block max-w-full">
                  <img
                    key={scopeKey}
                    src={safeUrl}
                    alt={`Captured ${viewportKey} ${artifact.capturePhase} screenshot for step ${stepNumber} (${artifact.actualPathname})`}
                    width={artifact.width}
                    height={artifact.height}
                    onError={() => setImageError(true)}
                    className="block max-h-[58dvh] w-auto max-w-full rounded border border-[#DFD8EC] bg-white object-contain"
                  />
                  {visibleCandidates.map((cand) => {
                    const leftPct = (cand.boundingBox.x / artifact.width) * 100;
                    const topPct = (cand.boundingBox.y / artifact.height) * 100;
                    const widthPct = Math.min(
                      100 - leftPct,
                      (cand.boundingBox.width / artifact.width) * 100,
                    );
                    const heightPct = Math.min(
                      100 - topPct,
                      (cand.boundingBox.height / artifact.height) * 100,
                    );
                    const included = cand.inclusionStatus === 'included';
                    return (
                      <div
                        key={cand.candidateId}
                        data-testid="journey-candidate-box"
                        title={`${cand.selector} (${cand.inclusionOrExclusionReason})`}
                        style={{
                          left: `${leftPct}%`,
                          top: `${topPct}%`,
                          width: `${widthPct}%`,
                          height: `${heightPct}%`,
                        }}
                        className={`pointer-events-none absolute rounded-[2px] border-2 ${
                          included
                            ? 'border-[#0F766E] bg-[#0F766E]/10'
                            : 'border-[#B54708] border-dashed bg-[#B54708]/10'
                        }`}
                      />
                    );
                  })}
                </div>
              </div>
            ) : (
              <div
                role="alert"
                className="rounded-lg border border-[#F0B4A4] bg-[#FEF3F2] p-3 text-xs text-[#B42318]"
              >
                <strong>Screenshot could not be displayed.</strong>{' '}
                {imageError
                  ? 'The artifact endpoint returned an error or failed integrity verification.'
                  : 'The artifact URL did not match the selected project, revision, run, or artifact ID.'}
              </div>
            )}

            <dl className="grid grid-cols-1 gap-x-4 gap-y-2 rounded-lg border border-[#E5DFEF] bg-[#FAF9FC] p-3 text-[11px] sm:grid-cols-2">
              <div>
                <dt className="font-medium text-[#7C7694]">Run ID</dt>
                <dd className="mt-0.5 break-all font-mono text-[#1F1B2E]">{runId}</dd>
              </div>
              <div>
                <dt className="font-medium text-[#7C7694]">Revision ID</dt>
                <dd className="mt-0.5 break-all font-mono text-[#1F1B2E]">{revisionId}</dd>
              </div>
              <div>
                <dt className="font-medium text-[#7C7694]">Viewport Run ID</dt>
                <dd className="mt-0.5 break-all font-mono text-[#1F1B2E]">
                  {artifact.viewportRunId}
                </dd>
              </div>
              <div>
                <dt className="font-medium text-[#7C7694]">Artifact ID</dt>
                <dd className="mt-0.5 break-all font-mono text-[#1F1B2E]">{artifact.artifactId}</dd>
              </div>
              <div>
                <dt className="font-medium text-[#7C7694]">State Fingerprint</dt>
                <dd className="mt-0.5 break-all font-mono text-[#1F1B2E]">
                  {artifact.actualStateFingerprint ?? 'Unavailable'}
                </dd>
              </div>
              <div>
                <dt className="font-medium text-[#7C7694]">Artifact SHA-256</dt>
                <dd className="mt-0.5 break-all font-mono text-[#1F1B2E]">{artifact.sha256}</dd>
              </div>
              <div>
                <dt className="font-medium text-[#7C7694]">Capture Phase</dt>
                <dd className="mt-0.5 font-mono text-[#1F1B2E]">{artifact.capturePhase}</dd>
              </div>
              <div>
                <dt className="font-medium text-[#7C7694]">Captured At</dt>
                <dd className="mt-0.5 font-mono text-[#1F1B2E]">{artifact.capturedAt}</dd>
              </div>
            </dl>
          </div>
        </>
      )}
    </dialog>
  );
}
