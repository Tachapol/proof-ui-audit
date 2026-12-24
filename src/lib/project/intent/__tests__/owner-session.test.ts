import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE, GET, POST } from '@/app/api/intent/owner-session/route';
import { requirePolicyActor } from '../owner-session';

const origin = 'http://127.0.0.1:3123';
const ownerSecret = 'ab'.repeat(32);
const bearer = 'test-server-only-bearer';
const sameOrigin = { Host: '127.0.0.1:3123', Origin: origin, 'Sec-Fetch-Site': 'same-origin' };
const path = '/api/intent/owner-session';

function request(method: string, headers: Record<string, string> = sameOrigin, body?: object) {
  return new Request(origin + path, {
    method,
    headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers },
    body: body && JSON.stringify(body),
  });
}

async function login() {
  const response = await POST(request('POST', sameOrigin, { ownerSecret }));
  expect(response.status).toBe(200);
  return { response, cookie: response.headers.get('set-cookie')!.split(';')[0] };
}

describe('M4 local owner authorization', () => {
  beforeEach(() => {
    vi.stubEnv('PROOFUI_INTENT_POLICY_WRITES_ENABLED', '1');
    vi.stubEnv('PROOFUI_INTENT_OWNER_ORIGIN', origin);
    vi.stubEnv('PROOFUI_INTENT_OWNER_SECRET', ownerSecret);
    vi.stubEnv('PROOFUI_INTENT_REVIEWER_ID', 'reviewer-owner');
    vi.stubEnv('PROOFUI_INTENT_AUTH_TOKEN', bearer);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('reports the default-off feature status and gates session issuance before credentials', async () => {
    vi.stubEnv('PROOFUI_INTENT_POLICY_WRITES_ENABLED', undefined);
    expect(await (await GET(request('GET'))).json()).toEqual({
      writesEnabled: false, browserApprovalAvailable: false, session: null,
    });
    const denied = await POST(request('POST', {}, {}));
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ error: { code: 'policy_writes_disabled' } });
  });

  it('rejects foreign host, origin, and browser metadata before issuing a cookie', async () => {
    for (const headers of [
      { ...sameOrigin, Origin: 'http://127.0.0.1:5000' },
      { ...sameOrigin, Host: 'localhost:3123' },
      { ...sameOrigin, 'Sec-Fetch-Site': 'cross-site' },
      { Host: sameOrigin.Host },
    ]) {
      const response = await POST(request('POST', headers, { ownerSecret }));
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ error: { code: 'policy_origin_mismatch' } });
      expect(response.headers.get('set-cookie')).toBeNull();
    }
    const wrong = await POST(request('POST', sameOrigin, { ownerSecret: 'cd'.repeat(32) }));
    expect(wrong.status).toBe(401);
    const identity = await POST(request('POST', sameOrigin, { ownerSecret, reviewerId: 'spoofed' }));
    expect(identity.status).toBe(400);
  });

  it('uses a short-lived cookie and server identity, then revokes it on logout or replacement', async () => {
    const first = await login();
    const issued = first.response.headers.get('set-cookie');
    expect(issued).toMatch(/Max-Age=1800; Path=\/api; HttpOnly; Secure; SameSite=Strict/);
    expect(issued).not.toContain('Domain=');
    expect(first.response.headers.get('cache-control')).toBe('no-store');
    const body = await first.response.text();
    expect(body).not.toContain(ownerSecret);
    expect(body).not.toContain(bearer);
    expect(JSON.parse(body)).toMatchObject({ session: { reviewerId: 'reviewer-owner' } });

    const browserRequest = (cookie: string) => request('POST', { ...sameOrigin, Cookie: cookie });
    expect(requirePolicyActor(browserRequest(first.cookie))).toEqual({
      actorId: 'reviewer-owner', authMode: 'owner_session',
    });
    const second = await login();
    expect(() => requirePolicyActor(browserRequest(first.cookie))).toThrow(/owner session/i);
    expect((await DELETE(request('DELETE', { ...sameOrigin, Origin: 'https://foreign.invalid', Cookie: second.cookie }))).status)
      .toBe(403);
    const logout = await DELETE(request('DELETE', { ...sameOrigin, Cookie: second.cookie }));
    expect(logout.status).toBe(204);
    expect(logout.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(() => requirePolicyActor(browserRequest(second.cookie))).toThrow(/owner session/i);

    const third = await login();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 30 * 60 * 1000);
    expect(() => requirePolicyActor(browserRequest(third.cookie))).toThrow(/owner session/i);
  });

  it('keeps bearer authentication server-side and fails closed when credentials are missing or reused', async () => {
    const bearerHeaders = { Authorization: 'Bearer ' + bearer };
    expect(requirePolicyActor(request('POST', bearerHeaders))).toEqual({
      actorId: 'reviewer-owner', authMode: 'token_authenticated',
    });
    expect(() => requirePolicyActor(request('POST', { ...bearerHeaders, ...sameOrigin }))).toThrow(/owner session/i);
    expect(() => requirePolicyActor(request('POST', {}))).toThrow(/server-authorized/i);
    vi.stubEnv('PROOFUI_INTENT_AUTH_TOKEN', undefined);
    expect(() => requirePolicyActor(request('POST', bearerHeaders))).toThrow(/server-authorized/i);
    vi.stubEnv('PROOFUI_INTENT_AUTH_TOKEN', ownerSecret);
    const response = await POST(request('POST', sameOrigin, { ownerSecret }));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: 'policy_auth_unavailable' } });
  });
});
