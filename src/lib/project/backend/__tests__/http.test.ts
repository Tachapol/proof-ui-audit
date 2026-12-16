import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseBody } from '../http';

const schema = z.object({ html: z.string() });
const requestWithBody = (body: BodyInit) => new Request('http://localhost', { method: 'POST', body });

describe('project request body parsing', () => {
  it('bounds actual UTF-8 bytes even without a Content-Length', async () => {
    const request = requestWithBody('{"html":"🙂"}');
    expect(request.headers.has('Content-Length')).toBe(false);
    await expect(parseBody(request, schema, 13)).rejects.toMatchObject({ status: 413 });
    await expect(parseBody(requestWithBody('{"html":"🙂"}'), schema, 15)).resolves.toEqual({ html: '🙂' });
  });

  it('rejects invalid UTF-8 and malformed JSON', async () => {
    await expect(parseBody(requestWithBody(new Uint8Array([0xff])), schema, 20))
      .rejects.toMatchObject({ status: 400 });
    await expect(parseBody(requestWithBody('{'), schema, 20))
      .rejects.toMatchObject({ status: 400 });
  });
});
