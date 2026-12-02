import { GoogleGenerativeAI } from '@google/generative-ai';
import { z } from 'zod';
import { runFullChecklistAudit } from './dom-evaluators';
import { runVlmGoalJudge, runVlmJudge } from './vlm-judge';
import type { AuditContextInput, ChecklistSummary, IterationSnapshot } from './types';

export interface FocusMetricHint {
  id: string;
  title: string;
  priority?: string;
  measuredSummary?: string;
  recommendation?: string;
  samples?: string[];
}

const FreeformRedesignOutputSchema = z.object({
  summary: z.string().min(1).max(500),
  critique: z.array(z.string().min(1).max(300)).min(1).max(12),
  html: z.string().min(50),
});

function extractJsonObject(raw: string): unknown {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : raw).trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

function buildFreeformPrompt(
  html: string,
  context?: AuditContextInput,
  focusMetrics?: FocusMetricHint[]
): string {
  const contextLines = [
    context?.productGoal ? `- Product Goal: ${context.productGoal}` : '',
    context?.targetAudience ? `- Target Audience: ${context.targetAudience}` : '',
    context?.theme ? `- Brand / Theme Colors: ${context.theme}` : '',
    context?.customPrompt ? `- Additional Guidelines: ${context.customPrompt}` : '',
  ].filter(Boolean);

  const focusLines = (focusMetrics || []).map(
    (m, i) =>
      `${i + 1}. [${m.priority || 'P1'}] ${m.title} (${m.id})${m.measuredSummary ? ` — ${m.measuredSummary}` : ''}${m.recommendation ? ` | Fix: ${m.recommendation}` : ''}`
  );

  return [
    'You are a Principal Product Designer & Frontend Architect.',
    'Review the attached desktop (1280x800) and mobile (320x640) screenshots along with the source HTML below.',
    'Independently identify UX, UI, visual hierarchy, spacing, responsive layout, and accessibility issues, AND make sure every prioritized metric below is fixed cleanly, then generate an improved self-contained HTML document.',
    '',
    contextLines.length ? 'PRODUCT CONTEXT:\n' + contextLines.join('\n') : '',
    focusLines.length
      ? 'MANDATORY PRIORITY METRICS (from Designer Choose Metrics):\n' + focusLines.join('\n')
      : '',
    '',
    'RULES:',
    '1. Preserve all real copy, links, navigation items, forms, images, and brand identity — do NOT delete real content or replace it with placeholders.',
    '2. Elevate visual polish: clean spacing rhythm, clear visual hierarchy, strong contrast (>= 4.5:1 text, >= 3:1 UI borders/icons), visible :focus-visible rings, >= 44px touch targets, and clean responsive reflow at 320px without horizontal overflow.',
    '3. Prevent overlaps: NEVER use fixed `height` on cards, price blocks, or containers that hold buttons/text; use `height: auto`, `min-height`, `flex-direction: column`, and `gap` so >= 44px buttons never overlap adjacent text.',
    '4. Header & tab bars: keep action buttons in the same row visually aligned (`white-space: nowrap` + `flex-wrap: wrap` with `gap`) so one button does not wrap taller than siblings, and wrap/fit tab bars on mobile without horizontal scrollbars.',
    '5. Clean link styling: keep `nav`, `footer`, and list/card links (`li a`, button-like links) clean with `text-decoration: none` and a distinct link color (different from surrounding text so `link-distinguishability` passes cleanly); reserve default `text-decoration: underline` for inline links inside prose paragraphs (`p a`) or `:hover`/`:focus-visible`.',
    '6. Keep all styles inside the HTML (<style> in <head>) so it renders standalone, and keep CSS concise without redundant comments.',
    '',
    'Return ONLY valid JSON with these exact keys:',
    '{',
    '  "summary": "1-2 sentence overview of what you improved",',
    '  "critique": ["concise issue 1 found & fixed", "concise issue 2 found & fixed"],',
    '  "html": "<!DOCTYPE html>..."',
    '}',
    '',
    'SOURCE HTML:',
    html.slice(0, 40000),
  ]
    .filter(Boolean)
    .join('\n');
}

function buildPolishPrompt(
  html: string,
  remainingFails: FocusMetricHint[],
  context?: AuditContextInput,
  goalMissingPoints: string[] = []
): string {
  const contextLines = [
    context?.productGoal ? `- Product Goal: ${context.productGoal}` : '',
    context?.customPrompt ? `- Optimization Goal: ${context.customPrompt}` : '',
    context?.theme ? `- Brand / Theme Colors: ${context.theme}` : '',
  ].filter(Boolean);

  const failLines = remainingFails.map(
    (m, i) =>
      `${i + 1}. [${m.priority || 'P1'}] ${m.title} (${m.id}): ${m.measuredSummary || 'Still failing'}${m.samples?.length ? ` | Samples: ${m.samples.slice(0, 3).join('; ')}` : ''}${m.recommendation ? ` | Fix: ${m.recommendation}` : ''}`
  );

  return [
    'You are doing a 1-pass targeted polish on an already redesigned HTML page.',
    'Keep the existing visual design, layout, spacing, and all content from the HTML below intact, and address ONLY the remaining issues and missing goal points listed below.',
    '',
    contextLines.length ? 'PRODUCT CONTEXT:\n' + contextLines.join('\n') : '',
    failLines.length ? 'REMAINING FAILING METRICS TO FIX:\n' + failLines.join('\n') : '',
    goalMissingPoints.length
      ? 'MISSING GOAL REQUIREMENTS TO ADDRESS:\n' + goalMissingPoints.map((g, i) => `${i + 1}. ${g}`).join('\n')
      : '',
    '',
    'Return ONLY valid JSON with these exact keys:',
    '{',
    '  "summary": "1-sentence summary of the targeted fixes applied",',
    '  "critique": ["fixed metric 1...", "fixed metric 2..."],',
    '  "html": "<!DOCTYPE html>..."',
    '}',
    '',
    'CURRENT REDESIGNED HTML:',
    html.slice(0, 40000),
  ]
    .filter(Boolean)
    .join('\n');
}

async function invokeVisionJsonModel<T extends z.ZodTypeAny>(
  schema: T,
  prompt: string,
  desktopBase64?: string,
  mobileBase64?: string
): Promise<{
  parsed: z.infer<T>;
  provider: 'gemini-vision' | 'openai-vision';
} | { error: string }> {
  const errors: string[] = [];

  const cpeKey = (process.env.LLM_API_KEY || process.env.CPE_API_KEY)?.trim();
  const cpeBase =
    (process.env.LLM_BASE_URL || process.env.LLM_API_BASE_URL || process.env.CPE_API_BASE_URL)?.trim() ||
    'https://gateway.ai.cpe.kmutt.ac.th/v1';
  const primaryModel =
    (process.env.VLM_MODEL || process.env.CPE_MODEL || process.env.LLM_MODEL)?.trim() || 'gpt-6-luna';

  if (cpeKey && cpeBase) {
    const endpoint = cpeBase.endsWith('/chat/completions')
      ? cpeBase
      : `${cpeBase.replace(/\/$/, '')}/chat/completions`;
    const candidates = primaryModel === 'qwen3.8-27b' ? [primaryModel] : [primaryModel, 'qwen3.8-27b'];

    for (const modelId of candidates) {
      try {
        const includeImages = modelId !== 'qwen3.8-27b';
        const contentParts: Array<
          { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
        > = [{ type: 'text', text: prompt }];
        if (includeImages && desktopBase64) {
          contentParts.push({
            type: 'image_url',
            image_url: { url: `data:image/jpeg;base64,${desktopBase64}` },
          });
        }
        if (includeImages && mobileBase64) {
          contentParts.push({
            type: 'image_url',
            image_url: { url: `data:image/jpeg;base64,${mobileBase64}` },
          });
        }

        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cpeKey}`,
          },
          body: JSON.stringify({
            model: modelId,
            temperature: 0.2,
            max_tokens: 16384,
            messages: [{ role: 'user', content: contentParts }],
          }),
          signal: AbortSignal.timeout(110_000),
        });

        if (response.ok) {
          const json = await response.json();
          const rawText = json?.choices?.[0]?.message?.content;
          if (typeof rawText === 'string') {
            const parsed = schema.safeParse(extractJsonObject(rawText));
            if (parsed.success) {
              return { parsed: parsed.data, provider: 'openai-vision' };
            }
            errors.push(`${modelId}: invalid JSON (${parsed.error.issues[0]?.message || 'schema mismatch'})`);
          } else {
            errors.push(`${modelId}: empty message content`);
          }
        } else {
          errors.push(`${modelId}: HTTP ${response.status}`);
        }
      } catch (err) {
        errors.push(`${modelId}: ${err instanceof Error ? err.message : 'request failed'}`);
      }
    }
  }

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    try {
      const genAI = new GoogleGenerativeAI(geminiKey);
      const modelName = process.env.GEMINI_VLM_MODEL?.trim() || 'gemini-2.5-flash';
      const model = genAI.getGenerativeModel({ model: modelName });
      const parts: Array<
        { text: string } | { inlineData: { mimeType: string; data: string } }
      > = [{ text: prompt }];
      if (desktopBase64) {
        parts.push({ inlineData: { mimeType: 'image/jpeg', data: desktopBase64 } });
      }
      if (mobileBase64) {
        parts.push({ inlineData: { mimeType: 'image/jpeg', data: mobileBase64 } });
      }
      const res = await model.generateContent({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
          maxOutputTokens: 24576,
        },
      });
      const parsed = schema.safeParse(extractJsonObject(res.response.text()));
      if (parsed.success) {
        return { parsed: parsed.data, provider: 'gemini-vision' };
      }
      errors.push(`gemini: invalid JSON (${parsed.error.issues[0]?.message || 'schema mismatch'})`);
    } catch (err) {
      errors.push(`gemini: ${err instanceof Error ? err.message : 'request failed'}`);
    }
  }

  return {
    error:
      errors.length > 0
        ? errors.join(' | ')
        : 'No AI provider configured (set LLM_API_KEY / CPE_API_KEY or GEMINI_API_KEY).',
  };
}

async function invokeFreeformModel(
  prompt: string,
  desktopBase64?: string,
  mobileBase64?: string
): Promise<{
  parsed: z.infer<typeof FreeformRedesignOutputSchema>;
  provider: 'gemini-vision' | 'openai-vision';
} | { error: string }> {
  return invokeVisionJsonModel(FreeformRedesignOutputSchema, prompt, desktopBase64, mobileBase64);
}

function buildSnapshotFromEval(params: {
  iteration: number;
  label: string;
  html: string;
  evalSummary: ChecklistSummary;
  baselineSummary: ChecklistSummary;
  provider: 'gemini-vision' | 'openai-vision';
  summaryText: string;
  critique: string[];
}): IterationSnapshot {
  const baselineFailed = new Set(
    params.baselineSummary.items
      .filter((item) => item.status === 'fail' || item.status === 'needsReview')
      .map((item) => item.id)
  );
  const baselinePassed = new Set(
    params.baselineSummary.items
      .filter((item) => item.status === 'pass')
      .map((item) => item.id)
  );

  const resolvedIds = params.evalSummary.items
    .filter((item) => item.status === 'pass' && baselineFailed.has(item.id))
    .map((item) => item.id);
  const regressedIds = params.evalSummary.items
    .filter((item) => item.status === 'fail' && baselinePassed.has(item.id))
    .map((item) => item.id);
  const deltaFromBaseline = params.evalSummary.totalPassed - params.baselineSummary.totalPassed;

  const notes = [params.summaryText, ...params.critique].join(' • ');

  return {
    iteration: params.iteration,
    label: params.label,
    html: params.html,
    summary: params.evalSummary,
    deltaFromBase: deltaFromBaseline,
    deltaFromBaseline,
    resolvedIds,
    regressedIds,
    fixerMode: params.provider === 'gemini-vision' ? 'gemini-llm' : 'llm-api',
    notes,
    appliedPatch: {
      cssAdditions: [],
      attributePatches: [],
      notes,
    },
    vlmReview: {
      verdict: 'approve',
      guardPassed: true,
      viewportEvaluated: '1280x800',
      critique: params.summaryText,
      provider: params.provider,
    },
  };
}

/**
 * Hybrid AI Critique & Generate Pipeline:
 * 1. Captures Baseline 1280x800 & 320x640 screenshots + 36-metric baseline.
 * 2. Round 1 (AI Redesign): AI independently critiques & generates improved HTML
 *    guided by Product Context + Choose Metrics priority items, then runs 36-metric check.
 * 3. Round 2 (AI Polish, optional): If any fail items remain after Round 1, runs
 *    1 targeted polish pass to fix remaining failures and stops.
 */
export async function runFreeformAiRedesign(input: {
  html: string;
  localOrigin: string;
  context?: AuditContextInput;
  focusMetrics?: FocusMetricHint[];
  maxIterations?: number;
  enablePolishPass?: boolean;
  startIterationNumber?: number;
  onIteration?: (event: {
    baselineSummary: ChecklistSummary;
    snapshot: IterationSnapshot;
    iterationIndex: number;
    bestIterationIndex: number;
  }) => void | Promise<void>;
}): Promise<{
  baselineSummary: ChecklistSummary;
  iterations: IterationSnapshot[];
  bestIterationIndex: number;
  stopReason: 'all_passed' | 'targets_passed' | 'no_improvement' | 'max_iterations';
  critique: string[];
  summaryText: string;
  provider: 'gemini-vision' | 'openai-vision';
}> {
  const maxRounds = Math.max(
    1,
    input.maxIterations ?? (input.enablePolishPass === false ? 1 : 2)
  );

  const baselineEval = await runFullChecklistAudit({
    html: input.html,
    localOrigin: input.localOrigin,
  });

  const prompt = buildFreeformPrompt(input.html, input.context, input.focusMetrics);
  const aiOut = await invokeFreeformModel(
    prompt,
    baselineEval.screenshotBase64,
    baselineEval.mobile320ScreenshotBase64
  );

  if ('error' in aiOut) {
    throw new Error(`AI Critique & Generate failed: ${aiOut.error}`);
  }

  let currentEval = await runFullChecklistAudit({
    html: aiOut.parsed.html,
    localOrigin: input.localOrigin,
  });

  const startIter = input.startIterationNumber ?? 1;
  const round1Snapshot = buildSnapshotFromEval({
    iteration: startIter,
    label: `Iteration ${startIter}`,
    html: aiOut.parsed.html,
    evalSummary: currentEval.summary,
    baselineSummary: baselineEval.summary,
    provider: aiOut.provider,
    summaryText: aiOut.parsed.summary,
    critique: aiOut.parsed.critique,
  });

  const focusIdSet = new Set((input.focusMetrics || []).map((m) => m.id));
  const baselinePassedSet = new Set(
    baselineEval.summary.items
      .filter((item) => item.status === 'pass')
      .map((item) => item.id)
  );

  const round1DesktopOverflowRegressed =
    !baselineEval.desktopOverflowAt1280 && currentEval.desktopOverflowAt1280;
  const round1Safe =
    round1Snapshot.regressedIds.length === 0 &&
    currentEval.navAccessibleAt320 &&
    !round1DesktopOverflowRegressed &&
    round1Snapshot.summary.totalPassed > baselineEval.summary.totalPassed;

  if (round1DesktopOverflowRegressed) {
    round1Snapshot.notes = 'Desktop layout now overflows at 1280px.';
    round1Snapshot.vlmReview = {
      verdict: 'reject',
      guardPassed: false,
      viewportEvaluated: '1280x800',
      critique: 'Desktop layout now overflows at 1280px.',
      provider: aiOut.provider,
    };
  } else {
    const [vlmRes, goalRes] = await Promise.all([
      runVlmJudge({
        beforeScreenshotBase64: baselineEval.screenshotBase64,
        afterScreenshotBase64: currentEval.screenshotBase64,
        viewportEvaluated: '1280x800',
        appliedPatch: round1Snapshot.appliedPatch || { cssAdditions: [], attributePatches: [] },
        changeSummary: round1Snapshot.notes || aiOut.parsed.summary,
        context: input.context,
      }),
      runVlmGoalJudge({
        beforeScreenshotBase64: baselineEval.screenshotBase64,
        afterScreenshotBase64: currentEval.screenshotBase64,
        context: input.context,
      }),
    ]);
    if (vlmRes.verdict !== 'unavailable') {
      round1Snapshot.vlmReview = vlmRes;
    }
    round1Snapshot.goalReview = goalRes;
  }

  let pendingGoalGaps =
    round1Snapshot.goalReview && round1Snapshot.goalReview.goalStatus !== 'met'
      ? round1Snapshot.goalReview.missingPoints
      : [];

  const round1Accepted = round1Safe && round1Snapshot.vlmReview?.verdict !== 'reject';
  const generatedIterations: IterationSnapshot[] = [round1Snapshot];
  let bestSnapshot: IterationSnapshot | null = round1Accepted ? round1Snapshot : null;
  let bestIterationIndex = round1Accepted ? 0 : -1;
  await input.onIteration?.({
    baselineSummary: baselineEval.summary,
    snapshot: round1Snapshot,
    iterationIndex: 0,
    bestIterationIndex,
  });
  let currentHtml = aiOut.parsed.html;
  let stopReason: 'all_passed' | 'targets_passed' | 'no_improvement' | 'max_iterations' =
    round1Accepted && currentEval.summary.totalFailed === 0 ? 'all_passed' : 'max_iterations';

  for (let round = 2; round <= maxRounds; round++) {
    const remainingFails: FocusMetricHint[] = currentEval.summary.items
      .filter((item) => {
        const isSelectedTarget = focusIdSet.has(item.id) && item.status !== 'pass' && item.status !== 'notApplicable';
        const isRegressed = item.status === 'fail' && baselinePassedSet.has(item.id);
        const isFallbackAllFail = focusIdSet.size === 0 && item.status === 'fail';
        return isSelectedTarget || isRegressed || isFallbackAllFail;
      })
      .map((item) => ({
        id: item.id,
        title: item.title,
        priority: item.priority,
        measuredSummary: item.measuredSummary,
        recommendation: item.recommendation,
        samples: item.samples,
      }));

    if (remainingFails.length === 0 && pendingGoalGaps.length === 0) {
      stopReason = currentEval.summary.totalFailed === 0 ? 'all_passed' : 'targets_passed';
      break;
    }

    const polishPrompt = buildPolishPrompt(currentHtml, remainingFails, input.context, pendingGoalGaps);
    const polishOut = await invokeFreeformModel(
      polishPrompt,
      currentEval.screenshotBase64,
      currentEval.mobile320ScreenshotBase64
    );
    if ('error' in polishOut) break;

    const polishEval = await runFullChecklistAudit({
      html: polishOut.parsed.html,
      localOrigin: input.localOrigin,
    });
    const polishSnapshot = buildSnapshotFromEval({
      iteration: startIter + round - 1,
      label: `Iteration ${startIter + round - 1}`,
      html: polishOut.parsed.html,
      evalSummary: polishEval.summary,
      baselineSummary: baselineEval.summary,
      provider: polishOut.provider,
      summaryText: polishOut.parsed.summary,
      critique: polishOut.parsed.critique,
    });

    const polishDesktopOverflowRegressed =
      !baselineEval.desktopOverflowAt1280 && polishEval.desktopOverflowAt1280;
    const polishSafe =
      polishSnapshot.regressedIds.length === 0 &&
      polishEval.navAccessibleAt320 &&
      !polishDesktopOverflowRegressed &&
      polishSnapshot.summary.totalPassed > (bestSnapshot?.summary.totalPassed ?? baselineEval.summary.totalPassed);

    if (polishDesktopOverflowRegressed) {
      polishSnapshot.notes = 'Desktop layout now overflows at 1280px.';
      polishSnapshot.vlmReview = {
        verdict: 'reject',
        guardPassed: false,
        viewportEvaluated: '1280x800',
        critique: 'Desktop layout now overflows at 1280px.',
        provider: polishOut.provider,
      };
      generatedIterations.push(polishSnapshot);
      await input.onIteration?.({
        baselineSummary: baselineEval.summary,
        snapshot: polishSnapshot,
        iterationIndex: generatedIterations.length - 1,
        bestIterationIndex,
      });
      stopReason = 'no_improvement';
      break;
    }

    const [polishVlmRes, polishGoalRes] = await Promise.all([
      runVlmJudge({
        beforeScreenshotBase64: baselineEval.screenshotBase64,
        afterScreenshotBase64: polishEval.screenshotBase64,
        viewportEvaluated: '1280x800',
        appliedPatch: polishSnapshot.appliedPatch || { cssAdditions: [], attributePatches: [] },
        changeSummary: polishSnapshot.notes || polishOut.parsed.summary,
        context: input.context,
      }),
      runVlmGoalJudge({
        beforeScreenshotBase64: baselineEval.screenshotBase64,
        afterScreenshotBase64: polishEval.screenshotBase64,
        context: input.context,
      }),
    ]);
    if (polishVlmRes.verdict !== 'unavailable') {
      polishSnapshot.vlmReview = polishVlmRes;
    }
    polishSnapshot.goalReview = polishGoalRes;
    pendingGoalGaps =
      polishSnapshot.goalReview && polishSnapshot.goalReview.goalStatus !== 'met'
        ? polishSnapshot.goalReview.missingPoints
        : [];

    if (polishVlmRes.verdict === 'reject') {
      generatedIterations.push(polishSnapshot);
      await input.onIteration?.({
        baselineSummary: baselineEval.summary,
        snapshot: polishSnapshot,
        iterationIndex: generatedIterations.length - 1,
        bestIterationIndex,
      });
      stopReason = 'no_improvement';
      break;
    }

    if (!polishSafe) {
      stopReason = 'no_improvement';
      break;
    }

    generatedIterations.push(polishSnapshot);
    bestSnapshot = polishSnapshot;
    bestIterationIndex = generatedIterations.length - 1;
    await input.onIteration?.({
      baselineSummary: baselineEval.summary,
      snapshot: polishSnapshot,
      iterationIndex: generatedIterations.length - 1,
      bestIterationIndex,
    });
    currentHtml = polishOut.parsed.html;
    currentEval = polishEval;

    if (polishSnapshot.summary.totalFailed === 0) {
      stopReason = 'all_passed';
      break;
    }
  }

  return {
    baselineSummary: baselineEval.summary,
    iterations: generatedIterations,
    bestIterationIndex,
    stopReason,
    critique: bestSnapshot?.appliedPatch?.notes ? [bestSnapshot.appliedPatch.notes] : aiOut.parsed.critique,
    summaryText: bestSnapshot?.vlmReview?.critique || aiOut.parsed.summary,
    provider: aiOut.provider,
  };
}
