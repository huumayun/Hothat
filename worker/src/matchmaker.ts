import { DurableObject } from 'cloudflare:workers';
import { ModerationStore } from './moderation';
import {
  isDevMode,
  parseAndValidateClientMessage,
  REPORT_GRACE_WINDOW_MS,
} from './security';
import type {
  ClientAttachment,
  Env,
  ServerToClientMessage,
} from './types';

const RECENT_PARTNERS_LIMIT = 8;
const WS_MSG_WINDOW_MS = 10_000;
const WS_MAX_MSGS_PER_WINDOW = 60;
const NEXT_WINDOW_MS = 60_000;
const MAX_NEXT_PER_WINDOW = 20;
const MAX_REPORTS_PER_CONNECTION = 10;
const ALARM_INTERVAL_MS = 12 * 60 * 60 * 1000; // 12 hours

export class MatchmakerDO extends DurableObject<Env> {
  private readonly moderation: ModerationStore;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.moderation = new ModerationStore(ctx.storage.sql);
  }

  private async ensureRetentionAlarm(): Promise<void> {
    const existing = await this.ctx.storage.getAlarm();
    if (!existing) {
      await this.ctx.storage.setAlarm(Date.now() + ALARM_INTERVAL_MS);
    }
  }

  override async alarm(): Promise<void> {
    const retentionDays = Number.parseInt(this.env.DATA_RETENTION_DAYS || '14', 10) || 14;
    this.moderation.purgeExpiredData(Date.now(), retentionDays);
    await this.ctx.storage.setAlarm(Date.now() + ALARM_INTERVAL_MS);
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    await this.ensureRetentionAlarm();

    // Internal RPC endpoints invoked only by the Worker front-door
    if (url.pathname === '/internal/preflight' && request.method === 'POST') {
      const body = (await request.json()) as {
        ipHash: string;
        bucket: string;
        limit: number;
        windowMs: number;
      };
      const rl = this.moderation.checkRateLimit(
        `${body.bucket}:${body.ipHash}`,
        body.limit,
        body.windowMs,
      );
      if (!rl.allowed) {
        return Response.json(
          { allowed: false, reason: 'rate_limited', retryAfterSec: rl.retryAfterSec },
          { status: 429 },
        );
      }
      const ban = this.moderation.getBanStatus(body.ipHash);
      if (ban.banned) {
        return Response.json(
          {
            allowed: false,
            reason: 'banned',
            expiresAt: ban.expiresAt,
            banReason: ban.reason,
          },
          { status: 403 },
        );
      }
      return Response.json({ allowed: true });
    }

    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket Upgrade', { status: 426 });
      }

      const clientId = request.headers.get('X-Verified-Client-Id') || crypto.randomUUID();
      const ipHash = request.headers.get('X-Verified-Ip-Hash') || '';

      if (!ipHash) {
        return new Response('Missing verified IP context', { status: 403 });
      }

      const ban = this.moderation.getBanStatus(ipHash);
      if (ban.banned) {
        return Response.json(
          { error: 'banned', expiresAt: ban.expiresAt, reason: ban.reason },
          { status: 403 },
        );
      }

      // Enforce per-IP concurrent connection cap to block single-IP Sybil queue flooding
      const maxConns =
        Number.parseInt(this.env.MAX_CONNECTIONS_PER_IP || '4', 10) || (isDevMode(this.env) ? 8 : 4);
      const effectiveMaxConns = isDevMode(this.env) ? Math.max(maxConns, 8) : maxConns;

      const activeForIp = this.getAllSockets().filter((s) => s.att.ipHash === ipHash);
      if (activeForIp.length >= effectiveMaxConns) {
        return new Response('Too many concurrent connections from this network', { status: 429 });
      }

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      const socketId = crypto.randomUUID();
      const now = Date.now();

      const attachment: ClientAttachment = {
        socketId,
        clientId,
        ipHash,
        connectedAt: now,
        inQueue: false,
        joinedQueueAt: 0,
        interests: [],
        partnerSocketId: null,
        matchId: null,
        recentPartners: [],
        lastPartner: null,
        rateWindowStart: now,
        msgCountInWindow: 0,
        nextWindowStart: now,
        nextCountInWindow: 0,
        reportCountTotal: 0,
      };

      this.ctx.acceptWebSocket(server, [socketId]);
      server.serializeAttachment(attachment);

      const onlineCount = this.ctx.getWebSockets().length;
      this.send(server, { type: 'welcome', onlineCount, clientId });
      this.broadcastOnlineCount();

      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response('Not Found', { status: 404 });
  }

  private getAllSockets(): Array<{ ws: WebSocket; att: ClientAttachment }> {
    const out: Array<{ ws: WebSocket; att: ClientAttachment }> = [];
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as ClientAttachment | null;
      if (att && att.socketId) {
        out.push({ ws, att });
      }
    }
    return out;
  }

  private findSocketById(socketId: string | null): { ws: WebSocket; att: ClientAttachment } | null {
    if (!socketId) return null;
    const tagged = this.ctx.getWebSockets(socketId);
    for (const ws of tagged) {
      const att = ws.deserializeAttachment() as ClientAttachment | null;
      if (att && att.socketId === socketId) {
        return { ws, att };
      }
    }
    return null;
  }

  private saveAttachment(ws: WebSocket, att: ClientAttachment): void {
    ws.serializeAttachment(att);
  }

  private send(ws: WebSocket, msg: ServerToClientMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // Socket already closing
    }
  }

  private broadcastOnlineCount(): void {
    const sockets = this.ctx.getWebSockets();
    const payload = JSON.stringify({
      type: 'online-count',
      count: sockets.length,
    } satisfies ServerToClientMessage);
    for (const ws of sockets) {
      try {
        ws.send(payload);
      } catch {
        // Ignore closing socket
      }
    }
  }

  private rememberRecentPartner(att: ClientAttachment, partnerKey: string): void {
    const blocked = att.recentPartners.filter((k) => k.startsWith('blocked:'));
    const normal = att.recentPartners.filter((k) => !k.startsWith('blocked:') && k !== partnerKey);
    normal.push(partnerKey);
    while (normal.length > RECENT_PARTNERS_LIMIT) {
      normal.shift();
    }
    // Keep up to 32 permanent session blocks + recent ring buffer
    att.recentPartners = [...blocked.slice(-32), ...normal];
  }

  private rememberBlockedPartner(att: ClientAttachment, ipHash: string, clientId: string): void {
    const b1 = `blocked:${ipHash}`;
    const b2 = `blocked:${clientId}`;
    if (!att.recentPartners.includes(b1)) att.recentPartners.push(b1);
    if (!att.recentPartners.includes(b2)) att.recentPartners.push(b2);
  }

  /**
   * Cleanly breaks an active pairing between `me` and `partner`, recording a
   * grace-window snapshot so a disconnected abuser can still be reported.
   */
  private unpair(
    me: { ws: WebSocket; att: ClientAttachment },
    notifyPartner: boolean,
  ): void {
    const partnerId = me.att.partnerSocketId;
    const activeMatchId = me.att.matchId || '';
    me.att.partnerSocketId = null;
    me.att.matchId = null;
    me.att.inQueue = false;

    if (!partnerId) {
      this.saveAttachment(me.ws, me.att);
      return;
    }

    const partner = this.findSocketById(partnerId);
    const now = Date.now();

    if (partner) {
      const mePartnerKey = `${partner.att.ipHash}:${partner.att.clientId}`;
      const partnerMeKey = `${me.att.ipHash}:${me.att.clientId}`;

      this.rememberRecentPartner(me.att, mePartnerKey);
      this.rememberRecentPartner(partner.att, partnerMeKey);

      me.att.lastPartner = {
        ipHash: partner.att.ipHash,
        clientId: partner.att.clientId,
        endedAt: now,
        matchId: activeMatchId,
      };
      partner.att.lastPartner = {
        ipHash: me.att.ipHash,
        clientId: me.att.clientId,
        endedAt: now,
        matchId: activeMatchId,
      };

      if (partner.att.partnerSocketId === me.att.socketId) {
        partner.att.partnerSocketId = null;
        partner.att.matchId = null;
      }
      this.saveAttachment(partner.ws, partner.att);

      if (notifyPartner) {
        this.send(partner.ws, { type: 'partner-left' });
      }
    }

    this.saveAttachment(me.ws, me.att);
  }

  private tryMatch(
    me: { ws: WebSocket; att: ClientAttachment },
    allowInterestFallback = false,
  ): void {
    // Re-check ban status before placing in queue or matching
    const ban = this.moderation.getBanStatus(me.att.ipHash);
    if (ban.banned) {
      this.send(me.ws, {
        type: 'banned',
        expiresAt: ban.expiresAt || Date.now() + 86_400_000,
        reason: ban.reason || 'community_reports',
      });
      try {
        me.ws.close(4003, 'Temporarily banned');
      } catch {
        // ignore
      }
      return;
    }

    // If already paired, unpair first so duplicate joins/next never corrupt state
    if (me.att.partnerSocketId) {
      this.unpair(me, true);
    }

    const candidates = this.getAllSockets()
      .filter(
        (c) =>
          c.att.socketId !== me.att.socketId &&
          c.att.inQueue &&
          c.att.partnerSocketId === null &&
          c.att.clientId !== me.att.clientId,
      )
      .sort((a, b) => a.att.joinedQueueAt - b.att.joinedQueueAt);

    const isBlockedPair = (c: { att: ClientAttachment }): boolean =>
      me.att.recentPartners.includes(`blocked:${c.att.ipHash}`) ||
      me.att.recentPartners.includes(`blocked:${c.att.clientId}`) ||
      c.att.recentPartners.includes(`blocked:${me.att.ipHash}`) ||
      c.att.recentPartners.includes(`blocked:${me.att.clientId}`);

    const getCommonInterests = (c: { att: ClientAttachment }): string[] => {
      if (me.att.interests.length === 0 || c.att.interests.length === 0) return [];
      return me.att.interests.filter((tag) => c.att.interests.includes(tag));
    };

    const meKey = `${me.att.ipHash}:${me.att.clientId}`;
    const isFreshPair = (c: { att: ClientAttachment }): boolean => {
      const cKey = `${c.att.ipHash}:${c.att.clientId}`;
      return !me.att.recentPartners.includes(cKey) && !c.att.recentPartners.includes(meKey);
    };

    // Pass 1: Shared interest match (highest priority, fresh non-blocked partner)
    let chosen =
      me.att.interests.length > 0
        ? candidates.find(
            (c) => !isBlockedPair(c) && isFreshPair(c) && getCommonInterests(c).length > 0,
          )
        : undefined;

    // Pass 2: Shared interest match even if recently seen (non-blocked)
    if (!chosen && me.att.interests.length > 0) {
      chosen = candidates.find(
        (c) => !isBlockedPair(c) && getCommonInterests(c).length > 0,
      );
    }

    const now = Date.now();
    const shouldWaitBrieflyForInterestMatch =
      !chosen &&
      !allowInterestFallback &&
      me.att.interests.length > 0 &&
      !candidates.some((c) => c.att.interests.length === 0 || now - c.att.joinedQueueAt >= 2500);

    if (shouldWaitBrieflyForInterestMatch) {
      me.att.inQueue = true;
      me.att.joinedQueueAt = now;
      this.saveAttachment(me.ws, me.att);
      this.send(me.ws, { type: 'queued', interests: me.att.interests });

      const targetSocketId = me.att.socketId;
      this.ctx.waitUntil(
        new Promise<void>((resolve) => setTimeout(resolve, 2500)).then(() => {
          const refreshed = this.findSocketById(targetSocketId);
          if (refreshed && refreshed.att.inQueue && refreshed.att.partnerSocketId === null) {
            this.tryMatch(refreshed, true);
          }
        }),
      );
      return;
    }

    // Pass 3: Fallback to anyone fresh & non-blocked ("Interest match, kauke na paile je kono karo sathe")
    if (!chosen) {
      chosen = candidates.find((c) => !isBlockedPair(c) && isFreshPair(c));
    }

    // Pass 4: Fallback when queue is tiny — allow non-blocked recent partner rather than hanging
    if (!chosen) {
      chosen = candidates.find((c) => !isBlockedPair(c));
    }

    if (!chosen) {
      me.att.inQueue = true;
      me.att.joinedQueueAt = me.att.joinedQueueAt || now;
      this.saveAttachment(me.ws, me.att);
      this.send(me.ws, { type: 'queued', interests: me.att.interests });
      return;
    }

    const commonInterests = getCommonInterests(chosen);
    const matchId = crypto.randomUUID();
    me.att.inQueue = false;
    me.att.joinedQueueAt = 0;
    me.att.partnerSocketId = chosen.att.socketId;
    me.att.matchId = matchId;

    chosen.att.inQueue = false;
    chosen.att.joinedQueueAt = 0;
    chosen.att.partnerSocketId = me.att.socketId;
    chosen.att.matchId = matchId;

    this.saveAttachment(me.ws, me.att);
    this.saveAttachment(chosen.ws, chosen.att);

    // One peer is initiator (creates WebRTC offer + DataChannel), other waits for offer
    this.send(chosen.ws, { type: 'matched', initiator: true, matchId, commonInterests });
    this.send(me.ws, { type: 'matched', initiator: false, matchId, commonInterests });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const att = ws.deserializeAttachment() as ClientAttachment | null;
    if (!att) {
      ws.close(1008, 'Missing session state');
      return;
    }

    const now = Date.now();
    // Per-socket sliding window flood protection
    if (now - att.rateWindowStart >= WS_MSG_WINDOW_MS) {
      att.rateWindowStart = now;
      att.msgCountInWindow = 0;
    }
    att.msgCountInWindow += 1;
    if (att.msgCountInWindow > WS_MAX_MSGS_PER_WINDOW) {
      this.saveAttachment(ws, att);
      this.send(ws, {
        type: 'error',
        code: 'rate_limited',
        message: 'Too many messages sent too quickly',
      });
      ws.close(1008, 'Rate limit exceeded');
      return;
    }

    const parsed = parseAndValidateClientMessage(message);
    if (!parsed.ok) {
      this.saveAttachment(ws, att);
      this.send(ws, { type: 'error', code: 'invalid_message', message: parsed.error });
      return;
    }

    const me = { ws, att };
    const msg = parsed.msg;

    switch (msg.type) {
      case 'ping': {
        this.saveAttachment(ws, att);
        this.send(ws, { type: 'pong', ts: now });
        return;
      }

      case 'join':
      case 'next': {
        if (msg.interests !== undefined) {
          att.interests = msg.interests;
        }
        if (now - att.nextWindowStart >= NEXT_WINDOW_MS) {
          att.nextWindowStart = now;
          att.nextCountInWindow = 0;
        }
        att.nextCountInWindow += 1;
        if (att.nextCountInWindow > MAX_NEXT_PER_WINDOW) {
          this.saveAttachment(ws, att);
          this.send(ws, {
            type: 'error',
            code: 'next_cooldown',
            message: 'Please wait a few seconds before skipping again.',
          });
          return;
        }
        this.tryMatch(me);
        return;
      }

      case 'stop': {
        this.unpair(me, true);
        this.send(ws, { type: 'stopped' });
        return;
      }

      case 'block': {
        const activePartner = this.findSocketById(att.partnerSocketId);
        if (activePartner) {
          this.rememberBlockedPartner(att, activePartner.att.ipHash, activePartner.att.clientId);
          this.unpair(me, true);
        } else if (
          att.lastPartner &&
          now - att.lastPartner.endedAt <= REPORT_GRACE_WINDOW_MS
        ) {
          this.rememberBlockedPartner(att, att.lastPartner.ipHash, att.lastPartner.clientId);
          att.lastPartner = null;
          this.saveAttachment(ws, att);
        }
        this.send(ws, { type: 'blocked-ack' });
        return;
      }

      case 'offer':
      case 'answer':
      case 'ice': {
        const partner = this.findSocketById(att.partnerSocketId);
        this.saveAttachment(ws, att);
        if (!partner || partner.att.partnerSocketId !== att.socketId) {
          return;
        }
        this.send(partner.ws, msg);
        return;
      }

      case 'report': {
        if (att.reportCountTotal >= MAX_REPORTS_PER_CONNECTION) {
          this.saveAttachment(ws, att);
          this.send(ws, {
            type: 'error',
            code: 'report_limit',
            message: 'Report limit reached for this session.',
          });
          return;
        }

        // Resolve target from either active partner OR grace-window lastPartner (anti-evasion!)
        let targetIpHash: string | null = null;
        let targetClientId: string | null = null;

        const activePartner = this.findSocketById(att.partnerSocketId);
        if (activePartner) {
          targetIpHash = activePartner.att.ipHash;
          targetClientId = activePartner.att.clientId;
          // Immediately disconnect and permanently block rematching in this session
          this.rememberBlockedPartner(att, targetIpHash, targetClientId);
          this.unpair(me, true);
        } else if (
          att.lastPartner &&
          now - att.lastPartner.endedAt <= REPORT_GRACE_WINDOW_MS
        ) {
          targetIpHash = att.lastPartner.ipHash;
          targetClientId = att.lastPartner.clientId;
          this.rememberBlockedPartner(att, targetIpHash, targetClientId);
          att.lastPartner = null;
        }

        if (!targetIpHash || !targetClientId) {
          this.saveAttachment(ws, att);
          this.send(ws, {
            type: 'error',
            code: 'no_reportable_partner',
            message: 'No active or recent partner to report.',
          });
          return;
        }

        att.reportCountTotal += 1;
        this.saveAttachment(ws, att);

        const threshold = Number.parseInt(this.env.REPORT_BAN_THRESHOLD || '3', 10) || 3;
        const banHours = Number.parseInt(this.env.BAN_DURATION_HOURS || '24', 10) || 24;

        const result = this.moderation.recordReport({
          targetIpHash,
          reporterIpHash: att.ipHash,
          targetClientId,
          reason: msg.reason,
          nowMs: now,
          banThreshold: threshold,
          baseBanHours: banHours,
        });

        this.send(ws, {
          type: 'report-ack',
          blockedPartner: true,
          bannedTarget: result.bannedNow,
        });

        // If target just crossed ban threshold, immediately evict all live sockets from that IP hash
        if (result.bannedNow) {
          for (const sock of this.getAllSockets()) {
            if (sock.att.ipHash === targetIpHash) {
              if (sock.att.partnerSocketId) {
                this.unpair(sock, true);
              }
              this.send(sock.ws, {
                type: 'banned',
                expiresAt: result.banExpiresAt || now + banHours * 3_600_000,
                reason: msg.reason,
              });
              try {
                sock.ws.close(4003, 'Temporarily banned due to community reports');
              } catch {
                // ignore
              }
            }
          }
          this.broadcastOnlineCount();
        }
        return;
      }
    }
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as ClientAttachment | null;
    if (att) {
      this.unpair({ ws, att }, true);
    }
    try {
      ws.close();
    } catch {
      // ignore
    }
    this.broadcastOnlineCount();
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as ClientAttachment | null;
    if (att) {
      this.unpair({ ws, att }, true);
    }
    try {
      ws.close(1011, 'WebSocket error');
    } catch {
      // ignore
    }
    this.broadcastOnlineCount();
  }
}
