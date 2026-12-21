'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { isSafeArtifactHref } from '@/lib/intent-dashboard/api';
import { viewportKeyOf } from '@/lib/intent-dashboard/state';
import type { ApiObservation } from '@/lib/intent-dashboard/types';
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
  const [showOverlay, setShowOverlay] = useState(true);
  const [imageError, setImageError] = useState(false);

  useEffect(() => {
    setImageError(false);
    setShowOverlay(true);
  }, [observation?.observationId]);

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

  const artifact = observation?.artifact ?? null;
  const safeHref = artifact && isSafeArtifactHref(artifact.href) ? artifact.href : null;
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
                <span className={`${styles.badge} ${styles.badgeVerified}`}>
                  {observation.evaluationStatus}
                </span>
                {observation.color?.normalized && (
                  <span className={styles.badge}>
                    <span
                      className={styles.swatch}
                      style={{
                        width: 12,
                        height: 12,
                        backgroundColor: observation.color.normalized,
                      }}
                      aria-hidden="true"
                    />
                    <span className={styles.mono}>{observation.color.normalized}</span>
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
              <div
                className={styles.dialogStage}
                style={{ aspectRatio: `${artifact.width} / ${artifact.height}` }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={safeHref}
                  alt={`Captured ${observation.viewport.width}x${observation.viewport.height} viewport for ${observation.route} showing ${observation.element?.accessibleName ?? 'CTA evidence'}`}
                  className={styles.dialogImage}
                  onError={() => setImageError(true)}
                />
                {showOverlay && bounds && (
                  <div
                    className={styles.ctaOverlay}
                    aria-hidden="true"
                    style={{
                      left: `${(bounds.x / artifact.width) * 100}%`,
                      top: `${(bounds.y / artifact.height) * 100}%`,
                      width: `${(bounds.width / artifact.width) * 100}%`,
                      height: `${(bounds.height / artifact.height) * 100}%`,
                    }}
                  />
                )}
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
