import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { ProjectIdSchema } from '../ids';
import type { ProjectStore } from '../backend/store';
import { contractVersion, type CaptureViewport, type Observation } from './contract';
import {
  CtaPolicyVersionSchema,
  PolicyDecisionRequestSchema,
  type CtaPolicyVersion,
  type CtaScopedException,
  type PolicyActor,
  type PolicyDecisionRequest,
  viewportKey,
} from './policy-contract';
import { IntentStoreError, type IntentCaptureStore } from './store';
import { isValidCheckoutProgressionSlot } from './workflow-action';

export type IntentPolicyErrorCode =
  | 'invalid_request'
  | 'not_found'
  | 'conflict'
  | 'artifact_integrity_mismatch'
  | 'capture_identity_mismatch';

export class IntentPolicyError extends Error {
  constructor(
    readonly code: IntentPolicyErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

const PolicyIndexSchema = z.object({
  projectId: ProjectIdSchema,
  latestVersion: z.number().int().nonnegative(),
  updatedAt: z.string().datetime(),
}).strict();

type PolicyIndex = z.infer<typeof PolicyIndexSchema>;

const policyGlobals = globalThis as typeof globalThis & {
  proofuiIntentPolicyLocks?: Map<string, Promise<unknown>>;
};
const locks = policyGlobals.proofuiIntentPolicyLocks ??= new Map();

function isEnoent(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT';
}

function sameViewport(a: CaptureViewport, b: CaptureViewport) {
  return a.width === b.width && a.height === b.height && a.deviceScaleFactor === b.deviceScaleFactor;
}

function viewportsOverlap(a: 'all' | CaptureViewport, b: 'all' | CaptureViewport) {
  return a === 'all' || b === 'all' || sameViewport(a, b);
}

function dimensionsOverlap(a: string, b: string) {
  return a === 'all' || b === 'all' || a === b;
}

function arraysIntersect(a: string[], b: string[]) {
  const setB = new Set(b);
  return a.some((item) => setB.has(item));
}

function exceptionsOverlap(
  a: Pick<CtaScopedException, 'applicableRevisionIds' | 'scope'>,
  b: Pick<CtaScopedException, 'applicableRevisionIds' | 'scope'>,
) {
  return (
    arraysIntersect(a.applicableRevisionIds, b.applicableRevisionIds) &&
    dimensionsOverlap(a.scope.pageId, b.scope.pageId) &&
    dimensionsOverlap(a.scope.elementKey, b.scope.elementKey) &&
    dimensionsOverlap(a.scope.browserRole, b.scope.browserRole) &&
    dimensionsOverlap(a.scope.stateId, b.scope.stateId) &&
    viewportsOverlap(a.scope.viewport, b.scope.viewport)
  );
}

function isExceptionWithinRuleScope(
  rule: NonNullable<CtaPolicyVersion['rule']>,
  request: Extract<PolicyDecisionRequest, { action: 'approve_scoped_exception' }>,
) {
  const scope = rule.scope;
  const exception = request.scope;
  return rule.applicableRevisionIds.includes(request.applicableRevisionIds[0])
    && (scope.pageIds === 'all' || scope.pageIds.includes(exception.pageId))
    && (scope.elementKeys === 'all' || scope.elementKeys.includes(exception.elementKey))
    && (scope.browserRoles === 'all' || scope.browserRoles.includes(exception.browserRole))
    && (scope.stateIds === 'all' || scope.stateIds.includes(exception.stateId))
    && (scope.viewports === 'all' || scope.viewports.some(vp => sameViewport(vp, exception.viewport)));
}

function matchesEvidenceValues(values: string[], observedValues: string[]) {
  const distinct = new Set(observedValues);
  return values.length === distinct.size && values.every(value => distinct.has(value));
}

async function validateApprovalEvidence(
  projectId: string,
  revisionId: string,
  request: PolicyDecisionRequest,
  captureStore: IntentCaptureStore,
) {
  const [ref] = request.evidenceRefs;
  if (ref.revisionId !== revisionId || request.applicableRevisionIds[0] !== revisionId) {
    throw new IntentPolicyError('invalid_request', 'The approval and evidence must identify the current locked revision.');
  }

  let inspected;
  try {
    inspected = await captureStore.inspect({ projectId, revisionId }, ref.captureSetId);
  } catch (error) {
    if (error instanceof IntentStoreError) throw new IntentPolicyError(error.code, error.message);
    throw error;
  }
  const observations = ref.observationIds.map(id => {
    const obs = inspected.observations.find(entry => entry.observationId === id);
    if (!obs) throw new IntentPolicyError('not_found', 'Referenced observation does not exist in the specified capture set.');
    if (inspected.integrityFailures.some(failure => failure.observationId === id)) {
      throw new IntentPolicyError('artifact_integrity_mismatch', 'Referenced observation artifact failed integrity verification.');
    }
    if (obs.evaluationStatus !== 'verified' || obs.ctaRole !== 'primary_cta' || !obs.artifact || !obs.stateFingerprint
      || !obs.element || !obs.color?.normalized || !obs.classification
      || !isValidCheckoutProgressionSlot(obs.route, obs.classification)) {
      throw new IntentPolicyError('invalid_request', 'Approval requires verified Cart or Checkout primary CTA evidence.');
    }
    return { ...obs, element: obs.element, normalizedColor: obs.color.normalized, browserRole: obs.classification.browserRole };
  });

  if (request.action === 'approve_scoped_exception') {
    const [obs] = observations;
    const scope = request.scope;
    if (observations.length !== 1 || obs.pageId !== scope.pageId || obs.element.key !== scope.elementKey
      || obs.browserRole !== scope.browserRole || obs.stateId !== scope.stateId
      || !sameViewport(obs.viewport, scope.viewport) || obs.normalizedColor !== request.allowedColor) {
      throw new IntentPolicyError('invalid_request', 'Exception scope and color must match exactly one verified observation.');
    }
    return;
  }

  const scope = request.scope;
  if (!matchesEvidenceValues(scope.pageIds, observations.map(obs => obs.pageId))
    || !matchesEvidenceValues(scope.elementKeys, observations.map(obs => obs.element.key))
    || !matchesEvidenceValues(scope.browserRoles, observations.map(obs => obs.browserRole))
    || !matchesEvidenceValues(scope.stateIds, observations.map(obs => obs.stateId))
    || !matchesEvidenceValues(scope.viewports.map(viewportKey), observations.map(obs => viewportKey(obs.viewport)))
    || !scope.viewports.every(viewport => hasVerifiedPair(observations.filter(obs => sameViewport(obs.viewport, viewport))))) {
    throw new IntentPolicyError('invalid_request', 'Rule scope must match verified Cart and Checkout pairs at each selected viewport.');
  }
}

function hasVerifiedPair(pair: Pick<Observation, 'route' | 'stateFingerprint'>[]) {
  return pair.length === 2 && pair[0].route !== pair[1].route && pair[0].stateFingerprint === pair[1].stateFingerprint;
}

async function syncDirectory(directory: string) {
  const handle = await open(directory, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function publishJson(target: string, value: unknown) {
  const directory = path.dirname(target);
  const temporary = path.join(directory, `.policy.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true });
    await rename(temporary, target);
    await syncDirectory(directory);
  } finally {
    await unlink(temporary).catch((error: unknown) => {
      if (!isEnoent(error)) throw error;
    });
  }
}

export class IntentPolicyStore {
  readonly directory: string;

  constructor(
    private readonly projects: ProjectStore,
    directory = process.env.PROOFUI_INTENT_ARTIFACT_DIR ?? path.join(projects.directory, '..', 'intent'),
  ) {
    this.directory = path.resolve(directory);
  }

  async listVersions(projectId: string): Promise<CtaPolicyVersion[]> {
    const validProjectId = ProjectIdSchema.parse(projectId);
    await this.projects.read(validProjectId);
    const index = await this.readIndex(validProjectId);
    if (!index || index.latestVersion === 0) return [];
    const versions: CtaPolicyVersion[] = [];
    for (let v = 1; v <= index.latestVersion; v++) {
      versions.push(await this.readVersionUnchecked(validProjectId, v));
    }
    return versions;
  }

  async readVersion(projectId: string, version: number): Promise<CtaPolicyVersion> {
    const validProjectId = ProjectIdSchema.parse(projectId);
    if (!Number.isSafeInteger(version) || version < 1) {
      throw new IntentPolicyError('invalid_request', 'Policy version must be a positive integer.');
    }
    await this.projects.read(validProjectId);
    const index = await this.readIndex(validProjectId);
    if (!index || version > index.latestVersion) {
      throw new IntentPolicyError('not_found', `Policy version ${version} does not exist.`);
    }
    return this.readVersionUnchecked(validProjectId, version);
  }

  async recordDecision(
    projectId: string,
    rawRequest: PolicyDecisionRequest,
    actor: PolicyActor,
    captureStore: IntentCaptureStore,
  ): Promise<CtaPolicyVersion> {
    const validProjectId = ProjectIdSchema.parse(projectId);
    const request = PolicyDecisionRequestSchema.parse(rawRequest);
    const lockKey = path.join(this.directory, validProjectId, 'policy');
    const previous = locks.get(lockKey) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(async () => {
      const { project } = await this.projects.read(validProjectId);
      if (project.revision.status !== 'locked') {
        throw new IntentPolicyError('invalid_request', 'Policy approvals require a locked project revision.');
      }
      const index = await this.readIndex(validProjectId);
      const latestVersion = index?.latestVersion ?? 0;

      if (request.expectedPriorVersion !== latestVersion) {
        throw new IntentPolicyError(
          'conflict',
          `Expected prior policy version ${request.expectedPriorVersion}, but current version is ${latestVersion}.`,
          { currentPolicyVersion: latestVersion, expectedPriorVersion: request.expectedPriorVersion },
        );
      }

      const priorPolicy = latestVersion > 0 ? await this.readVersionUnchecked(validProjectId, latestVersion) : null;
      const nextVersion = latestVersion + 1;
      const now = new Date().toISOString();
      const decisionId = 'dec_' + randomUUID();

      let nextPolicy: CtaPolicyVersion;

      if (request.action === 'standardize') {
        const ruleId =
          priorPolicy?.rule &&
          priorPolicy.rule.cohort === request.cohort &&
          priorPolicy.rule.property === request.property
            ? priorPolicy.rule.ruleId
            : 'irule_' + randomUUID();
        nextPolicy = CtaPolicyVersionSchema.parse({
          contractVersion,
          decisionId,
          projectId: validProjectId,
          policyVersion: nextVersion,
          priorPolicyVersion: latestVersion,
          action: 'standardize',
          status: 'approved',
          constraintsOptimization: false,
          applicableRevisionIds: request.applicableRevisionIds,
          rule: {
            ruleId,
            cohort: request.cohort,
            property: request.property,
            targetColor: request.targetColor,
            applicableRevisionIds: request.applicableRevisionIds,
            scope: request.scope,
            rationale: request.rationale,
            approvedBy: actor.actorId,
            approvedAt: now,
          },
          exceptions: [],
          evidenceRefs: request.evidenceRefs,
          rationale: request.rationale,
          decidedBy: actor.actorId,
          decidedAt: now,
          authMode: actor.authMode,
        });
      } else {
        if (!priorPolicy || priorPolicy.status !== 'approved' || !priorPolicy.rule) {
          throw new IntentPolicyError(
            'conflict',
            'Cannot approve a scoped exception without an active approved policy rule.',
          );
        }
        if (priorPolicy.rule.ruleId !== request.ruleId) {
          throw new IntentPolicyError(
            'conflict',
            'Exception ruleId does not match the active approved rule.',
          );
        }
        if (request.allowedColor === priorPolicy.rule.targetColor) {
          throw new IntentPolicyError(
            'invalid_request',
            'Exception allowedColor must differ from the rule targetColor.',
          );
        }
        if (!isExceptionWithinRuleScope(priorPolicy.rule, request)) {
          throw new IntentPolicyError(
            'invalid_request',
            'Exception scope and applicable revisions must fall strictly within the approved rule scope.',
          );
        }
        for (const existing of priorPolicy.exceptions) {
          if (exceptionsOverlap(existing, request)) {
            throw new IntentPolicyError(
              'conflict',
              'Scoped exception overlaps an existing active exception on the same rule.',
              { conflictingExceptionId: existing.exceptionId },
            );
          }
        }
        const exception: CtaScopedException = {
          exceptionId: 'exc_' + randomUUID(),
          ruleId: priorPolicy.rule.ruleId,
          policyVersion: nextVersion,
          allowedColor: request.allowedColor,
          applicableRevisionIds: request.applicableRevisionIds,
          scope: request.scope,
          rationale: request.rationale,
          approvedBy: actor.actorId,
          approvedAt: now,
        };
        nextPolicy = CtaPolicyVersionSchema.parse({
          contractVersion,
          decisionId,
          projectId: validProjectId,
          policyVersion: nextVersion,
          priorPolicyVersion: latestVersion,
          action: 'approve_scoped_exception',
          status: 'approved',
          constraintsOptimization: false,
          applicableRevisionIds: priorPolicy.applicableRevisionIds,
          rule: priorPolicy.rule,
          exceptions: [...priorPolicy.exceptions, exception],
          evidenceRefs: request.evidenceRefs,
          rationale: request.rationale,
          decidedBy: actor.actorId,
          decidedAt: now,
          authMode: actor.authMode,
        });
      }

      await validateApprovalEvidence(validProjectId, project.revision.revisionId, request, captureStore);
      const { policyDir, versionsDir } = await this.ensureDirectories(validProjectId);
      const nextIndex: PolicyIndex = {
        projectId: validProjectId,
        latestVersion: nextVersion,
        updatedAt: now,
      };
      // The index rename publishes the version. An interrupted attempt can leave
      // an unindexed next version, which a subsequent approval may replace.
      await publishJson(path.join(versionsDir, `v${nextVersion}.json`), nextPolicy);
      await publishJson(path.join(policyDir, 'index.json'), nextIndex);

      return nextPolicy;
    });

    locks.set(lockKey, next);
    try {
      return await next;
    } finally {
      if (locks.get(lockKey) === next) locks.delete(lockKey);
    }
  }

  private async readIndex(projectId: string): Promise<PolicyIndex | null> {
    const indexFile = path.join(this.directory, projectId, 'policy', 'index.json');
    try {
      const stat = await lstat(indexFile);
      if (!stat.isFile()) throw new IntentPolicyError('artifact_integrity_mismatch', 'Policy index is not a regular file.');
      const parsed = PolicyIndexSchema.parse(JSON.parse(await readFile(indexFile, 'utf8')));
      if (parsed.projectId !== projectId) {
        throw new IntentPolicyError('capture_identity_mismatch', 'Policy index project mismatch.');
      }
      return parsed;
    } catch (error) {
      if (isEnoent(error)) return null;
      if (error instanceof IntentPolicyError) throw error;
      throw new IntentPolicyError('artifact_integrity_mismatch', 'Policy index could not be read.');
    }
  }

  private async readVersionUnchecked(projectId: string, version: number): Promise<CtaPolicyVersion> {
    const versionFile = path.join(this.directory, projectId, 'policy', 'versions', `v${version}.json`);
    try {
      const stat = await lstat(versionFile);
      if (!stat.isFile()) throw new IntentPolicyError('artifact_integrity_mismatch', 'Policy version record is invalid.');
      const parsed = CtaPolicyVersionSchema.parse(JSON.parse(await readFile(versionFile, 'utf8')));
      if (parsed.projectId !== projectId || parsed.policyVersion !== version) {
        throw new IntentPolicyError('capture_identity_mismatch', 'Policy version ownership mismatch.');
      }
      return parsed;
    } catch (error) {
      if (isEnoent(error)) {
        throw new IntentPolicyError('not_found', `Policy version ${version} does not exist.`);
      }
      if (error instanceof IntentPolicyError) throw error;
      throw new IntentPolicyError('artifact_integrity_mismatch', `Policy version ${version} is corrupted.`);
    }
  }

  private async ensureDirectories(projectId: string) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const root = await realpath(this.directory);
    const projectDir = path.join(root, projectId);
    const policyDir = path.join(projectDir, 'policy');
    const versionsDir = path.join(policyDir, 'versions');
    for (const dir of [projectDir, policyDir, versionsDir]) {
      await mkdir(dir, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error;
      });
      if (!(await lstat(dir)).isDirectory()) {
        throw new IntentPolicyError('artifact_integrity_mismatch', 'Policy storage path must be a regular directory.');
      }
      await syncDirectory(path.dirname(dir));
    }
    return { policyDir, versionsDir };
  }
}
