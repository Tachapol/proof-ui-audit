'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  buildStandardizePayload,
  normalizeHexInput,
  type EligibleStandardizeViewport,
} from '@/lib/intent-dashboard/policy';
import type { PolicyDecisionPayload } from '@/lib/intent-dashboard/types';
import { AnnotatedScreenshot } from './AnnotatedScreenshot';
import type { PolicySubmitResult } from './IntentDashboardSession';
import styles from './intent-dashboard.module.css';

interface StandardizePolicyDialogProps {
  open: boolean;
  revisionId: string;
  captureSetId: string;
  latestPolicyVersion: number;
  eligibleViewports: EligibleStandardizeViewport[];
  initialTargetColor: string | null;
  onSubmit: (payload: PolicyDecisionPayload) => Promise<PolicySubmitResult>;
  onClose: () => void;
}

export function StandardizePolicyDialog({
  open,
  revisionId,
  captureSetId,
  latestPolicyVersion,
  eligibleViewports,
  initialTargetColor,
  onSubmit,
  onClose,
}: StandardizePolicyDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const colorInputRef = useRef<HTMLInputElement>(null);
  const rationaleInputRef = useRef<HTMLTextAreaElement>(null);
  const viewportsGroupRef = useRef<HTMLFieldSetElement>(null);

  const titleId = useId();
  const colorHintId = useId();
  const colorErrorId = useId();
  const viewportsErrorId = useId();
  const rationaleHintId = useId();
  const rationaleErrorId = useId();

  const [targetColor, setTargetColor] = useState(initialTargetColor ?? '#9E3F1C');
  const [selectedViewports, setSelectedViewports] = useState<string[]>([]);
  const [rationale, setRationale] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [colorError, setColorError] = useState<string | null>(null);
  const [viewportsError, setViewportsError] = useState<string | null>(null);
  const [rationaleError, setRationaleError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<PolicySubmitResult | null>(null);

  const wasOpenRef = useRef(false);
  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;
    setTargetColor(initialTargetColor ?? '#9E3F1C');
    setSelectedViewports(eligibleViewports.map((vp) => vp.viewportKey));
    setRationale('');
    setSubmitting(false);
    setColorError(null);
    setViewportsError(null);
    setRationaleError(null);
    setServerError(null);
  }, [open, initialTargetColor, eligibleViewports]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [onClose]);

  const normalizedPreview = normalizeHexInput(targetColor);
  const activeObservations = eligibleViewports
    .filter((vp) => selectedViewports.includes(vp.viewportKey))
    .flatMap((vp) => vp.observations);

  const validateColorOnBlur = () => {
    if (!targetColor.trim()) return;
    if (!normalizeHexInput(targetColor)) {
      setColorError('Enter a target color in uppercase #RRGGBB format (for example #9E3F1C).');
    } else {
      setColorError(null);
    }
  };

  const validateRationaleOnBlur = () => {
    if (!rationale.trim()) return;
    const len = rationale.trim().length;
    if (len < 3 || len > 2000) {
      setRationaleError('Enter a rationale between 3 and 2,000 characters.');
    } else {
      setRationaleError(null);
    }
  };

  const toggleViewport = (viewportKey: string) => {
    setViewportsError(null);
    setServerError(null);
    setSelectedViewports((prev) =>
      prev.includes(viewportKey)
        ? prev.filter((key) => key !== viewportKey)
        : [...prev, viewportKey],
    );
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    setServerError(null);

    const built = buildStandardizePayload({
      revisionId,
      captureSetId,
      expectedPriorVersion: latestPolicyVersion,
      selectedViewportKeys: selectedViewports,
      eligibleViewports,
      targetColorRaw: targetColor,
      rationaleRaw: rationale,
    });

    if (!built.ok) {
      if (built.field === 'targetColor') {
        setColorError(built.error);
        colorInputRef.current?.focus();
      } else if (built.field === 'viewports') {
        setViewportsError(built.error);
        viewportsGroupRef.current?.focus();
      } else {
        setRationaleError(built.error);
        rationaleInputRef.current?.focus();
      }
      return;
    }

    setColorError(null);
    setViewportsError(null);
    setRationaleError(null);
    setSubmitting(true);
    try {
      const result = await onSubmit(built.payload);
      if (result.ok) {
        dialogRef.current?.close('approved');
      } else {
        setServerError(result);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className={styles.approvalDialog}
      aria-labelledby={titleId}
      {...({ closedby: 'closerequest' } as Record<string, string>)}
    >
      {open && (
        <>
          <div className={styles.dialogHeader}>
            <div>
              <h1 id={titleId} className={styles.dialogTitle}>
                Standardize Primary CTA Color
              </h1>
              <p className={styles.mutedText}>
                Prior version: <span className={styles.mono}>v{latestPolicyVersion}</span> · New version:{' '}
                <span className={styles.mono}>v{latestPolicyVersion + 1}</span>
              </p>
            </div>
            <form method="dialog">
              <button type="submit" value="cancel" className={styles.button}>
                Close
              </button>
            </form>
          </div>

          <div className={styles.dialogBody}>
            <p className={styles.nonMutationNotice}>
              Approving records a versioned design decision only. It never modifies website HTML, CSS, or captured screenshots.
            </p>

            {serverError && !serverError.ok && (
              <div className={styles.noticeAlert} role="alert">
                <strong>
                  {serverError.status === 409
                    ? 'Stale policy version conflict'
                    : serverError.status === 401
                      ? 'Owner sign-in required'
                      : serverError.code === 'policy_writes_disabled'
                        ? 'Policy writes are disabled'
                        : 'Approval failed'}
                  {serverError.code ? ` (${serverError.code})` : ''}:
                </strong>{' '}
                {serverError.error}
                {serverError.status === 409 && (
                  <p className={styles.alertDetail}>
                    Expected prior version <span className={styles.mono}>v{serverError.expectedPriorVersion ?? latestPolicyVersion}</span>;
                    current latest version is{' '}
                    <span className={styles.mono}>v{serverError.currentPolicyVersion ?? latestPolicyVersion}</span>.
                    Policy history has been refreshed. Review the current policy before explicitly submitting again.
                  </p>
                )}
              </div>
            )}

            <form
              onSubmit={handleSubmit}
              noValidate
              className={styles.modalForm}
              aria-labelledby={titleId}
            >
              <div className={styles.formField}>
                <label htmlFor="standardize-target-color" className={styles.formLabel}>
                  Target background color <span aria-hidden="true">*</span>
                </label>
                <span id={colorHintId} className={styles.fieldHint}>
                  Uppercase <span className={styles.mono}>#RRGGBB</span> format. May differ from the measured color.
                </span>
                <div className={styles.colorInputRow}>
                  <span
                    className={`${styles.swatch} ${styles.swatchLarge}`}
                    style={{ backgroundColor: normalizedPreview ?? '#e5dfef' }}
                    aria-hidden="true"
                  />
                  <input
                    ref={colorInputRef}
                    id="standardize-target-color"
                    name="targetColor"
                    type="text"
                    required
                    autoFocus
                    pattern="^#[0-9A-Fa-f]{6}$"
                    spellCheck={false}
                    autoCorrect="off"
                    autoCapitalize="characters"
                    className={`${styles.input} ${styles.inputMono} ${styles.formInput}`}
                    value={targetColor}
                    aria-invalid={colorError ? 'true' : 'false'}
                    aria-describedby={colorError ? `${colorHintId} ${colorErrorId}` : colorHintId}
                    onChange={(e) => {
                      setTargetColor(e.target.value);
                      if (colorError) setColorError(null);
                      if (serverError) setServerError(null);
                    }}
                    onBlur={validateColorOnBlur}
                  />
                </div>
                {colorError && (
                  <p id={colorErrorId} className={styles.fieldError}>
                    Error: {colorError}
                  </p>
                )}
              </div>

              <fieldset
                ref={viewportsGroupRef}
                tabIndex={-1}
                className={styles.fieldset}
                aria-invalid={viewportsError ? 'true' : 'false'}
                aria-describedby={viewportsError ? viewportsErrorId : undefined}
              >
                <legend className={styles.formLabel}>
                  Explicit viewport scope <span aria-hidden="true">*</span>
                </legend>
                <p className={styles.fieldHint}>
                  Each selected viewport includes both verified Cart (<span className={styles.mono}>link</span>) and Checkout (<span className={styles.mono}>button</span>) slots from capture <span className={styles.mono}>{captureSetId.slice(0, 14)}…</span>.
                </p>
                {eligibleViewports.length === 0 ? (
                  <p className={styles.mutedText}>
                    No complete verified Cart and Checkout pairs exist in this capture set.
                  </p>
                ) : (
                  <div className={styles.checkboxList}>
                    {eligibleViewports.map((vp) => {
                      const checked = selectedViewports.includes(vp.viewportKey);
                      const [cart, checkout] = vp.observations;
                      return (
                        <label key={vp.viewportKey} className={styles.choiceRow}>
                          <input
                            type="checkbox"
                            name="viewports"
                            value={vp.viewportKey}
                            checked={checked}
                            onChange={() => toggleViewport(vp.viewportKey)}
                          />
                          <span>
                            <strong>
                              {vp.viewport.width}×{vp.viewport.height} (DPR {vp.viewport.deviceScaleFactor})
                            </strong>{' '}
                            <span className={styles.mutedText}>
                              · Cart <span className={styles.mono}>{cart.color?.normalized}</span> / Checkout{' '}
                              <span className={styles.mono}>{checkout.color?.normalized}</span>
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
                {viewportsError && (
                  <p id={viewportsErrorId} className={styles.fieldError}>
                    Error: {viewportsError}
                  </p>
                )}
              </fieldset>

              {activeObservations.length > 0 && (
                <div className={styles.scopeSummary}>
                  <span className={styles.kvKey}>Derived explicit scope (no wildcards)</span>
                  <div className={styles.scopeMeta}>
                    Revision <span className={styles.mono}>{revisionId}</span> · Pages{' '}
                    <span className={styles.mono}>
                      {[...new Set(activeObservations.map((o) => o.route))].sort().join(', ')}
                    </span>{' '}
                    · Roles{' '}
                    <span className={styles.mono}>
                      {[...new Set(activeObservations.map((o) => o.classification!.browserRole))].sort().join(', ')}
                    </span>{' '}
                    · State <span className={styles.mono}>{activeObservations[0].stateId}</span>
                  </div>
                  <div className={styles.modalThumbGrid}>
                    {activeObservations.map((obs) =>
                      obs.artifact ? (
                        <div key={obs.observationId} className={styles.modalThumbItem}>
                          <div className={styles.modalThumbCaption}>
                            <span className={styles.mono}>{obs.route}</span> ·{' '}
                            {obs.viewport.width}×{obs.viewport.height} ·{' '}
                            <span className={styles.mono}>{obs.color?.normalized}</span>
                          </div>
                          <AnnotatedScreenshot
                            src={obs.artifact.href}
                            alt={`Evidence for ${obs.route} at ${obs.viewport.width}x${obs.viewport.height}`}
                            artifact={obs.artifact}
                            bounds={obs.element?.bounds ?? null}
                            captureSetId={obs.captureSetId}
                            captureId={obs.captureId}
                            artifactId={obs.artifact.id}
                            maxHeightCss="120px"
                          />
                        </div>
                      ) : null,
                    )}
                  </div>
                </div>
              )}

              <div className={styles.formField}>
                <label htmlFor="standardize-rationale" className={styles.formLabel}>
                  Approval rationale <span aria-hidden="true">*</span>
                </label>
                <span id={rationaleHintId} className={styles.fieldHint}>
                  3 to 2,000 characters explaining why this target applies to the selected scope.
                </span>
                <textarea
                  ref={rationaleInputRef}
                  id="standardize-rationale"
                  name="rationale"
                  required
                  minLength={3}
                  maxLength={2000}
                  rows={3}
                  className={styles.textarea}
                  value={rationale}
                  aria-invalid={rationaleError ? 'true' : 'false'}
                  aria-describedby={
                    rationaleError ? `${rationaleHintId} ${rationaleErrorId}` : rationaleHintId
                  }
                  onChange={(e) => {
                    setRationale(e.target.value);
                    if (rationaleError) setRationaleError(null);
                    if (serverError) setServerError(null);
                  }}
                  onBlur={validateRationaleOnBlur}
                />
                {rationaleError && (
                  <p id={rationaleErrorId} className={styles.fieldError}>
                    Error: {rationaleError}
                  </p>
                )}
              </div>

              <div className={styles.dialogActions}>
                <button
                  type="button"
                  className={styles.button}
                  onClick={() => dialogRef.current?.close('cancel')}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={`${styles.button} ${styles.buttonPrimary}`}
                  disabled={submitting}
                >
                  {submitting ? 'Approving…' : 'Approve standard policy'}
                </button>
              </div>
            </form>
          </div>
        </>
      )}
    </dialog>
  );
}
