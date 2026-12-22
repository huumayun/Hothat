import type { Env } from './types';

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface TurnCredentialsResponse {
  iceServers: IceServerConfig[];
  ttl: number;
  relayAvailable: boolean;
}

const DEFAULT_STUN_SERVERS: IceServerConfig[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
];

/**
 * Generates short-lived ICE/TURN credentials from Cloudflare Calls TURN API.
 * Never exposes `CF_TURN_API_TOKEN` or `CF_TURN_KEY_ID` to the frontend.
 * Falls back cleanly to Cloudflare STUN when TURN secrets are not set (e.g. local dev).
 */
export async function generateTurnCredentials(env: Env): Promise<TurnCredentialsResponse> {
  const requestedTtl = Number.parseInt(env.TURN_TTL_SECONDS || '600', 10);
  // Enforce short TTL (between 60s and 900s) to prevent credential abuse
  const ttl = Number.isFinite(requestedTtl) ? Math.min(900, Math.max(60, requestedTtl)) : 600;

  const keyId = env.CF_TURN_KEY_ID?.trim();
  const apiToken = env.CF_TURN_API_TOKEN?.trim();

  if (!keyId || !apiToken) {
    return {
      iceServers: DEFAULT_STUN_SERVERS,
      ttl,
      relayAvailable: false,
    };
  }

  try {
    const resp = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ttl }),
      },
    );

    if (!resp.ok) {
      return {
        iceServers: DEFAULT_STUN_SERVERS,
        ttl,
        relayAvailable: false,
      };
    }

    const data = (await resp.json()) as {
      iceServers?: IceServerConfig | IceServerConfig[];
    };

    if (!data.iceServers) {
      return {
        iceServers: DEFAULT_STUN_SERVERS,
        ttl,
        relayAvailable: false,
      };
    }

    const normalized = Array.isArray(data.iceServers) ? data.iceServers : [data.iceServers];
    return {
      iceServers: normalized,
      ttl,
      relayAvailable: true,
    };
  } catch {
    return {
      iceServers: DEFAULT_STUN_SERVERS,
      ttl,
      relayAvailable: false,
    };
  }
}
