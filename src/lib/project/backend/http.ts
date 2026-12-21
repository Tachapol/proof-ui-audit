import type { z } from 'zod';
import { ProjectApiError } from './contracts';

export function json(value: unknown, status = 200, location?: string) {
  const headers = new Headers({ 'Cache-Control': 'no-store' });
  if (location) headers.set('Location', location);
  return Response.json(value, { status, headers });
}

export async function respond(run: () => Promise<Response>) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ProjectApiError) {
      return json({ error: {
        code: error.code,
        message: error.message,
        ...(error.details ?? {}),
        ...(error.activeJob && { activeJobId: error.activeJob.jobId, revisionId: error.activeJob.revisionId }),
      } }, error.status, error.location ?? error.activeJob?.url);
    }
    console.error('Project API failure', error);
    return json({ error: { code: 'internal_error', message: 'Project operation failed.' } }, 500);
  }
}

export function parse<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue.path.join('.');
    throw new ProjectApiError('invalid_request', path ? `${path}: ${issue.message}` : issue.message);
  }
  return result.data;
}

export async function parseBody<T>(request: Request, schema: z.ZodType<T, z.ZodTypeDef, unknown>, limit: number) {
  const oversized = () => new ProjectApiError('payload_too_large', 'Request body is too large.');
  if (Number(request.headers.get('content-length')) > limit) throw oversized();
  if (!request.body) throw new ProjectApiError('invalid_request', 'Expected a JSON request body.');

  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let string = '';
  let body: unknown;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) throw oversized();
      string += decoder.decode(value, { stream: true });
    }
    body = JSON.parse(string + decoder.decode());
  } catch (error) {
    void reader.cancel().catch(() => {});
    if (error instanceof ProjectApiError) throw error;
    throw new ProjectApiError('invalid_request', 'Expected a valid UTF-8 JSON request body.');
  } finally {
    reader.releaseLock();
  }
  return parse(schema, body);
}
