'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { buildScopedExceptionPayload } from '@/lib/intent-dashboard/policy';
import type {
  ApiObservation,
  M4PolicyVersion,
  PolicyDecisionPayload,
} from '@/lib/intent-dashboard/types';
import { AnnotatedScreenshot } from './AnnotatedScreenshot';
import type { PolicySubmitResult } from './IntentDashboardSession';
import styles from './intent-dashboard.module.css';

interface ScopedExceptionDialogProps {
  open: boolean;
  revisionId: string;
  captureSetId: string;
  latestPolicy: M4PolicyVersion | null;
  eligibleSlots: ApiObservation[];
  onSubmit: (payload: PolicyDecisionPayload) => Promise<PolicySubmitResult>;
  onClose: () => void;
}

export function ScopedExceptionDialog({
  open,
  revisionId,
  captureSetId,
  latestPolicy,
  eligibleSlots,
  onSubmit,
  onClose,
}: ScopedExceptionDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const slotGroupRef = useRef<HTMLFieldSetElement>(null);
  const rationaleInputRef = useRef<HTMLTextAreaElement>(null);

  const titleId = useId();
  const slotErrorId = useId();
  const rationaleHintId = useId();
  const rationaleErrorId = useId();

  const [selectedObservationId, setSelectedObservationId] = useState<string>('');
  const [rationale, setRationale] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [slotError, setSlotError] = useState<string | null>(null);
  const [rationaleError, setRationaleError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<PolicySubmitResult | null>(null);

  const wasOpenRef = useRef(false);
  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;
    setSelectedObservationId(eligibleSlots[0]?.observationId ?? '');
    setRationale('');
    setSubmitting(false);
    setSlotError(null);
    setRationaleError(null);
    setServerError(null);
  }, [open, eligibleSlots]);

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

  const selectedSlot =
    eligibleSlots.find((obs) => obs.observationId === selectedObservationId) ?? null;

  const validateRationaleOnBlur = () => {
    if (!rationale.trim()) return;
    const len = rationale.trim().length;
    if (len < 3 || len > 2000) {
      setRationaleError('Enter a rationale between 3 and 2,000 characters.');
    } else {
      setRationaleError(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    setServerError(null);

    const built = buildScopedExceptionPayload({
      revisionId,
      captureSetId,
      latestPolicy,
      selectedSlot,
      rationaleRaw: rationale,
    });

    if (!built.ok) {
      if (built.field === 'slot') {
        setSlotError(built.error);
        slotGroupRef.current?.focus();
      } else {
        setRationaleError(built.error);
        rationaleInputRef.current?.focus();
      }
      return;
    }

    setSlotError(null);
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
                Approve Scoped Exception
              </h1>
              <p className={styles.mutedText}>
                Base rule:{' '}
                <span className={styles.mono}>
                  v{latestPolicy?.policyVersion ?? '—'} · {latestPolicy?.rule?.targetColor ?? '—'}
                </span>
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
              Exceptions record an intentional design allowance for one exact slot only. They never alter website HTML, CSS, or captured screenshots.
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
                        : 'Exception approval failed'}
                  {serverError.code ? ` (${serverError.code})` : ''}:
                </strong>{' '}
                {serverError.error}
                {serverError.status === 409 && (
                  <p className={styles.alertDetail}>
                    Expected prior version <span className={styles.mono}>v{serverError.expectedPriorVersion ?? latestPolicy?.policyVersion}</span>;
                    current latest version is{' '}
                    <span className={styles.mono}>v{serverError.currentPolicyVersion ?? latestPolicy?.policyVersion}</span>.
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
              <fieldset
                ref={slotGroupRef}
                tabIndex={-1}
                className={styles.fieldset}
                aria-invalid={slotError ? 'true' : 'false'}
                aria-describedby={slotError ? slotErrorId : undefined}
              >
                <legend className={styles.formLabel}>
                  Select observed slot for exception <span aria-hidden="true">*</span>
                </legend>
                <p className={styles.fieldHint}>
                  Only verified cohort slots within the active rule scope whose measured color differs from{' '}
                  <span className={styles.mono}>{latestPolicy?.rule?.targetColor ?? 'the target'}</span> are eligible.
                </p>

                {eligibleSlots.length === 0 ? (
                  <p className={styles.mutedText}>
                    No eligible differing slots exist in the selected capture set.
                  </p>
                ) : (
                  <div className={styles.checkboxList}>
                    {eligibleSlots.map((slot) => (
                      <label key={slot.observationId} className={styles.choiceRow}>
                        <input
                          type="radio"
                          name="exceptionSlot"
                          value={slot.observationId}
                          checked={selectedObservationId === slot.observationId}
                          onChange={() => {
                            setSelectedObservationId(slot.observationId);
                            setSlotError(null);
                            setServerError(null);
                          }}
                        />
                        <span className={styles.choiceContent}>
                          <span
                            className={styles.swatch}
                            style={{ width: 14, height: 14, borderRadius: 4, backgroundColor: slot.color?.normalized ?? '#e5dfef' }}
                            aria-hidden="true"
                          />
                          <span>
                            <strong className={styles.mono}>{slot.route}</strong> ({slot.viewport.width}×{slot.viewport.height}) ·{' '}
                            <span className={styles.mono}>{slot.color?.normalized}</span>{' '}
                            <span className={styles.mutedText}>
                              · {slot.classification?.browserRole} · {slot.element?.accessibleName}
                            </span>
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                )}

                {slotError && (
                  <p id={slotErrorId} className={styles.fieldError}>
                    Error: {slotError}
                  </p>
                )}
              </fieldset>

              {selectedSlot && selectedSlot.element && selectedSlot.classification && (
                <div className={styles.scopeSummary}>
                  <span className={styles.kvKey}>Locked allowed color &amp; exact scope</span>
                  <div className={styles.scopeMeta}>
                    Allowed color:{' '}
                    <span className={styles.mono}>
                      <strong>{selectedSlot.color?.normalized}</strong>
                    </span>{' '}
                    (measured) · Rule ID: <span className={styles.mono}>{latestPolicy?.rule?.ruleId}</span>
                  </div>
                  <div className={styles.scopeMeta}>
                    Element: <span className={styles.mono}>{selectedSlot.element.key}</span> · Role:{' '}
                    <span className={styles.mono}>{selectedSlot.classification.browserRole}</span> · State:{' '}
                    <span className={styles.mono}>{selectedSlot.stateId}</span> · Viewport:{' '}
                    <span className={styles.mono}>
                      {selectedSlot.viewport.width}×{selectedSlot.viewport.height}@{selectedSlot.viewport.deviceScaleFactor}
                    </span>
                  </div>
                  {selectedSlot.artifact && (
                    <div style={{ maxWidth: 320, marginTop: 6 }}>
                      <AnnotatedScreenshot
                        src={selectedSlot.artifact.href}
                        alt={`Exception evidence for ${selectedSlot.route} at ${selectedSlot.viewport.width}x${selectedSlot.viewport.height}`}
                        artifact={selectedSlot.artifact}
                        bounds={selectedSlot.element.bounds}
                        captureSetId={selectedSlot.captureSetId}
                        captureId={selectedSlot.captureId}
                        artifactId={selectedSlot.artifact.id}
                        maxHeightCss="140px"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className={styles.formField}>
                <label htmlFor="exception-rationale" className={styles.formLabel}>
                  Exception rationale <span aria-hidden="true">*</span>
                </label>
                <span id={rationaleHintId} className={styles.fieldHint}>
                  3 to 2,000 characters explaining why this single slot is allowed to differ.
                </span>
                <textarea
                  ref={rationaleInputRef}
                  id="exception-rationale"
                  name="rationale"
                  required
                  autoFocus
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
                  {submitting ? 'Approving…' : 'Approve scoped exception'}
                </button>
              </div>
            </form>
          </div>
        </>
      )}
    </dialog>
  );
}
