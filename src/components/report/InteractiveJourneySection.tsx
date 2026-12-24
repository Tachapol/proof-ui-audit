import type { InteractiveJourneyReport } from '@/lib/project/report/journey-contract';
import {
  journeyChoices, journeyStepFields, journeySummary, type ReportField,
} from '@/lib/project/report/journey-presentation';
import styles from './evaluation-report.module.css';

function Fields({ entries }: { entries: ReportField[] }) {
  return (
    <dl className={styles.journeyFields}>
      {entries.map(([label, value, href]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            {value}
            {href && <> · <a className={styles.navLink} href={href} target="_blank" rel="noreferrer">Open screenshot</a></>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function InteractiveJourneySection({ journey }: { journey: InteractiveJourneyReport }) {
  return (
    <div id="interactive-journey-report" className={styles.journeySection} data-testid="interactive-journey-report">
      <h3 className={styles.sectionTitle}>Interactive Checkout Journey</h3>
      <h4 className={styles.journeyHeading}>Recorded observations</h4>
      <Fields entries={journeySummary(journey)} />
      <h4 className={styles.journeyHeading}>Decision complexity and step evidence</h4>
      <p className={styles.mutedText}>{journey.observed.decisionComplexity.formula}</p>
      {journey.observed.steps.map((step) => (
        <article className={styles.journeyStep} key={step.stepId}>
          <h5 className={styles.journeyHeading}>Step {step.stepNumber} · {step.actionLabel}</h5>
          <Fields entries={journeyStepFields(step)} />
          {journeyChoices(step).map(({ label, candidates }) => (
            <details key={label}>
              <summary>{label} ({candidates.length})</summary>
              {candidates.length > 0 && (
                <ul>{candidates.map((candidate) => <li key={candidate.id}>{candidate.text}</li>)}</ul>
              )}
            </details>
          ))}
        </article>
      ))}
      <h4 className={styles.journeyHeading}>Designer interpretation</h4>
      <ul className={styles.journeyNotes}>
        {journey.interpretation.notes.map((note) => <li key={note}>{note}</li>)}
      </ul>
    </div>
  );
}
