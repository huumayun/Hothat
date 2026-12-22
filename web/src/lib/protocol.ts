export type ReportReason = 'nudity' | 'harassment' | 'underage' | 'spam' | 'bot';

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface SessionInitResponse {
  sessionToken: string;
  clientId: string;
  expiresAt: number;
  demoMode?: boolean;
}

export interface TurnResponse {
  iceServers: IceServerConfig[];
  ttl: number;
  relayAvailable: boolean;
}

export type ClientSignal =
  | { type: 'join'; id?: string; interests?: string[] }
  | { type: 'offer'; sdp: string }
  | { type: 'answer'; sdp: string }
  | {
      type: 'ice';
      candidate: RTCIceCandidateInit | null;
    }
  | { type: 'next'; interests?: string[] }
  | { type: 'stop' }
  | { type: 'block' }
  | { type: 'report'; reason: ReportReason; details?: string }
  | { type: 'ping' };

export type ServerSignal =
  | { type: 'welcome'; onlineCount: number; clientId: string }
  | { type: 'online-count'; count: number }
  | { type: 'queued'; interests: string[] }
  | { type: 'matched'; initiator: boolean; matchId: string; commonInterests: string[] }
  | { type: 'offer'; sdp: string }
  | { type: 'answer'; sdp: string }
  | { type: 'ice'; candidate: RTCIceCandidateInit | null }
  | { type: 'partner-left' }
  | { type: 'stopped' }
  | { type: 'blocked-ack' }
  | { type: 'report-ack'; blockedPartner: boolean; bannedTarget: boolean }
  | { type: 'banned'; expiresAt: number; reason: string }
  | { type: 'error'; code: string; message: string }
  | { type: 'pong'; ts: number };

export function getApiBaseUrl(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  const host = window.location.hostname;
  if (host === 'localhost' || host === '127.0.0.1') {
    return 'http://localhost:8787';
  }
  return window.location.origin;
}

export function isStaticPreviewHost(): boolean {
  const configured = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
  if (configured) return false;
  return window.location.hostname.endsWith('.github.io');
}

export function buildWsUrl(sessionToken: string, testIp?: string): string {
  const base = getApiBaseUrl();
  const wsBase = base.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
  const params = new URLSearchParams({ token: sessionToken });
  if (testIp && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    params.set('testIp', testIp);
  }
  return `${wsBase}/ws?${params.toString()}`;
}

export function getTestIpParam(): string | undefined {
  if (window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    return undefined;
  }
  const val = new URLSearchParams(window.location.search).get('testIp');
  return val && /^[0-9a-fA-F:.]{3,45}$/.test(val) ? val : undefined;
}
