import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { ProjectApiError } from '../backend/contracts';
import { json, parseBody } from '../backend/http';
import type { PolicyActor } from './policy-contract';

const cookieName = 'proofui_intent_owner';
const lifetimeSeconds = 30 * 60;
const OwnerSecretSchema = z.string().regex(/^[a-f0-9]{64}$/);
const SignInSchema = z.object({ ownerSecret: OwnerSecretSchema }).strict();

type OwnerConfig = {
  origin: string;
  host: string;
  reviewerId: string;
  secretDigest: Buffer;
};

type OwnerSession = {
  tokenDigest: Buffer;
  secretDigest: Buffer;
  origin: string;
  reviewerId: string;
  expiresAt: number;
};

// The local workspace has one owner and one active session per server process.
const ownerState = globalThis as typeof globalThis & {
  proofuiIntentOwnerSession?: OwnerSession;
};

function digest(value: string) {
  return createHash('sha256').update(value).digest();
}

function reviewerId() {
  return process.env.PROOFUI_INTENT_REVIEWER_ID?.trim() || 'local-designer';
}

function getOwnerConfig(): OwnerConfig | null {
  const origin = process.env.PROOFUI_INTENT_OWNER_ORIGIN;
  const secret = OwnerSecretSchema.safeParse(process.env.PROOFUI_INTENT_OWNER_SECRET);
  if (!origin || !/^https?:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin)
    || !secret.success || secret.data === process.env.PROOFUI_INTENT_AUTH_TOKEN) {
    return null;
  }
  if (!URL.canParse(origin)) return null;
  const url = new URL(origin);
  if (url.origin !== origin) return null;
  return { origin, host: url.host, reviewerId: reviewerId(), secretDigest: digest(secret.data) };
}

function requireOwnerConfig() {
  const config = getOwnerConfig();
  if (!config) throw new ProjectApiError('policy_auth_unavailable', 'Local owner sign-in is not configured.');
  return config;
}

function writesEnabled() {
  return process.env.PROOFUI_INTENT_POLICY_WRITES_ENABLED === '1';
}

export function requirePolicyWriteGate() {
  if (!writesEnabled()) {
    throw new ProjectApiError('policy_writes_disabled', 'M4 policy writes are disabled by the server operator.');
  }
}

function assertOwnerOrigin(request: Request, config: OwnerConfig, mutation: boolean) {
  const origin = request.headers.get('origin');
  const fetchSite = request.headers.get('sec-fetch-site');
  if (request.headers.get('host') !== config.host
    || ((mutation || origin !== null) && origin !== config.origin)
    || (fetchSite !== null && fetchSite !== 'same-origin' && (mutation || fetchSite !== 'none'))) {
    throw new ProjectApiError('policy_origin_mismatch', 'Owner session requests must use the configured local origin.');
  }
}

function getSession(request: Request, config: OwnerConfig): OwnerSession | null {
  const session = ownerState.proofuiIntentOwnerSession;
  if (!session || session.expiresAt <= Date.now() || session.origin !== config.origin
    || session.reviewerId !== config.reviewerId || !timingSafeEqual(session.secretDigest, config.secretDigest)) {
    return null;
  }
  const cookies = (request.headers.get('cookie') ?? '').split(';').map(value => value.trim())
    .filter(value => value.startsWith(cookieName + '='));
  if (cookies.length !== 1) return null;
  const token = cookies[0].slice(cookieName.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(token) && timingSafeEqual(session.tokenDigest, digest(token))
    ? session : null;
}

function cookie(token: string, maxAge: number) {
  return `${cookieName}=${token}; Max-Age=${maxAge}; Path=/api; HttpOnly; Secure; SameSite=Strict`;
}

function sessionStatus(config: OwnerConfig | null, session: OwnerSession | null) {
  return {
    writesEnabled: writesEnabled(),
    browserApprovalAvailable: writesEnabled() && config !== null,
    session: writesEnabled() && session
      ? { reviewerId: session.reviewerId, expiresAt: new Date(session.expiresAt).toISOString() }
      : null,
  };
}

export function getOwnerSessionStatus(request: Request) {
  const config = getOwnerConfig();
  if (config) assertOwnerOrigin(request, config, false);
  return json(sessionStatus(config, config && getSession(request, config)));
}

export async function signInOwner(request: Request) {
  requirePolicyWriteGate();
  const config = requireOwnerConfig();
  assertOwnerOrigin(request, config, true);
  requirePolicyJson(request);
  const { ownerSecret } = await parseBody(request, SignInSchema, 1024);
  if (!timingSafeEqual(config.secretDigest, digest(ownerSecret))) {
    throw new ProjectApiError('unauthorized', 'Invalid local owner credential.');
  }

  const token = randomBytes(32).toString('base64url');
  const session: OwnerSession = {
    tokenDigest: digest(token),
    secretDigest: config.secretDigest,
    origin: config.origin,
    reviewerId: config.reviewerId,
    expiresAt: Date.now() + lifetimeSeconds * 1000,
  };
  ownerState.proofuiIntentOwnerSession = session;
  const response = json(sessionStatus(config, session));
  response.headers.set('Set-Cookie', cookie(token, lifetimeSeconds));
  return response;
}

export function signOutOwner(request: Request) {
  const config = requireOwnerConfig();
  assertOwnerOrigin(request, config, true);
  if (getSession(request, config)) delete ownerState.proofuiIntentOwnerSession;
  return new Response(null, {
    status: 204,
    headers: { 'Cache-Control': 'no-store', 'Set-Cookie': cookie('', 0) },
  });
}

export function requirePolicyJson(request: Request) {
  const type = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (type !== 'application/json') {
    throw new ProjectApiError('invalid_request', 'Use an application/json request body.');
  }
}

export function requirePolicyActor(request: Request): PolicyActor {
  const browser = [...request.headers.keys()].some(name =>
    name === 'origin' || name === 'cookie' || name.startsWith('sec-fetch-'));
  if (browser) {
    const config = requireOwnerConfig();
    assertOwnerOrigin(request, config, true);
    const session = getSession(request, config);
    if (!session) throw new ProjectApiError('unauthorized', 'An active local owner session is required.');
    return { actorId: session.reviewerId, authMode: 'owner_session' };
  }

  const token = process.env.PROOFUI_INTENT_AUTH_TOKEN;
  const authorization = request.headers.get('authorization');
  if (!token || !authorization?.startsWith('Bearer ')
    || !timingSafeEqual(digest(token), digest(authorization.slice(7)))) {
    throw new ProjectApiError('unauthorized', 'A server-authorized policy client is required.');
  }
  return { actorId: reviewerId(), authMode: 'token_authenticated' };
}
