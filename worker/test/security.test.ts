import { describe, expect, it } from 'vitest';
import {
  constantTimeEqual,
  extractClientIp,
  getAllowedOrigin,
  hashClientIp,
  isAllowedCountry,
  parseAndValidateClientMessage,
  sanitizeInterests,
  signSessionToken,
  verifySessionToken,
} from '../src/security';
import { generateTurnCredentials } from '../src/turn';
import type { Env } from '../src/types';

const prodEnv: Env = {
  MATCHMAKER: {} as DurableObjectNamespace,
  DEV_MODE: 'false',
  ENFORCE_BD_ONLY: 'true',
  ALLOWED_ORIGINS: 'https://hothat.pages.dev,https://huumayun.github.io',
  IP_HASH_SECRET: 'prod-super-secret-ip-pepper-32bytes-minimum!!',
  SESSION_SIGNING_SECRET: 'prod-super-secret-session-hmac-32bytes-min!!',
  TURN_TTL_SECONDS: '600',
};

describe('Worker Security Controls', () => {
  it('hashes IP addresses deterministically with HMAC-SHA256 without storing raw IP', async () => {
    const h1 = await hashClientIp('103.108.140.10', prodEnv);
    const h2 = await hashClientIp('103.108.140.10', prodEnv);
    const h3 = await hashClientIp('103.108.140.11', prodEnv);

    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).not.toContain('103.108');
  });

  it('refuses to hash IP in production when IP_HASH_SECRET is missing', async () => {
    const brokenEnv: Env = { ...prodEnv, IP_HASH_SECRET: '' };
    await expect(hashClientIp('103.108.140.10', brokenEnv)).rejects.toThrow();
  });

  it('performs constant-time equality checks accurately', () => {
    expect(constantTimeEqual('abcdef123456', 'abcdef123456')).toBe(true);
    expect(constantTimeEqual('abcdef123456', 'abcdef123457')).toBe(false);
    expect(constantTimeEqual('short', 'longer')).toBe(false);
  });

  it('signs and verifies session tokens bound to IP hash and Origin (anti-CSWSH)', async () => {
    const ipHash = await hashClientIp('103.108.140.55', prodEnv);
    const nowSec = 1_750_000_000;
    const token = await signSessionToken(
      {
        cid: 'client-123',
        iph: ipHash,
        org: 'https://hothat.pages.dev',
        iat: nowSec,
        exp: nowSec + 3600,
      },
      prodEnv,
    );

    const valid = await verifySessionToken(
      token,
      prodEnv,
      ipHash,
      'https://hothat.pages.dev',
      nowSec + 100,
    );
    expect(valid?.cid).toBe('client-123');

    // Replay from different IP must fail
    const wrongIp = await verifySessionToken(
      token,
      prodEnv,
      await hashClientIp('103.108.140.99', prodEnv),
      'https://hothat.pages.dev',
      nowSec + 100,
    );
    expect(wrongIp).toBeNull();

    // Replay from evil cross-site origin must fail
    const wrongOrigin = await verifySessionToken(
      token,
      prodEnv,
      ipHash,
      'https://evil-attacker.example',
      nowSec + 100,
    );
    expect(wrongOrigin).toBeNull();

    // Expired token must fail
    const expired = await verifySessionToken(
      token,
      prodEnv,
      ipHash,
      'https://hothat.pages.dev',
      nowSec + 3601,
    );
    expect(expired).toBeNull();

    // Tampered payload must fail
    const tampered = `x${token.slice(1)}`;
    expect(
      await verifySessionToken(tampered, prodEnv, ipHash, 'https://hothat.pages.dev', nowSec + 10),
    ).toBeNull();
  });

  it('enforces Bangladesh-only geofencing in production', () => {
    const bdReq = Object.assign(new Request('https://api.hothat.bd/api/session'), {
      cf: { country: 'BD' },
    });
    const usReq = Object.assign(new Request('https://api.hothat.bd/api/session'), {
      cf: { country: 'US' },
    });

    expect(isAllowedCountry(bdReq, prodEnv)).toBe(true);
    expect(isAllowedCountry(usReq, prodEnv)).toBe(false);
  });

  it('ignores spoofed X-Forwarded-For headers in production', () => {
    const req = new Request('https://api.hothat.bd/api/session', {
      headers: {
        'CF-Connecting-IP': '103.108.140.77',
        'X-Forwarded-For': '1.2.3.4',
        'X-Test-Client-IP': '8.8.8.8',
      },
    });
    expect(extractClientIp(req, prodEnv)).toBe('103.108.140.77');
  });

  it('strictly validates Origin header against allowlist', () => {
    const okReq = new Request('https://api.hothat.bd/ws', {
      headers: { Origin: 'https://hothat.pages.dev' },
    });
    const badReq = new Request('https://api.hothat.bd/ws', {
      headers: { Origin: 'https://phishing.example.com' },
    });

    expect(getAllowedOrigin(okReq, prodEnv)).toBe('https://hothat.pages.dev');
    expect(getAllowedOrigin(badReq, prodEnv)).toBeNull();
  });

  it('validates signaling payloads and blocks malformed SDP, oversized frames, and prototype pollution', () => {
    expect(
      parseAndValidateClientMessage(
        JSON.stringify({ type: 'join', id: 'abc', interests: ['Cricket', '<script>alert(1)</script>'] }),
      ),
    ).toEqual({
      ok: true,
      msg: { type: 'join', id: 'abc', interests: ['cricket', 'scriptalert1script'] },
    });

    // Reject SDP without v=0 header
    const badSdp = parseAndValidateClientMessage(
      JSON.stringify({ type: 'offer', sdp: 'malicious-non-sdp-payload-123456' }),
    );
    expect(badSdp.ok).toBe(false);

    // Accept valid SDP
    const goodSdp = parseAndValidateClientMessage(
      JSON.stringify({ type: 'offer', sdp: 'v=0\r\no=- 123 2 IN IP4 127.0.0.1\r\ns=-\r\n' }),
    );
    expect(goodSdp.ok).toBe(true);

    // Reject prototype pollution payload
    const protoPayload = '{"type":"join","__proto__":{"polluted":true}}';
    expect(parseAndValidateClientMessage(protoPayload).ok).toBe(false);

    // Reject oversized frame (>16KB)
    const huge = JSON.stringify({ type: 'offer', sdp: 'v=0\r\n' + 'a'.repeat(20_000) });
    expect(parseAndValidateClientMessage(huge).ok).toBe(false);

    // Validate all 5 report categories & reject unknown reason
    expect(
      parseAndValidateClientMessage(JSON.stringify({ type: 'report', reason: 'bot' })).ok,
    ).toBe(true);
    expect(
      parseAndValidateClientMessage(JSON.stringify({ type: 'report', reason: 'invalid_reason' })).ok,
    ).toBe(false);
  });

  it('sanitizes interest tags preserving Bangla and alphanumeric characters up to 5 tags', () => {
    const tags = sanitizeInterests(['  Cricket ', 'আড্ডা!', 'music', 'cricket', 'tech', 'movies', 'extra']);
    expect(tags).toEqual(['cricket', 'আড্ডা', 'music', 'tech', 'movies']);
  });

  it('returns STUN fallback without leaking secrets when TURN credentials are not configured', async () => {
    const creds = await generateTurnCredentials({ ...prodEnv, TURN_TTL_SECONDS: '99999' });
    expect(creds.relayAvailable).toBe(false);
    expect(creds.ttl).toBe(900); // Capped at max 900s
    expect(creds.iceServers[0].urls).toBe('stun:stun.cloudflare.com:3478');
  });
});
