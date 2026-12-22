'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { isSafeArtifactHref } from '@/lib/intent-dashboard/api';
import { viewportKeyOf } from '@/lib/intent-dashboard/state';
import type { ApiObservation } from '@/lib/intent-dashboard/types';
import { AnnotatedScreenshot } from './AnnotatedScreenshot';
import styles from './intent-dashboard.module.css';

interface ScreenshotInspectorDialogProps {
  observation: ApiObservation | null;
  onClose: () => void;
}

export function ScreenshotInspectorDialog({
  observation,
  onClose,
}: ScreenshotInspectorDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const artifact = observation?.artifact ?? null;
  const scopeKey = observation
    ? `${observation.projectId}:${observation.revisionId}:${observation.captureSetId}:${observation.captureId}:${observation.observationId}:${artifact?.id ?? 'none'}`
    : '';
  const scopeKeyRef = useRef(scopeKey);
  const [showOverlay, setShowOverlay] = useState(true);
  const [imageError, setImageError] = useState(false);

  useEffect(() => {
    scopeKeyRef.current = scopeKey;
    setImageError(false);
    setShowOverlay(true);
  }, [scopeKey]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (observation) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [observation]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleClose);

    // Fallback light dismiss for browsers without native dialog closedby="any".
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

  const safeHref =
    observation &&
    artifact &&
    artifact.captureId === observation.captureId &&
    isSafeArtifactHref(artifact.href, {
      projectId: observation.projectId,
      revisionId: observation.revisionId,
      captureSetId: observation.captureSetId,
      captureId: observation.captureId,
      artifactId: artifact.id,
    })
      ? artifact.href
      : null;
  const bounds = observation?.element?.bounds ?? null;

  return (
    <dialog
      ref={dialogRef}
      className={styles.inspectorDialog}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      {observation && (
        <>
          <div className={styles.dialogHeader}>
            <div>
              <h1 id={titleId} className={styles.dialogTitle}>
                Screenshot Evidence · {observation.route} ({viewportKeyOf(observation.viewport)})
              </h1>
              <p className={styles.mutedText}>
                {observation.element?.accessibleName ?? 'Unresolved CTA'} ·{' '}
                {observation.classification?.browserRole ?? 'unknown role'} ·{' '}
                {observation.classification?.workflowAction ?? observation.classification?.nativeAction ?? 'unmapped action'}
              </p>
            </div>
            <form method="dialog">
              <button type="submit" value="close" className={styles.button} autoFocus>
                Close
              </button>
            </form>
          </div>

          <div className={styles.dialogBody}>
            <div className={styles.dialogToolbar}>
              <div className={styles.badgeRow}>
                <span className={`${styles.statusPill} ${styles.pillVerified}`}>
                  {observation.evaluationStatus}
                </span>
                {observation.color?.normalized && (
                  <span className={styles.swatchRow}>
                    <span
                      className={styles.swatch}
                      style={{
                        width: 14,
                        height: 14,
                        borderRadius: 4,
                        backgroundColor: observation.color.normalized,
                      }}
                      aria-hidden="true"
                    />
                    <span
                      className={styles.mono}
                      style={{ fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', paddingRight: 2 }}
                    >
                      {observation.color.normalized}
                    </span>
                  </span>
                )}
              </div>
              {bounds && safeHref && !imageError && (
                <label className={styles.toggleLabel}>
                  <input
                    type="checkbox"
                    checked={showOverlay}
                    onChange={(e) => setShowOverlay(e.target.checked)}
                  />
                  Show CTA bounding box
                </label>
              )}
            </div>

            {safeHref && artifact && !imageError ? (
              <div className={styles.dialogStage}>
                <AnnotatedScreenshot
                  key={scopeKey}
                  scopeKey={scopeKey}
                  captureSetId={observation.captureSetId}
                  captureId={observation.captureId}
                  artifactId={artifact.id}
                  src={safeHref}
                  alt={`Captured ${observation.viewport.width}x${observation.viewport.height} viewport for ${observation.route} showing ${observation.element?.accessibleName ?? 'CTA evidence'}`}
                  artifact={artifact}
                  bounds={bounds}
                  showOverlay={showOverlay}
                  maxHeightCss="min(52dvh, 460px)"
                  onError={() => {
                    if (scopeKeyRef.current === scopeKey) {
                      setImageError(true);
                    }
                  }}
                />
              </div>
            ) : (
              <div className={`${styles.panel} ${styles.panelAlert}`} role="alert">
                <strong>Screenshot could not be displayed.</strong>
                <p className={styles.mutedText}>
                  {imageError
                    ? 'The scoped artifact endpoint returned an error or failed integrity verification.'
                    : 'No verified artifact handle is available for this observation.'}
                </p>
              </div>
            )}

            <dl className={styles.dialogMetaGrid}>
              <div>
                <dt className={styles.kvKey}>Capture ID</dt>
                <dd className={`${styles.kvVal} ${styles.mono}`}>{observation.captureId}</dd>
              </div>
              <div>
                <dt className={styles.kvKey}>Observation ID</dt>
                <dd className={`${styles.kvVal} ${styles.mono}`}>{observation.observationId}</dd>
              </div>
              <div>
                <dt className={styles.kvKey}>Artifact ID</dt>
                <dd className={`${styles.kvVal} ${styles.mono}`}>{artifact?.id ?? 'None'}</dd>
              </div>
              <div>
                <dt className={styles.kvKey}>Artifact SHA-256</dt>
                <dd className={`${styles.kvVal} ${styles.mono}`}>{artifact?.sha256 ?? 'None'}</dd>
              </div>
              <div>
                <dt className={styles.kvKey}>Artifact Size</dt>
                <dd className={styles.kvVal}>
                  {artifact ? `${artifact.byteLength.toLocaleString()} bytes (${artifact.width}×${artifact.height})` : 'Unavailable'}
                </dd>
              </div>
              <div>
                <dt className={styles.kvKey}>Selector</dt>
                <dd className={`${styles.kvVal} ${styles.mono}`}>{observation.element?.selector ?? 'None'}</dd>
              </div>
              <div>
                <dt className={styles.kvKey}>Color Measurement</dt>
                <dd className={`${styles.kvVal} ${styles.mono}`}>
                  {observation.color
                    ? `${observation.color.computed}${observation.color.normalized ? ` → ${observation.color.normalized}` : ' (unverified)'}`
                    : 'None'}
                </dd>
              </div>
              <div>
                <dt className={styles.kvKey}>Render Mode &amp; State</dt>
                <dd className={`${styles.kvVal} ${styles.mono}`}>
                  {observation.renderMode} · {observation.stateId}
                </dd>
              </div>
              <div>
                <dt className={styles.kvKey}>Producer &amp; Captured At</dt>
                <dd className={`${styles.kvVal} ${styles.mono}`}>
                  {observation.provenance.producerVersion} · {observation.capturedAt}
                </dd>
              </div>
              {bounds && (
                <div>
                  <dt className={styles.kvKey}>CTA Bounds (CSS px)</dt>
                  <dd className={`${styles.kvVal} ${styles.mono}`}>
                    x:{Math.round(bounds.x)} y:{Math.round(bounds.y)} w:{Math.round(bounds.width)} h:{Math.round(bounds.height)}
                  </dd>
                </div>
              )}
            </dl>
          </div>
        </>
      )}
    </dialog>
  );
}
