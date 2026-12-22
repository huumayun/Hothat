export interface Env {
  MATCHMAKER: DurableObjectNamespace;
  DEV_MODE?: string;
  ENFORCE_BD_ONLY?: string;
  ALLOWED_ORIGINS?: string;
  REPORT_BAN_THRESHOLD?: string;
  BAN_DURATION_HOURS?: string;
  DATA_RETENTION_DAYS?: string;
  TURN_TTL_SECONDS?: string;
  MAX_CONNECTIONS_PER_IP?: string;

  // Secrets (set via `wrangler secret put` in production)
  IP_HASH_SECRET?: string;
  SESSION_SIGNING_SECRET?: string;
  TURNSTILE_SECRET_KEY?: string;
  CF_TURN_KEY_ID?: string;
  CF_TURN_API_TOKEN?: string;
}

export type ReportReason = 'nudity' | 'harassment' | 'underage' | 'spam' | 'bot';

export interface SessionClaims {
  /** Ephemeral server-verified client ID */
  cid: string;
  /** HMAC-SHA256 hash of client IP */
  iph: string;
  /** Allowed Origin bound to this session */
  org: string;
  /** Issued-at epoch seconds */
  iat: number;
  /** Expiry epoch seconds */
  exp: number;
}

/**
 * State stored in WebSocket Hibernation attachment (`serializeAttachment`)
 * so Durable Object memory eviction never loses matchmaking or security context.
 */
export interface ClientAttachment {
  socketId: string;
  clientId: string;
  ipHash: string;
  connectedAt: number;
  inQueue: boolean;
  joinedQueueAt: number;
  interests: string[];
  partnerSocketId: string | null;
  matchId: string | null;
  /** Ring buffer of recent partner ipHashes/clientIds to avoid instant rematches */
  recentPartners: string[];
  /** Grace-window snapshot of last partner so "disconnect-before-report" evasion fails */
  lastPartner: {
    ipHash: string;
    clientId: string;
    endedAt: number;
    matchId: string;
  } | null;
  /** Per-connection sliding window rate limiting */
  rateWindowStart: number;
  msgCountInWindow: number;
  nextWindowStart: number;
  nextCountInWindow: number;
  reportCountTotal: number;
}

export type ClientToServerMessage =
  | { type: 'join'; id?: string; interests?: string[] }
  | { type: 'offer'; sdp: string }
  | { type: 'answer'; sdp: string }
  | {
      type: 'ice';
      candidate: {
        candidate: string;
        sdpMid?: string | null;
        sdpMLineIndex?: number | null;
        usernameFragment?: string | null;
      } | null;
    }
  | { type: 'next'; interests?: string[] }
  | { type: 'stop' }
  | { type: 'block' }
  | { type: 'report'; reason: ReportReason; details?: string }
  | { type: 'ping' };

export type ServerToClientMessage =
  | { type: 'welcome'; onlineCount: number; clientId: string }
  | { type: 'online-count'; count: number }
  | { type: 'queued'; interests: string[] }
  | { type: 'matched'; initiator: boolean; matchId: string; commonInterests: string[] }
  | { type: 'offer'; sdp: string }
  | { type: 'answer'; sdp: string }
  | {
      type: 'ice';
      candidate: {
        candidate: string;
        sdpMid?: string | null;
        sdpMLineIndex?: number | null;
        usernameFragment?: string | null;
      } | null;
    }
  | { type: 'partner-left' }
  | { type: 'stopped' }
  | { type: 'blocked-ack' }
  | { type: 'report-ack'; blockedPartner: boolean; bannedTarget: boolean }
  | { type: 'banned'; expiresAt: number; reason: string }
  | { type: 'error'; code: string; message: string }
  | { type: 'pong'; ts: number };
