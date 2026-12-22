import { MatchmakerDO } from './matchmaker';
import {
  buildSecurityHeaders,
  extractClientIp,
  getAllowedOrigin,
  hashClientIp,
  isAllowedCountry,
  isSuspiciousCrossSiteRequest,
  jsonResponse,
  SESSION_TTL_SECONDS,
  signSessionToken,
  verifySessionToken,
  verifyTurnstileToken,
} from './security';
import { generateTurnCredentials } from './turn';
import type { Env } from './types';

export { MatchmakerDO };

async function runDoPreflight(
  env: Env,
  ipHash: string,
  bucket: string,
  limit: number,
  windowMs: number,
): Promise<{
  allowed: boolean;
  status?: number;
  payload?: Record<string, unknown>;
}> {
  const id = env.MATCHMAKER.idFromName('bd-global-v1');
  const stub = env.MATCHMAKER.get(id);
  const resp = await stub.fetch('https://matchmaker.internal/internal/preflight', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ipHash, bucket, limit, windowMs }),
  });

  if (resp.ok) {
    return { allowed: true };
  }
  const payload = (await resp.json()) as Record<string, unknown>;
  return { allowed: false, status: resp.status, payload };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const allowedOrigin = getAllowedOrigin(request, env);

    // Handle CORS preflight strictly
    if (request.method === 'OPTIONS') {
      if (!allowedOrigin) {
        return new Response('Forbidden Origin', { status: 403 });
      }
      return new Response(null, {
        status: 204,
        headers: buildSecurityHeaders(allowedOrigin),
      });
    }

    // Lightweight health check
    if (url.pathname === '/health' && request.method === 'GET') {
      return jsonResponse({ ok: true, service: 'hothat-worker' }, 200, allowedOrigin);
    }

    // Block suspicious cross-site requests and disallowed origins on all interactive routes
    if (isSuspiciousCrossSiteRequest(request) || !allowedOrigin) {
      return jsonResponse(
        { error: 'forbidden_origin', message: 'Request origin is not permitted.' },
        403,
        null,
      );
    }

    // Enforce Bangladesh-only geofence in production
    if (!isAllowedCountry(request, env)) {
      return jsonResponse(
        {
          error: 'country_restricted',
          message: 'এই সার্ভিসটি শুধুমাত্র বাংলাদেশের ব্যবহারকারীদের জন্য উন্মুক্ত। (Available in Bangladesh only.)',
        },
        403,
        allowedOrigin,
      );
    }

    const clientIp = extractClientIp(request, env);
    const ipHash = await hashClientIp(clientIp, env);

    // 1. POST /api/session — Verifies Turnstile, checks bans & rate limit, issues signed session token
    if (url.pathname === '/api/session' && request.method === 'POST') {
      const preflight = await runDoPreflight(env, ipHash, 'session', 20, 10 * 60 * 1000);
      if (!preflight.allowed) {
        return jsonResponse(preflight.payload, preflight.status || 429, allowedOrigin);
      }

      let body: { turnstileToken?: string; ageConfirmed?: boolean } = {};
      try {
        body = (await request.json()) as { turnstileToken?: string; ageConfirmed?: boolean };
      } catch {
        return jsonResponse({ error: 'invalid_json' }, 400, allowedOrigin);
      }

      if (body.ageConfirmed !== true) {
        return jsonResponse(
          { error: 'age_confirmation_required', message: '18+ confirmation is mandatory.' },
          400,
          allowedOrigin,
        );
      }

      const turnstile = await verifyTurnstileToken(body.turnstileToken, clientIp, env);
      if (!turnstile.ok) {
        return jsonResponse(
          { error: 'turnstile_failed', message: turnstile.error || 'Verification failed' },
          403,
          allowedOrigin,
        );
      }

      const nowSec = Math.floor(Date.now() / 1000);
      const clientId = crypto.randomUUID();
      const exp = nowSec + SESSION_TTL_SECONDS;
      const sessionToken = await signSessionToken(
        {
          cid: clientId,
          iph: ipHash,
          org: allowedOrigin,
          iat: nowSec,
          exp,
        },
        env,
      );

      return jsonResponse(
        {
          sessionToken,
          clientId,
          expiresAt: exp * 1000,
        },
        200,
        allowedOrigin,
      );
    }

    // 2. POST /api/turn (or /turn) — Issues short-lived TURN credentials ONLY to verified sessions
    if ((url.pathname === '/api/turn' || url.pathname === '/turn') && request.method === 'POST') {
      const authHeader = request.headers.get('Authorization') || '';
      const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const claims = await verifySessionToken(bearer, env, ipHash, allowedOrigin);

      if (!claims) {
        return jsonResponse(
          { error: 'unauthorized', message: 'Valid session token required for ICE credentials.' },
          401,
          allowedOrigin,
        );
      }

      // Strict rate limit on TURN issuance (max 15 per 10 minutes per IP hash)
      const preflight = await runDoPreflight(env, ipHash, 'turn', 15, 10 * 60 * 1000);
      if (!preflight.allowed) {
        return jsonResponse(preflight.payload, preflight.status || 429, allowedOrigin);
      }

      const turnCreds = await generateTurnCredentials(env);
      return jsonResponse(turnCreds, 200, allowedOrigin);
    }

    // 3. GET /ws — Authenticated WebSocket upgrade forwarded to MatchmakerDO
    if (url.pathname === '/ws' && request.method === 'GET') {
      const token = url.searchParams.get('token');
      const claims = await verifySessionToken(token, env, ipHash, allowedOrigin);
      if (!claims) {
        return jsonResponse(
          { error: 'unauthorized_ws', message: 'Invalid or expired WebSocket session token.' },
          401,
          allowedOrigin,
        );
      }

      const headers = new Headers(request.headers);
      headers.set('X-Verified-Client-Id', claims.cid);
      headers.set('X-Verified-Ip-Hash', ipHash);

      const id = env.MATCHMAKER.idFromName('bd-global-v1');
      const stub = env.MATCHMAKER.get(id);
      return stub.fetch(new Request('https://matchmaker.internal/ws', { headers }));
    }

    return jsonResponse({ error: 'not_found' }, 404, allowedOrigin);
  },
};
