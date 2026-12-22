import type { ClientToServerMessage, Env, ReportReason, SessionClaims } from './types';

const encoder = new TextEncoder();

export const MAX_WS_MESSAGE_BYTES = 16_384;
export const MAX_SDP_LENGTH = 14_000;
export const MAX_ICE_CANDIDATE_LENGTH = 1_024;
export const SESSION_TTL_SECONDS = 2 * 60 * 60; // 2 hours
export const REPORT_GRACE_WINDOW_MS = 45_000; // 45s anti-evasion window after disconnect

const VALID_REPORT_REASONS = new Set<ReportReason>([
  'nudity',
  'harassment',
  'underage',
  'spam',
  'bot',
]);

export function sanitizeInterests(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const tag = item
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\u0980-\u09ff_-]/g, '')
      .slice(0, 24);
    if (tag.length >= 2 && !seen.has(tag)) {
      seen.add(tag);
      clean.push(tag);
    }
    if (clean.length >= 5) break;
  }
  return clean;
}

export function isDevMode(env: Env): boolean {
  return env.DEV_MODE === 'true';
}

function toHex(bytes: ArrayBuffer): string {
  const arr = new Uint8Array(bytes);
  let out = '';
  for (let i = 0; i < arr.length; i++) {
    out += arr[i].toString(16).padStart(2, '0');
  }
  return out;
}

function base64UrlEncode(input: string): string {
  const bytes = encoder.encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(input: string): string | null {
  try {
    const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
    const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
    const binary = atob(normalized + pad);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Constant-time string comparison to prevent HMAC timing side-channel attacks.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  if (!secret || secret.length < 16) {
    throw new Error('Server secret is missing or too short (minimum 16 chars)');
  }
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return toHex(sig);
}

/**
 * Privacy-preserving IP hash: raw IP is never stored or logged anywhere.
 */
export async function hashClientIp(ip: string, env: Env): Promise<string> {
  const secret =
    env.IP_HASH_SECRET ||
    (isDevMode(env) ? 'local-dev-only-ip-hmac-secret-change-in-prod-32chars' : '');
  if (!secret) {
    throw new Error('IP_HASH_SECRET must be configured in production');
  }
  return hmacSha256Hex(secret, `hothat-ip-v1:${ip.trim().toLowerCase()}`);
}

/**
 * Extracts client IP safely.
 * In production, ONLY trusts Cloudflare's `CF-Connecting-IP` (never `X-Forwarded-For`).
 * In local DEV_MODE on localhost, allows `X-Test-Client-IP` for multi-user security tests.
 */
export function extractClientIp(request: Request, env: Env): string {
  if (isDevMode(env)) {
    const url = new URL(request.url);
    const isLocalHost =
      url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '::1';
    if (isLocalHost) {
      const testIp = request.headers.get('X-Test-Client-IP') || url.searchParams.get('testIp');
      if (testIp && /^[0-9a-fA-F:.]{3,45}$/.test(testIp.trim())) {
        return testIp.trim();
      }
    }
  }
  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp && cfIp.trim()) {
    return cfIp.trim();
  }
  return isDevMode(env) ? '127.0.0.1' : '0.0.0.0';
}

/**
 * Enforces Bangladesh-only access (`request.cf.country === 'BD'`) in production.
 */
export function isAllowedCountry(request: Request, env: Env): boolean {
  if (isDevMode(env) || env.ENFORCE_BD_ONLY === 'false') {
    return true;
  }
  const cf = (request as Request & { cf?: { country?: string } }).cf;
  return cf?.country === 'BD';
}

/**
 * Strict Origin allowlist check to block Cross-Site WebSocket Hijacking (CSWSH) & CSRF.
 */
export function getAllowedOrigin(request: Request, env: Env): string | null {
  const origin = request.headers.get('Origin');
  if (!origin) return null;

  const configured = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  if (configured.includes(origin)) {
    return origin;
  }

  if (isDevMode(env)) {
    try {
      const parsed = new URL(origin);
      if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        return origin;
      }
    } catch {
      return null;
    }
  }

  return null;
}

export function isSuspiciousCrossSiteRequest(request: Request): boolean {
  const secFetchSite = request.headers.get('Sec-Fetch-Site');
  // Same-origin or same-site or cross-site from explicitly allowed Origin is checked separately,
  // but reject requests explicitly marked 'cross-site' when Origin header is missing.
  if (secFetchSite === 'cross-site' && !request.headers.get('Origin')) {
    return true;
  }
  return false;
}

function getSessionSecret(env: Env): string {
  const secret =
    env.SESSION_SIGNING_SECRET ||
    (isDevMode(env) ? 'local-dev-only-session-hmac-secret-change-in-prod-32chars' : '');
  if (!secret) {
    throw new Error('SESSION_SIGNING_SECRET must be configured in production');
  }
  return secret;
}

export async function signSessionToken(claims: SessionClaims, env: Env): Promise<string> {
  const payload = base64UrlEncode(JSON.stringify(claims));
  const sig = await hmacSha256Hex(getSessionSecret(env), `hothat-sess-v1.${payload}`);
  return `${payload}.${sig}`;
}

export async function verifySessionToken(
  token: string | null | undefined,
  env: Env,
  expectedIpHash: string,
  expectedOrigin: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<SessionClaims | null> {
  if (!token || typeof token !== 'string' || token.length > 1024) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [payload, providedSig] = parts;
  if (!payload || !providedSig || !/^[0-9a-f]{64}$/.test(providedSig)) return null;

  const expectedSig = await hmacSha256Hex(getSessionSecret(env), `hothat-sess-v1.${payload}`);
  if (!constantTimeEqual(providedSig, expectedSig)) return null;

  const json = base64UrlDecode(payload);
  if (!json) return null;

  try {
    const claims = JSON.parse(json) as SessionClaims;
    if (
      typeof claims.cid !== 'string' ||
      typeof claims.iph !== 'string' ||
      typeof claims.org !== 'string' ||
      typeof claims.iat !== 'number' ||
      typeof claims.exp !== 'number'
    ) {
      return null;
    }
    if (claims.exp <= nowSec) return null;
    if (!constantTimeEqual(claims.iph, expectedIpHash)) return null;
    if (claims.org !== expectedOrigin) return null;
    return claims;
  } catch {
    return null;
  }
}

/**
 * Verifies Cloudflare Turnstile token against Cloudflare's siteverify endpoint.
 * Fails closed in production if TURNSTILE_SECRET_KEY is missing or token is invalid.
 */
export async function verifyTurnstileToken(
  turnstileToken: string | undefined,
  remoteIp: string,
  env: Env,
): Promise<{ ok: boolean; error?: string }> {
  const secret = env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) {
    if (isDevMode(env)) {
      return { ok: true };
    }
    return { ok: false, error: 'Turnstile secret key not configured on server' };
  }

  if (!turnstileToken || typeof turnstileToken !== 'string' || turnstileToken.length > 2048) {
    return { ok: false, error: 'Missing or invalid Turnstile verification token' };
  }

  const form = new URLSearchParams();
  form.set('secret', secret);
  form.set('response', turnstileToken);
  if (remoteIp && remoteIp !== '0.0.0.0') {
    form.set('remoteip', remoteIp);
  }

  try {
    const resp = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    if (!resp.ok) {
      return { ok: false, error: 'Turnstile verification service unavailable' };
    }
    const data = (await resp.json()) as { success?: boolean; 'error-codes'?: string[] };
    if (!data.success) {
      return { ok: false, error: 'Bot verification failed' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Turnstile verification network error' };
  }
}

export function buildSecurityHeaders(allowedOrigin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store, max-age=0',
    'Permissions-Policy':
      'camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=()',
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  };
  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-Test-Client-IP';
    headers['Access-Control-Max-Age'] = '86400';
    headers['Vary'] = 'Origin';
  }
  return headers;
}

export function jsonResponse(
  body: unknown,
  status: number,
  allowedOrigin: string | null,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...buildSecurityHeaders(allowedOrigin),
    },
  });
}

/**
 * Validates and sanitizes incoming WebSocket signaling frames.
 * Rejects oversized frames, prototype pollution payloads, malformed SDP, and invalid types.
 */
export function parseAndValidateClientMessage(
  raw: string | ArrayBuffer,
): { ok: true; msg: ClientToServerMessage } | { ok: false; error: string } {
  const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
  if (encoder.encode(text).byteLength > MAX_WS_MESSAGE_BYTES) {
    return { ok: false, error: 'Message exceeds maximum size limit' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Malformed JSON message' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Message must be a JSON object' };
  }

  if (
    Object.prototype.hasOwnProperty.call(parsed, '__proto__') ||
    Object.prototype.hasOwnProperty.call(parsed, 'constructor') ||
    Object.prototype.hasOwnProperty.call(parsed, 'prototype')
  ) {
    return { ok: false, error: 'Forbidden object keys' };
  }

  const record = parsed as Record<string, unknown>;
  const type = record.type;

  switch (type) {
    case 'join': {
      if (record.id !== undefined && (typeof record.id !== 'string' || record.id.length > 128)) {
        return { ok: false, error: 'Invalid client ID format' };
      }
      return {
        ok: true,
        msg: {
          type: 'join',
          id: record.id as string | undefined,
          interests: sanitizeInterests(record.interests),
        },
      };
    }
    case 'next':
      return {
        ok: true,
        msg: {
          type: 'next',
          interests: record.interests !== undefined ? sanitizeInterests(record.interests) : undefined,
        },
      };
    case 'stop':
      return { ok: true, msg: { type: 'stop' } };
    case 'block':
      return { ok: true, msg: { type: 'block' } };
    case 'ping':
      return { ok: true, msg: { type: 'ping' } };
    case 'offer':
    case 'answer': {
      if (typeof record.sdp !== 'string' || record.sdp.length < 10 || record.sdp.length > MAX_SDP_LENGTH) {
        return { ok: false, error: 'Invalid or oversized SDP payload' };
      }
      if (!record.sdp.startsWith('v=0')) {
        return { ok: false, error: 'Malformed SDP header' };
      }
      return { ok: true, msg: { type, sdp: record.sdp } };
    }
    case 'ice': {
      if (record.candidate === null) {
        return { ok: true, msg: { type: 'ice', candidate: null } };
      }
      if (!record.candidate || typeof record.candidate !== 'object' || Array.isArray(record.candidate)) {
        return { ok: false, error: 'Invalid ICE candidate object' };
      }
      const cand = record.candidate as Record<string, unknown>;
      if (
        typeof cand.candidate !== 'string' ||
        cand.candidate.length > MAX_ICE_CANDIDATE_LENGTH
      ) {
        return { ok: false, error: 'Invalid ICE candidate string' };
      }
      if (cand.sdpMid !== undefined && cand.sdpMid !== null && typeof cand.sdpMid !== 'string') {
        return { ok: false, error: 'Invalid sdpMid' };
      }
      if (
        cand.sdpMLineIndex !== undefined &&
        cand.sdpMLineIndex !== null &&
        typeof cand.sdpMLineIndex !== 'number'
      ) {
        return { ok: false, error: 'Invalid sdpMLineIndex' };
      }
      return {
        ok: true,
        msg: {
          type: 'ice',
          candidate: {
            candidate: cand.candidate,
            sdpMid: (cand.sdpMid as string | null | undefined) ?? null,
            sdpMLineIndex: (cand.sdpMLineIndex as number | null | undefined) ?? null,
            usernameFragment:
              typeof cand.usernameFragment === 'string' && cand.usernameFragment.length <= 128
                ? cand.usernameFragment
                : undefined,
          },
        },
      };
    }
    case 'report': {
      if (typeof record.reason !== 'string' || !VALID_REPORT_REASONS.has(record.reason as ReportReason)) {
        return { ok: false, error: 'Invalid report reason' };
      }
      const details =
        typeof record.details === 'string' ? record.details.slice(0, 200) : undefined;
      return {
        ok: true,
        msg: { type: 'report', reason: record.reason as ReportReason, details },
      };
    }
    default:
      return { ok: false, error: 'Unsupported signaling message type' };
  }
}
