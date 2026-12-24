import { randomUUID } from 'node:crypto';
import type { Page } from 'playwright';
import {
  DECISION_COMPLEXITY_METRIC_ID,
  DECISION_COMPLEXITY_METRIC_VERSION,
  DecisionPointEvidenceSchema,
  HICK_1952_CITATION,
  HICK_1952_DOI,
  type DecisionCandidate,
  type DecisionCandidateBoundingBox,
  type DecisionCandidateInclusionReason,
  type DecisionComplexityEvaluation,
  type DecisionComplexityPerStepSummary,
  type DecisionPointEvidence,
  type DecisionPointNotEvaluatedReason,
  type DecisionScopeDescriptor,
  type DecisionScopeResolution,
  type JourneyStepTraceRecord,
  type JourneyViewport,
} from './contract';

export const MAX_OUT_OF_SCOPE_CANDIDATES = 50;

const NON_CHOICE_ROLES = new Set([
  'textbox',
  'combobox',
  'spinbutton',
  'searchbox',
  'textarea',
  'checkbox',
  'radio',
  'listbox',
  'slider',
]);

export interface RawDecisionCandidate {
  selector: string;
  tagName: string;
  elementId: string | null;
  accessibleName: string;
  semanticRole: string;
  href: string | null;
  actionKey: string | null;
  boundingBox: DecisionCandidateBoundingBox;
  inViewport: boolean;
  visible: boolean;
  enabled: boolean;
  actionable: boolean;
  inDecisionScope: boolean;
}

export function computeHickProxyIndex(eligibleChoiceCount: number): number | null {
  if (!Number.isSafeInteger(eligibleChoiceCount) || eligibleChoiceCount < 1) {
    return null;
  }
  return Number(Math.log2(eligibleChoiceCount + 1).toFixed(4));
}

function normalizeToken(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function normalizeHref(href: string | null): string {
  if (!href) return '';
  try {
    const parsed = new URL(href, 'http://local.invalid');
    return `${parsed.pathname}${parsed.search}`.toLowerCase();
  } catch {
    return href.trim().toLowerCase();
  }
}

function canonicalChoiceKey(raw: RawDecisionCandidate): string {
  const role = raw.semanticRole.toLowerCase();
  const name = normalizeToken(raw.accessibleName);
  if (role === 'link') {
    return `link|${name}|${normalizeHref(raw.href)}`;
  }
  const action = normalizeToken(raw.actionKey ?? '');
  return `${role}|${name}|${action}`;
}

export function classifyDecisionCandidates(
  rawCandidates: RawDecisionCandidate[],
  scope: DecisionScopeResolution,
  pageId: string,
  decisionPointId: string,
): {
  candidates: DecisionCandidate[];
  eligibleChoiceCount: number;
  excludedCandidateCount: number;
  outOfScopeCandidateCount: number;
} {
  const seenKeys = new Map<string, string>();
  const candidates: DecisionCandidate[] = [];
  let eligibleChoiceCount = 0;
  let excludedCandidateCount = 0;
  let outOfScopeCandidateCount = 0;

  rawCandidates.forEach((raw, idx) => {
    const candidateId = `${decisionPointId}:cand_${idx + 1}`;
    const stableElementId = raw.elementId
      ? `${pageId}:#${raw.elementId}`
      : `${pageId}:${raw.selector}`;

    let inclusionStatus: 'included' | 'excluded' = 'included';
    let reason: DecisionCandidateInclusionReason = 'eligible_choice';
    let reasonDetail = 'Distinct visible, enabled, actionable choice within the declared decision scope.';
    let duplicateOfCandidateId: string | null = null;

    if (!raw.inDecisionScope) {
      inclusionStatus = 'excluded';
      reason = 'out_of_scope';
      reasonDetail = `Outside declared decision scope "${scope.scopeId}" (${scope.containerSelector}).`;
      outOfScopeCandidateCount++;
    } else if (!raw.visible) {
      inclusionStatus = 'excluded';
      reason = 'hidden';
      reasonDetail = 'Element is not visible (hidden CSS, zero-size box, or hidden ancestor).';
      excludedCandidateCount++;
    } else if (!raw.enabled) {
      inclusionStatus = 'excluded';
      reason = 'disabled';
      reasonDetail = 'Element is disabled (disabled attribute or aria-disabled="true").';
      excludedCandidateCount++;
    } else if (NON_CHOICE_ROLES.has(raw.semanticRole.toLowerCase())) {
      inclusionStatus = 'excluded';
      reason = 'non_choice_control';
      reasonDetail = `Form input control (role "${raw.semanticRole}") is excluded from discrete choice counting.`;
      excludedCandidateCount++;
    } else if (!raw.actionable) {
      inclusionStatus = 'excluded';
      reason = 'non_actionable';
      reasonDetail = 'Element is non-actionable (e.g., pointer-events: none or placeholder href="#").';
      excludedCandidateCount++;
    } else {
      const key = canonicalChoiceKey(raw);
      const existingId = seenKeys.get(key);
      if (existingId) {
        inclusionStatus = 'excluded';
        reason = 'duplicate_choice';
        reasonDetail = `Duplicate of ${existingId} with identical role, accessible name, and action target.`;
        duplicateOfCandidateId = existingId;
        excludedCandidateCount++;
      } else {
        seenKeys.set(key, candidateId);
        eligibleChoiceCount++;
      }
    }

    candidates.push({
      candidateId,
      stableElementId,
      selector: raw.selector,
      tagName: raw.tagName,
      accessibleName: raw.accessibleName,
      semanticRole: raw.semanticRole,
      href: raw.href,
      boundingBox: {
        x: Number(raw.boundingBox.x.toFixed(2)),
        y: Number(raw.boundingBox.y.toFixed(2)),
        width: Math.max(0, Number(raw.boundingBox.width.toFixed(2))),
        height: Math.max(0, Number(raw.boundingBox.height.toFixed(2))),
      },
      inViewport: raw.inViewport,
      visible: raw.visible,
      enabled: raw.enabled,
      actionable: raw.actionable,
      decisionScopeId: scope.scopeId,
      inDecisionScope: raw.inDecisionScope,
      inclusionStatus,
      inclusionOrExclusionReason: reason,
      reasonDetail,
      duplicateOfCandidateId,
    });
  });

  return {
    candidates,
    eligibleChoiceCount,
    excludedCandidateCount,
    outOfScopeCandidateCount,
  };
}

export interface CollectDecisionPointParams {
  page: Page;
  stepNumber: number;
  stepId: string;
  pageId: string;
  targetSelector: string;
  scope: DecisionScopeDescriptor;
  viewport: JourneyViewport;
  stateFingerprint: string | null;
}

export async function collectDecisionPointEvidence(
  params: CollectDecisionPointParams,
): Promise<DecisionPointEvidence> {
  const { page, stepNumber, stepId, pageId, targetSelector, scope, viewport, stateFingerprint } =
    params;
  const decisionPointId = `dp_${randomUUID()}`;
  const capturedAt = new Date().toISOString();

  let actualUrl: string | null = null;
  let actualPathname: string | null = null;
  try {
    actualUrl = page.url();
    actualPathname = new URL(actualUrl).pathname;
  } catch {
    actualUrl = null;
    actualPathname = null;
  }

  try {
    const inspection = await page.evaluate(
      ({ containerSelector, targetSel, maxOutOfScope }) => {
        function isElementVisible(el: Element): boolean {
          let curr: Element | null = el;
          while (curr) {
            if (curr.hasAttribute('hidden')) return false;
            if ((curr.getAttribute('aria-hidden') ?? '').toLowerCase() === 'true') return false;
            const style = window.getComputedStyle(curr);
            if (
              style.display === 'none' ||
              style.visibility === 'hidden' ||
              style.visibility === 'collapse' ||
              Number(style.opacity) === 0
            ) {
              return false;
            }
            curr = curr.parentElement;
          }
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        }

        function isElementEnabled(el: Element): boolean {
          if (el.hasAttribute('disabled')) return false;
          if ((el.getAttribute('aria-disabled') ?? '').toLowerCase() === 'true') return false;
          if ('disabled' in el && Boolean((el as HTMLButtonElement).disabled)) return false;
          if (el.closest('fieldset[disabled]')) return false;
          return true;
        }

        function getSemanticRole(el: Element): string {
          const explicit = el.getAttribute('role');
          if (explicit && explicit.trim()) return explicit.trim().toLowerCase();
          const tag = el.tagName.toLowerCase();
          if (tag === 'a') return el.hasAttribute('href') ? 'link' : 'generic';
          if (tag === 'button') return 'button';
          if (tag === 'select') return 'combobox';
          if (tag === 'textarea') return 'textarea';
          if (tag === 'input') {
            const type = (el.getAttribute('type') ?? 'text').toLowerCase();
            if (type === 'button' || type === 'submit' || type === 'reset') return 'button';
            if (type === 'number') return 'spinbutton';
            if (type === 'search') return 'searchbox';
            if (type === 'checkbox') return 'checkbox';
            if (type === 'radio') return 'radio';
            return 'textbox';
          }
          return tag;
        }

        function getAccessibleName(el: Element): string {
          const ariaLabel = el.getAttribute('aria-label');
          if (ariaLabel && ariaLabel.trim()) return ariaLabel.replace(/\s+/g, ' ').trim();
          const labelledBy = el.getAttribute('aria-labelledby');
          if (labelledBy) {
            const parts = labelledBy
              .split(/\s+/)
              .map((id) => document.getElementById(id)?.textContent ?? '')
              .map((t) => t.replace(/\s+/g, ' ').trim())
              .filter(Boolean);
            if (parts.length > 0) return parts.join(' ');
          }
          const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
          if (text) return text;
          const title = el.getAttribute('title');
          if (title && title.trim()) return title.replace(/\s+/g, ' ').trim();
          if (el instanceof HTMLInputElement && el.value) return el.value.trim();
          return '';
        }

        function getSelector(el: Element): string {
          if (el.id) return `#${el.id}`;
          const parts: string[] = [];
          let curr: Element | null = el;
          while (curr && curr !== document.body && parts.length < 4) {
            let part = curr.tagName.toLowerCase();
            const parentEl: Element | null = curr.parentElement;
            if (parentEl) {
              const currTag = curr.tagName;
              const siblings = Array.from(parentEl.children).filter(
                (child: Element) => child.tagName === currTag,
              );
              if (siblings.length > 1) {
                part += `:nth-of-type(${siblings.indexOf(curr) + 1})`;
              }
            }
            parts.unshift(part);
            if (curr.id) break;
            curr = parentEl;
          }
          return parts.join(' > ');
        }

        function isActionable(el: Element, role: string): boolean {
          const style = window.getComputedStyle(el);
          if (style.pointerEvents === 'none') return false;
          const tag = el.tagName.toLowerCase();
          if (tag === 'a') {
            const rawHref = (el.getAttribute('href') ?? '').trim();
            if (!rawHref && role !== 'button') return false;
            if (rawHref === '#' || rawHref.toLowerCase().startsWith('javascript:')) return false;
          }
          return true;
        }

        function extractRaw(el: Element, inDecisionScope: boolean) {
          const rect = el.getBoundingClientRect();
          const role = getSemanticRole(el);
          const tag = el.tagName.toLowerCase();
          const rawHref = tag === 'a' ? (el.getAttribute('href') ?? '').trim() || null : null;
          const formAction =
            tag === 'button' || tag === 'input'
              ? (el.getAttribute('data-action') ??
                  el.getAttribute('formaction') ??
                  el.getAttribute('name') ??
                  el.getAttribute('type') ??
                  null)
              : null;
          const inViewport =
            rect.width > 0 &&
            rect.height > 0 &&
            rect.bottom > 0 &&
            rect.right > 0 &&
            rect.top < window.innerHeight &&
            rect.left < window.innerWidth;

          return {
            selector: getSelector(el),
            tagName: tag,
            elementId: el.id || null,
            accessibleName: getAccessibleName(el),
            semanticRole: role,
            href: rawHref,
            actionKey: formAction,
            boundingBox: {
              x: rect.x,
              y: rect.y,
              width: rect.width,
              height: rect.height,
            },
            inViewport,
            visible: isElementVisible(el),
            enabled: isElementEnabled(el),
            actionable: isActionable(el, role),
            inDecisionScope,
          };
        }

        const containers = Array.from(document.querySelectorAll(containerSelector));
        const matchCount = containers.length;
        const container = matchCount === 1 ? containers[0] : null;
        const containerVisible = container ? isElementVisible(container) : false;

        const targetMatches = Array.from(document.querySelectorAll(targetSel));
        const targetOutsideContainer =
          container !== null &&
          targetMatches.length === 1 &&
          !container.contains(targetMatches[0]);

        const inScopeSelector =
          'a, button, input:not([type="hidden"]), select, textarea, [role="button"], [role="link"]';
        const outOfScopeSelector = 'a, button, [role="button"], [role="link"]';

        const inScopeEls = container ? Array.from(container.querySelectorAll(inScopeSelector)) : [];
        const inScopeSet = new Set(inScopeEls);
        const outOfScopeEls = Array.from(document.querySelectorAll(outOfScopeSelector))
          .filter((el) => !inScopeSet.has(el) && (!container || !container.contains(el)))
          .slice(0, maxOutOfScope);

        return {
          matchCount,
          containerVisible,
          targetOutsideContainer,
          rawCandidates: [
            ...inScopeEls.map((el) => extractRaw(el, true)),
            ...outOfScopeEls.map((el) => extractRaw(el, false)),
          ],
        };
      },
      {
        containerSelector: scope.containerSelector,
        targetSel: targetSelector,
        maxOutOfScope: MAX_OUT_OF_SCOPE_CANDIDATES,
      },
    );

    const scopeResolved = inspection.matchCount === 1 && !inspection.targetOutsideContainer;
    const scopeResolution: DecisionScopeResolution = {
      ...scope,
      resolved: scopeResolved,
      matchCount: inspection.matchCount,
      visible: inspection.containerVisible,
    };

    const { candidates, eligibleChoiceCount, excludedCandidateCount, outOfScopeCandidateCount } =
      classifyDecisionCandidates(inspection.rawCandidates, scopeResolution, pageId, decisionPointId);

    let notEvaluatedReason: DecisionPointNotEvaluatedReason | null = null;
    if (inspection.matchCount === 0) {
      notEvaluatedReason = {
        code: 'decision_scope_missing',
        detail: `Declared decision scope selector "${scope.containerSelector}" matched 0 elements.`,
      };
    } else if (inspection.matchCount > 1) {
      notEvaluatedReason = {
        code: 'decision_scope_ambiguous',
        detail: `Declared decision scope selector "${scope.containerSelector}" matched ${inspection.matchCount} elements (must be unique).`,
      };
    } else if (inspection.targetOutsideContainer) {
      notEvaluatedReason = {
        code: 'decision_scope_ambiguous',
        detail: `Target control "${targetSelector}" is outside the declared decision scope "${scope.containerSelector}".`,
      };
    } else if (!inspection.containerVisible) {
      notEvaluatedReason = {
        code: 'decision_scope_hidden',
        detail: `Declared decision scope "${scope.containerSelector}" is not visible.`,
      };
    } else if (eligibleChoiceCount === 0) {
      notEvaluatedReason = {
        code: 'zero_eligible_choices',
        detail: `Zero distinct eligible choices remained in "${scope.containerSelector}" after exclusions; not treated as a low-complexity success.`,
      };
    }

    if (notEvaluatedReason) {
      return DecisionPointEvidenceSchema.parse({
        decisionPointId,
        metricId: DECISION_COMPLEXITY_METRIC_ID,
        metricVersion: DECISION_COMPLEXITY_METRIC_VERSION,
        stepNumber,
        stepId,
        pageId,
        actualUrl,
        actualPathname,
        viewport,
        stateFingerprint,
        capturedAt,
        scope: scopeResolution,
        status: 'not_evaluated',
        notEvaluatedReason,
        eligibleChoiceCount: scopeResolved && inspection.containerVisible ? eligibleChoiceCount : null,
        excludedCandidateCount,
        outOfScopeCandidateCount,
        decisionComplexityIndex: null,
        formula: 'D = log2(n + 1)',
        candidates,
      });
    }

    const index = computeHickProxyIndex(eligibleChoiceCount)!;
    return DecisionPointEvidenceSchema.parse({
      decisionPointId,
      metricId: DECISION_COMPLEXITY_METRIC_ID,
      metricVersion: DECISION_COMPLEXITY_METRIC_VERSION,
      stepNumber,
      stepId,
      pageId,
      actualUrl,
      actualPathname,
      viewport,
      stateFingerprint,
      capturedAt,
      scope: scopeResolution,
      status: 'observed',
      notEvaluatedReason: null,
      eligibleChoiceCount,
      excludedCandidateCount,
      outOfScopeCandidateCount,
      decisionComplexityIndex: index,
      formula: 'D = log2(n + 1)',
      candidates,
    });
  } catch {
    return DecisionPointEvidenceSchema.parse({
      decisionPointId,
      metricId: DECISION_COMPLEXITY_METRIC_ID,
      metricVersion: DECISION_COMPLEXITY_METRIC_VERSION,
      stepNumber,
      stepId,
      pageId,
      actualUrl,
      actualPathname,
      viewport,
      stateFingerprint,
      capturedAt,
      scope: {
        ...scope,
        resolved: false,
        matchCount: 0,
        visible: false,
      },
      status: 'not_evaluated',
      notEvaluatedReason: {
        code: 'decision_evidence_missing',
        detail: 'Could not inspect live DOM for pre-action decision-point evidence.',
      },
      eligibleChoiceCount: null,
      excludedCandidateCount: 0,
      outOfScopeCandidateCount: 0,
      decisionComplexityIndex: null,
      formula: 'D = log2(n + 1)',
      candidates: [],
    });
  }
}

export function evaluateViewportDecisionComplexity(
  stepTraces: JourneyStepTraceRecord[],
  plannedDecisionPoints: number,
): DecisionComplexityEvaluation {
  const perStep: DecisionComplexityPerStepSummary[] = [];
  let collected = 0;
  let evaluated = 0;
  let notEvaluated = 0;
  let peak: DecisionComplexityEvaluation['observed']['peakDecisionComplexity'] = null;

  for (const step of stepTraces) {
    const dp = step.decisionPoint;
    if (!dp) {
      notEvaluated++;
      perStep.push({
        stepNumber: step.stepNumber,
        stepId: step.stepId,
        decisionPointId: null,
        scopeId: null,
        status: 'not_evaluated',
        eligibleChoiceCount: null,
        decisionComplexityIndex: null,
        excludedCandidateCount: null,
        outOfScopeCandidateCount: null,
        notEvaluatedReason: {
          code: 'decision_evidence_missing',
          detail: 'Decision-point evidence was not collected for this step.',
        },
      });
      continue;
    }

    collected++;
    if (dp.status === 'observed' && dp.decisionComplexityIndex !== null && dp.eligibleChoiceCount !== null) {
      evaluated++;
      if (
        !peak ||
        dp.decisionComplexityIndex > peak.decisionComplexityIndex ||
        (dp.decisionComplexityIndex === peak.decisionComplexityIndex &&
          dp.stepNumber < peak.stepNumber)
      ) {
        peak = {
          stepNumber: dp.stepNumber,
          stepId: dp.stepId,
          decisionPointId: dp.decisionPointId,
          eligibleChoiceCount: dp.eligibleChoiceCount,
          decisionComplexityIndex: dp.decisionComplexityIndex,
        };
      }
    } else {
      notEvaluated++;
    }

    perStep.push({
      stepNumber: dp.stepNumber,
      stepId: dp.stepId,
      decisionPointId: dp.decisionPointId,
      scopeId: dp.scope.scopeId,
      status: dp.status,
      eligibleChoiceCount: dp.eligibleChoiceCount,
      decisionComplexityIndex: dp.decisionComplexityIndex,
      excludedCandidateCount: dp.excludedCandidateCount,
      outOfScopeCandidateCount: dp.outOfScopeCandidateCount,
      notEvaluatedReason: dp.notEvaluatedReason,
    });
  }

  const denominator = Math.max(plannedDecisionPoints, perStep.length);
  const coverageRatio = denominator === 0 ? 0 : Number((evaluated / denominator).toFixed(4));
  const summary = peak
    ? `Observed peak Hick-inspired proxy D=${peak.decisionComplexityIndex.toFixed(4)} (${peak.eligibleChoiceCount} eligible choices) at step ${peak.stepNumber} (${peak.stepId}); coverage ${evaluated}/${denominator}.`
    : `No decision points could be evaluated (coverage ${evaluated}/${denominator}).`;

  return {
    metricId: DECISION_COMPLEXITY_METRIC_ID,
    metricVersion: DECISION_COMPLEXITY_METRIC_VERSION,
    availability: 'collected',
    formula: 'D = log2(n + 1)',
    reference: {
      citation: HICK_1952_CITATION,
      doi: HICK_1952_DOI,
    },
    methodology: {
      isOperationalProxy: true,
      isMeasuredHumanReactionTime: false,
      isMeasuredCognitiveLoad: false,
      isValidatedUniversalUsabilityScore: false,
      hasPassFailThreshold: false,
      includedInLegacy36MetricPassRate: false,
      reconstructedFromScreenshots: false,
    },
    observed: {
      coverage: {
        plannedDecisionPoints: denominator,
        collectedDecisionPoints: collected,
        evaluatedDecisionPoints: evaluated,
        notEvaluatedDecisionPoints: Math.max(0, denominator - evaluated),
        coverageRatio,
      },
      peakDecisionComplexity: peak,
      perStep,
    },
    interpretation: {
      isMeasuredFact: false,
      hasPolicyOrPassFailForce: false,
      summary,
      notes: [
        'D = log2(n + 1) is an operational structural proxy inspired by Hick (1952), not measured human reaction time or cognitive load.',
        'No pass/fail thresholds or reaction-time coefficients are applied; designer review interprets whether the observed alternatives fit the page goal.',
        'Excluded from the legacy 36-metric audit pass rate.',
      ],
    },
  };
}

export function buildHistoricalM1DecisionComplexity(
  stepTraces: JourneyStepTraceRecord[],
): DecisionComplexityEvaluation {
  const planned = stepTraces.length;
  return {
    metricId: DECISION_COMPLEXITY_METRIC_ID,
    metricVersion: DECISION_COMPLEXITY_METRIC_VERSION,
    availability: 'historical_m1_not_collected',
    formula: 'D = log2(n + 1)',
    reference: {
      citation: HICK_1952_CITATION,
      doi: HICK_1952_DOI,
    },
    methodology: {
      isOperationalProxy: true,
      isMeasuredHumanReactionTime: false,
      isMeasuredCognitiveLoad: false,
      isValidatedUniversalUsabilityScore: false,
      hasPassFailThreshold: false,
      includedInLegacy36MetricPassRate: false,
      reconstructedFromScreenshots: false,
    },
    observed: {
      coverage: {
        plannedDecisionPoints: planned,
        collectedDecisionPoints: 0,
        evaluatedDecisionPoints: 0,
        notEvaluatedDecisionPoints: planned,
        coverageRatio: 0,
      },
      peakDecisionComplexity: null,
      perStep: stepTraces.map((step) => ({
        stepNumber: step.stepNumber,
        stepId: step.stepId,
        decisionPointId: null,
        scopeId: null,
        status: 'not_evaluated',
        eligibleChoiceCount: null,
        decisionComplexityIndex: null,
        excludedCandidateCount: null,
        outOfScopeCandidateCount: null,
        notEvaluatedReason: {
          code: 'historical_m1_receipt',
          detail:
            'Historical M1 receipt (proofui.user-journey/1.0.0) predates M2 decision-point collection; evidence is not reconstructed from screenshots.',
        },
      })),
    },
    interpretation: {
      isMeasuredFact: false,
      hasPolicyOrPassFailForce: false,
      summary:
        'Historical M1 receipt preserved unchanged without decision-point evidence; re-run with M2 runner to collect fresh observations.',
      notes: [
        'Historical M1 receipts are never modified and screenshots are never used to reconstruct decision-point counts.',
      ],
    },
  };
}
