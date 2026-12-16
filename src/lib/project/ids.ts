import crypto from 'node:crypto';
import { z } from 'zod';
import { PrioritySchema } from '@/lib/schema/ux-issue';

export const PROJECT_SCHEMA_VERSION = '2.0.0' as const;
export const ProjectSchemaVersionSchema = z.literal(PROJECT_SCHEMA_VERSION);

export const Sha256HexSchema = z
  .string()
  .regex(/^[a-f0-9]{64}$/, 'Must be a lowercase 64-character SHA-256 hex digest.');
export type Sha256Hex = z.infer<typeof Sha256HexSchema>;

function makePrefixedIdSchema(prefix: string) {
  return z
    .string()
    .regex(
      new RegExp(`^${prefix}_[a-zA-Z0-9_-]{4,80}$`),
      `ID must start with "${prefix}_" followed by 4-80 URL-safe characters.`
    );
}

export const ProjectIdSchema = makePrefixedIdSchema('prj');
export const RevisionIdSchema = makePrefixedIdSchema('rev');
export const PageNodeIdSchema = makePrefixedIdSchema('page');
export const StateNodeIdSchema = makePrefixedIdSchema('state');
export const TransitionEdgeIdSchema = makePrefixedIdSchema('edge');
export const IntentProfileIdSchema = makePrefixedIdSchema('intent');
export const IntentRuleIdSchema = makePrefixedIdSchema('irule');
export const ComponentClusterIdSchema = makePrefixedIdSchema('comp');
export const FindingIdSchema = makePrefixedIdSchema('fnd');
export const EvidenceIdSchema = makePrefixedIdSchema('evd');
export const JourneyIdSchema = makePrefixedIdSchema('jrn');
export const JourneyEvalIdSchema = makePrefixedIdSchema('jeval');
export const JobIdSchema = makePrefixedIdSchema('job');
export const TelemetryIdSchema = makePrefixedIdSchema('tel');
export const ExceptionIdSchema = makePrefixedIdSchema('exc');

export type ProjectId = z.infer<typeof ProjectIdSchema>;
export type RevisionId = z.infer<typeof RevisionIdSchema>;
export type PageNodeId = z.infer<typeof PageNodeIdSchema>;
export type StateNodeId = z.infer<typeof StateNodeIdSchema>;
export type TransitionEdgeId = z.infer<typeof TransitionEdgeIdSchema>;
export type IntentProfileId = z.infer<typeof IntentProfileIdSchema>;
export type IntentRuleId = z.infer<typeof IntentRuleIdSchema>;
export type ComponentClusterId = z.infer<typeof ComponentClusterIdSchema>;
export type FindingId = z.infer<typeof FindingIdSchema>;
export type EvidenceId = z.infer<typeof EvidenceIdSchema>;
export type JourneyId = z.infer<typeof JourneyIdSchema>;
export type JourneyEvalId = z.infer<typeof JourneyEvalIdSchema>;
export type JobId = z.infer<typeof JobIdSchema>;
export type TelemetryId = z.infer<typeof TelemetryIdSchema>;
export type ExceptionId = z.infer<typeof ExceptionIdSchema>;

export function createDeterministicId(prefix: string, seed: string): string {
  const digest = crypto.createHash('sha256').update(seed, 'utf8').digest('hex').slice(0, 12);
  return `${prefix}_${digest}`;
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) {
        out[key] = canonicalizeValue(v);
      }
    }
    return out;
  }
  return value;
}

export interface CacheKeyInput {
  projectId: string;
  revisionId: string;
  contentHash: string;
  dependencyHashes?: Record<string, string>;
  routeOrPageId: string;
  stateId?: string;
  viewportKey: string;
  browserEnvironment: string;
  intentProfileVersion?: number;
  metricImplementationVersion: string;
  aiSettingsHash?: string;
}

export function computeCacheKeyHash(input: CacheKeyInput): Sha256Hex {
  const normalized = canonicalizeValue({
    projectId: input.projectId,
    revisionId: input.revisionId,
    contentHash: input.contentHash,
    dependencyHashes: input.dependencyHashes || {},
    routeOrPageId: input.routeOrPageId,
    stateId: input.stateId ?? null,
    viewportKey: input.viewportKey,
    browserEnvironment: input.browserEnvironment,
    intentProfileVersion: input.intentProfileVersion ?? null,
    metricImplementationVersion: input.metricImplementationVersion,
    aiSettingsHash: input.aiSettingsHash ?? null,
  });
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(normalized), 'utf8')
    .digest('hex');
}

export const ProjectOwnershipSchema = z.object({
  projectId: ProjectIdSchema,
  revisionId: RevisionIdSchema,
  ownerScope: z.enum(['workspace', 'local_session', 'ci_runner']).default('workspace'),
  workspaceKey: z.string().min(1).optional(),
});
export type ProjectOwnership = z.infer<typeof ProjectOwnershipSchema>;

/**
 * Strictly separates all four evaluation outcomes:
 * - passed: verified against criteria cleanly
 * - failed: verified deficit detected
 * - needs_review: ambiguous / advisory item requiring human designer interpretation
 * - not_evaluated: intentionally skipped, blocked by environment, or not applicable
 */
export const EvaluationStatusSchema = z.enum([
  'passed',
  'failed',
  'needs_review',
  'not_evaluated',
]);
export type EvaluationStatus = z.infer<typeof EvaluationStatusSchema>;

export const ApplicabilitySchema = z.enum([
  'applicable',
  'not_applicable',
  'unknown',
]);
export type Applicability = z.infer<typeof ApplicabilitySchema>;

export const ProvenanceSourceKindSchema = z.enum([
  'observed',
  'inferred',
  'designer_approved',
  'designer_defined',
]);
export type ProvenanceSourceKind = z.infer<typeof ProvenanceSourceKindSchema>;

export const ProvenanceMethodSchema = z.enum([
  'deterministic_dom',
  'playwright_journey',
  'static_html_parse',
  'llm_vlm',
  'designer_input',
  'adapter_import',
]);
export type ProvenanceMethod = z.infer<typeof ProvenanceMethodSchema>;

export const ProvenanceSchema = z.object({
  sourceKind: ProvenanceSourceKindSchema,
  method: ProvenanceMethodSchema,
  confidence: z.number().min(0).max(1),
  producerVersion: z.string().min(1),
  recordedAt: z.string().datetime(),
  model: z.string().min(1).optional(),
  promptVersion: z.string().min(1).optional(),
  reviewer: z.string().min(1).optional(),
});
export type Provenance = z.infer<typeof ProvenanceSchema>;

export const CacheStatusSchema = z.enum([
  'miss',
  'hit',
  'bypassed_nondeterministic',
  'invalidated',
]);
export type CacheStatus = z.infer<typeof CacheStatusSchema>;

export const CacheKeyDescriptorSchema = z.object({
  projectId: ProjectIdSchema,
  revisionId: RevisionIdSchema,
  contentHash: Sha256HexSchema,
  dependencyHashes: z.record(Sha256HexSchema).default({}),
  routeOrPageId: z.string().min(1),
  stateId: z.string().min(1).optional(),
  viewportKey: z.string().min(1),
  browserEnvironment: z.string().min(1),
  intentProfileVersion: z.number().int().positive().optional(),
  metricImplementationVersion: z.string().min(1),
  aiSettingsHash: z.string().min(1).optional(),
  cacheStatus: CacheStatusSchema,
  invalidationReason: z.string().min(1).optional(),
  computedAt: z.string().datetime(),
  cacheKey: Sha256HexSchema,
});
export type CacheKeyDescriptor = z.infer<typeof CacheKeyDescriptorSchema>;

export const OperationalMetricMetaSchema = z.object({
  metricId: z.string().min(1),
  scope: z.enum(['page', 'project', 'journey']),
  pillar: z.string().min(1),
  group: z.enum(['ux', 'ui', 'consistency', 'journey']),
  title: z.string().min(1),
  criterion: z.string().min(1),
  defaultPriority: PrioritySchema,
  measurementMethod: z.enum([
    'audit_rule',
    'dom_check',
    'cross_page_diff',
    'playwright_journey',
    'vlm_advisory',
  ]),
  validationStatus: z.enum([
    'wcag_standard',
    'project_advisory',
    'heuristic_uncalibrated',
    'expert_calibrated',
  ]),
  implementationVersion: z.string().min(1),
  unit: z.string().min(1).optional(),
  knownLimitations: z.array(z.string()).default([]),
});
export type OperationalMetricMeta = z.infer<typeof OperationalMetricMetaSchema>;
