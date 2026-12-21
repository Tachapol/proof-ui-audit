import { z } from 'zod';
import { PageNodeIdSchema, ProjectIdSchema, RevisionIdSchema, Sha256HexSchema, StateNodeIdSchema } from '../ids';

export const contractVersion = 'proofui.cta-intent/1.0.0' as const;
export const extractorVersion = 'cta-dom/1.0.2';
export const defaultScreenshotLimit = 5_000_000;
export const viewports = [
  { width: 1280, height: 800, deviceScaleFactor: 1 },
  { width: 320, height: 640, deviceScaleFactor: 1 },
] as const;
export const ViewportSchema = z.union([
  z.object({ width: z.literal(1280), height: z.literal(800), deviceScaleFactor: z.literal(1) }),
  z.object({ width: z.literal(320), height: z.literal(640), deviceScaleFactor: z.literal(1) }),
]);
export type CaptureViewport = z.infer<typeof ViewportSchema>;
const id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`));
export const SetIdSchema = id('set');
const CaptureIdSchema = id('cap');
const ArtifactIdSchema = id('art');
export const ScopeSchema = z.object({ projectId: ProjectIdSchema, revisionId: RevisionIdSchema });
const text = z.string().min(1);
const positive = z.number().int().positive();
export const stateId = 'state_cart_default_v1';
export const StateDefinitionSchema = z.object({
  seed: z.literal('default'),
  fixtureVersion: z.literal('1.0.0'),
  items: z.tuple([z.object({ sku: z.literal('lc-mug-01'), glaze: z.literal('Ochre Ash'), quantity: z.literal(1) })]),
  promoCode: z.literal(''), shippingMethod: z.literal('standard'),
  lastOrderId: z.null(), interaction: z.literal('resting'),
});
export const stateDefinition = StateDefinitionSchema.parse({
  seed: 'default', fixtureVersion: '1.0.0', items: [{ sku: 'lc-mug-01', glaze: 'Ochre Ash', quantity: 1 }],
  promoCode: '', shippingMethod: 'standard', lastOrderId: null, interaction: 'resting',
});
export const ReasonSchema = z.object({
  code: z.enum([
    'ambiguous_primary_cta', 'element_unavailable', 'unsupported_background', 'state_unverified',
    'capture_unstable', 'screenshot_missing', 'screenshot_size_limit_exceeded',
    'artifact_integrity_mismatch', 'capture_identity_mismatch', 'capture_failed',
  ]), detail: text,
});
export type CaptureReason = z.infer<typeof ReasonSchema>;
export const ElementSchema = z.object({
  key: text, selector: text, accessibleName: text,
  bounds: z.object({ x: z.number().finite(), y: z.number().finite(), width: z.number().finite().positive(), height: z.number().finite().positive() }),
});
export const ClassificationSchema = z.object({
  cohort: text, method: z.literal('semantic_context'), version: z.literal(1),
  browserRole: z.enum(['link', 'button']),
  workflowAction: z.enum(['navigate', 'submit', 'button_action']), basis: text,
}).refine(c => (c.browserRole === 'link') === (c.workflowAction === 'navigate'), 'CTA role and action disagree.');
export const ColorSchema = z.object({
  property: z.literal('background-color'), computed: text,
  normalized: z.string().regex(/^#[0-9A-F]{6}$/).nullable(),
});
export const ArtifactSchema = z.object({
  id: ArtifactIdSchema, captureId: CaptureIdSchema, mimeType: z.literal('image/png'),
  sha256: Sha256HexSchema, byteLength: positive, width: positive, height: positive,
});
export const SlotSchema = z.object({
  pageId: PageNodeIdSchema, route: text, filename: z.string().regex(/^[a-z-]+\.html$/),
  sourceContentSha256: Sha256HexSchema, viewport: ViewportSchema,
});
export const ObservationSchema = ScopeSchema.extend({
  contractVersion: z.literal(contractVersion),
  captureSetId: SetIdSchema, captureId: CaptureIdSchema,
  observationId: z.string().regex(/^obs_[a-f0-9]{64}$/),
  pageId: PageNodeIdSchema, route: text, url: z.string().url().nullable(),
  stateId: StateNodeIdSchema.and(z.literal(stateId)), stateDefinition: StateDefinitionSchema,
  stateFingerprint: Sha256HexSchema.nullable(),
  renderMode: z.literal('frozen_original_http'),
  sourceContentSha256: Sha256HexSchema, bundleSha256: Sha256HexSchema,
  viewport: ViewportSchema,
  renderEnvironment: z.object({
    browser: z.literal('chromium'), version: text, colorScheme: z.literal('light'), reducedMotion: z.literal('reduce'),
  }).nullable(),
  capturedAt: z.string().datetime(),
  provenance: z.object({
    sourceKind: z.literal('observed'), method: z.literal('deterministic_dom'),
    producerVersion: z.enum(['cta-dom/1.0.0', 'cta-dom/1.0.1', extractorVersion]),
  }),
  ctaRole: z.literal('primary_cta').nullable(),
  element: ElementSchema.nullable(), classification: ClassificationSchema.nullable(),
  color: ColorSchema.nullable(), artifact: ArtifactSchema.nullable(),
  evaluationStatus: z.enum(['verified', 'needs_review', 'not_evaluated']),
  reason: ReasonSchema.nullable(),
  durationMs: z.number().nonnegative(),
}).superRefine((o, ctx) => {
  const verified = o.evaluationStatus === 'verified';
  if (verified
    ? o.reason || !o.url || !o.stateFingerprint || !o.renderEnvironment || !o.ctaRole ||
      !o.element || !o.classification || !o.color?.normalized || !o.artifact
    : !o.reason || o.artifact) {
    ctx.addIssue({ code: 'custom', message: 'Observation completeness does not match evaluation status.' });
  }
  if (o.artifact && (o.artifact.captureId !== o.captureId ||
      o.artifact.width !== o.viewport.width || o.artifact.height !== o.viewport.height)) {
    ctx.addIssue({ code: 'custom', message: 'Artifact capture or viewport mismatch.' });
  }
});
export type Observation = z.infer<typeof ObservationSchema>;
export type Slot = z.infer<typeof SlotSchema>;

export const CaptureSetSchema = ScopeSchema.extend({
  contractVersion: z.literal(contractVersion), captureSetId: SetIdSchema,
  bundleSha256: Sha256HexSchema, stateId: z.literal(stateId), renderMode: z.literal('frozen_original_http'),
  screenshotLimitBytes: positive,
  slots: z.array(SlotSchema).min(1).max(10),
  observations: z.array(ObservationSchema).min(1).max(10),
  timings: z.object({
    fixtureVerificationMs: z.number().nonnegative(),
    chromiumLaunchMs: z.number().nonnegative(),
    chromiumLaunches: z.number().int().min(0).max(1),
    sessionMs: z.number().nonnegative(),
    attemptedSlots: z.number().int().min(0).max(10),
    blockedRequests: z.number().int().nonnegative(),
  }),
});
export type CaptureSet = z.infer<typeof CaptureSetSchema>;
export const slotKey = (slot: Pick<Slot, 'pageId' | 'viewport'>) =>
  `${slot.pageId}:${slot.viewport.width}x${slot.viewport.height}`;
