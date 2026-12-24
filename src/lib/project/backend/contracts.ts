import { z } from 'zod';
import { PageNodeIdSchema, RevisionIdSchema } from '../ids';

export const MAX_REQUEST_BYTES = 8 * 1024 * 1024;

const routePath = z.string().max(512).regex(/^\/(?:[a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]*$/)
  .refine((value) => !value.split('/').some((segment) => segment === '.' || segment === '..'),
    'Route must not contain dot segments.');

export const ImportRequestSchema = z.object({
  projectName: z.string().trim().min(1).max(160),
  entryRoute: routePath.optional(),
  pages: z.array(z.object({
    filename: z.string().trim().min(1).max(255),
    routePath,
    html: z.string().refine((html) => html.trim() && Buffer.byteLength(html) <= 1024 * 1024,
      'HTML must be nonempty and no larger than 1 MiB.'),
  }).strict()).min(1).max(50),
}).strict().superRefine(({ pages, entryRoute }, context) => {
  const seen = new Set<string>();
  pages.forEach((page, index) => {
    if (seen.has(page.routePath)) {
      context.addIssue({ code: 'custom', path: ['pages', index, 'routePath'], message: 'Duplicate route.' });
    }
    seen.add(page.routePath);
  });
  if (entryRoute && !seen.has(entryRoute)) {
    context.addIssue({ code: 'custom', path: ['entryRoute'], message: 'Entry route must identify an imported page.' });
  }
});

export const StartAuditSchema = z.object({
  revisionId: RevisionIdSchema,
  idempotencyKey: z.string().trim().min(8).max(128),
  pageIds: z.array(PageNodeIdSchema).min(1).max(50).optional(),
}).strict();

const errors = {
  invalid_request: 400,
  unauthorized: 401,
  policy_origin_mismatch: 403,
  policy_writes_disabled: 403,
  not_found: 404,
  conflict: 409,
  active_job_conflict: 409,
  active_capture_conflict: 409,
  active_journey_conflict: 409,
  payload_too_large: 413,
  artifact_integrity_mismatch: 422,
  capture_identity_mismatch: 422,
  journey_identity_mismatch: 422,
  frozen_revision_prerequisite: 422,
  worker_disabled: 503,
  policy_auth_unavailable: 503,
  frozen_fixture_unavailable: 503,
  frozen_fixture_integrity_mismatch: 503,
} as const;

export class ProjectApiError extends Error {
  readonly status: number;

  constructor(
    readonly code: keyof typeof errors,
    message: string,
    readonly activeJob?: { jobId: string; revisionId: string; url: string },
    readonly details?: Record<string, unknown>,
    readonly location?: string,
  ) {
    super(message);
    this.status = errors[code];
  }
}
