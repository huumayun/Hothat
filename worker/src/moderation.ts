import type { ReportReason } from './types';

/**
 * Minimal SQLite cursor/storage interface matching Cloudflare Durable Object `ctx.storage.sql`
 * while also allowing fast in-memory adapter testing in Vitest.
 */
export interface SqlCursorLike {
  toArray(): Record<string, unknown>[];
}

export interface SqlStorageLike {
  exec(query: string, ...bindings: unknown[]): SqlCursorLike;
}

export interface BanStatus {
  banned: boolean;
  expiresAt?: number;
  reason?: string;
  banCount?: number;
}

export interface RecordReportInput {
  targetIpHash: string;
  reporterIpHash: string;
  targetClientId: string;
  reason: ReportReason;
  nowMs?: number;
  banThreshold?: number;
  baseBanHours?: number;
}

export interface RecordReportResult {
  recorded: boolean;
  uniqueReporters: number;
  bannedNow: boolean;
  banExpiresAt?: number;
}

export class ModerationStore {
  private readonly sql: SqlStorageLike;

  constructor(sql: SqlStorageLike) {
    this.sql = sql;
    this.initSchema();
  }

  private initSchema(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS reports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        target_ip_hash TEXT NOT NULL,
        reporter_ip_hash TEXT NOT NULL,
        target_client_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE(target_ip_hash, reporter_ip_hash)
      );
    `);
    this.sql.exec(`
      CREATE INDEX IF NOT EXISTS idx_reports_target ON reports(target_ip_hash, created_at);
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS bans (
        ip_hash TEXT PRIMARY KEY,
        ban_count INTEGER NOT NULL DEFAULT 1,
        reason TEXT NOT NULL,
        banned_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS rate_limits (
        bucket_key TEXT PRIMARY KEY,
        hit_count INTEGER NOT NULL,
        window_start INTEGER NOT NULL
      );
    `);
  }

  public getBanStatus(ipHash: string, nowMs = Date.now()): BanStatus {
    const rows = this.sql
      .exec(
        `SELECT ban_count, reason, expires_at FROM bans WHERE ip_hash = ? LIMIT 1`,
        ipHash,
      )
      .toArray();

    if (rows.length === 0) {
      return { banned: false };
    }

    const row = rows[0];
    const expiresAt = Number(row.expires_at);
    if (expiresAt <= nowMs) {
      return { banned: false, banCount: Number(row.ban_count) };
    }

    return {
      banned: true,
      expiresAt,
      reason: String(row.reason),
      banCount: Number(row.ban_count),
    };
  }

  /**
   * Records an abuse report keyed by unique `(target_ip_hash, reporter_ip_hash)`
   * so one malicious user cannot spam-ban someone from a single network.
   * Escalates temporary ban duration for repeat offenders (24h -> 72h -> 168h).
   */
  public recordReport(input: RecordReportInput): RecordReportResult {
    const nowMs = input.nowMs ?? Date.now();
    const threshold = Math.max(2, input.banThreshold ?? 3);
    const baseBanHours = Math.max(1, input.baseBanHours ?? 24);

    if (!input.targetIpHash || !input.reporterIpHash) {
      return { recorded: false, uniqueReporters: 0, bannedNow: false };
    }

    // Prevent self-reporting from the exact same IP hash from inflating unique reporter count
    if (input.targetIpHash === input.reporterIpHash) {
      return { recorded: false, uniqueReporters: 0, bannedNow: false };
    }

    this.sql.exec(
      `INSERT INTO reports (target_ip_hash, reporter_ip_hash, target_client_id, reason, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(target_ip_hash, reporter_ip_hash)
       DO UPDATE SET reason = excluded.reason, created_at = excluded.created_at`,
      input.targetIpHash,
      input.reporterIpHash,
      input.targetClientId,
      input.reason,
      nowMs,
    );

    const lookbackMs = nowMs - 7 * 24 * 60 * 60 * 1000; // 7-day rolling report window
    const countRows = this.sql
      .exec(
        `SELECT COUNT(*) AS cnt FROM reports WHERE target_ip_hash = ? AND created_at >= ?`,
        input.targetIpHash,
        lookbackMs,
      )
      .toArray();

    const uniqueReporters = Number(countRows[0]?.cnt ?? 0);
    if (uniqueReporters < threshold) {
      return { recorded: true, uniqueReporters, bannedNow: false };
    }

    // Check prior ban history for repeat-offender escalation
    const existingBan = this.sql
      .exec(`SELECT ban_count, expires_at FROM bans WHERE ip_hash = ? LIMIT 1`, input.targetIpHash)
      .toArray();

    const alreadyActive =
      existingBan.length > 0 && Number(existingBan[0].expires_at) > nowMs;
    if (alreadyActive) {
      return {
        recorded: true,
        uniqueReporters,
        bannedNow: true,
        banExpiresAt: Number(existingBan[0].expires_at),
      };
    }

    const nextBanCount = existingBan.length > 0 ? Number(existingBan[0].ban_count) + 1 : 1;
    const multiplier = nextBanCount === 1 ? 1 : nextBanCount === 2 ? 3 : 7;
    const expiresAt = nowMs + baseBanHours * multiplier * 60 * 60 * 1000;

    this.sql.exec(
      `INSERT INTO bans (ip_hash, ban_count, reason, banned_at, expires_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(ip_hash)
       DO UPDATE SET ban_count = excluded.ban_count,
                     reason = excluded.reason,
                     banned_at = excluded.banned_at,
                     expires_at = excluded.expires_at`,
      input.targetIpHash,
      nextBanCount,
      input.reason,
      nowMs,
      expiresAt,
    );

    return {
      recorded: true,
      uniqueReporters,
      bannedNow: true,
      banExpiresAt: expiresAt,
    };
  }

  /**
   * Sliding/fixed-window atomic rate limiter stored in Durable Object SQLite.
   */
  public checkRateLimit(
    bucketKey: string,
    maxRequests: number,
    windowMs: number,
    nowMs = Date.now(),
  ): { allowed: boolean; remaining: number; retryAfterSec: number } {
    const rows = this.sql
      .exec(
        `SELECT hit_count, window_start FROM rate_limits WHERE bucket_key = ? LIMIT 1`,
        bucketKey,
      )
      .toArray();

    if (rows.length === 0 || nowMs - Number(rows[0].window_start) >= windowMs) {
      this.sql.exec(
        `INSERT INTO rate_limits (bucket_key, hit_count, window_start)
         VALUES (?, 1, ?)
         ON CONFLICT(bucket_key)
         DO UPDATE SET hit_count = 1, window_start = excluded.window_start`,
        bucketKey,
        nowMs,
      );
      return { allowed: true, remaining: Math.max(0, maxRequests - 1), retryAfterSec: 0 };
    }

    const currentHits = Number(rows[0].hit_count);
    const windowStart = Number(rows[0].window_start);
    if (currentHits >= maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((windowStart + windowMs - nowMs) / 1000));
      return { allowed: false, remaining: 0, retryAfterSec };
    }

    const nextHits = currentHits + 1;
    this.sql.exec(
      `UPDATE rate_limits SET hit_count = ? WHERE bucket_key = ?`,
      nextHits,
      bucketKey,
    );
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - nextHits),
      retryAfterSec: 0,
    };
  }

  /**
   * Enforces 7–30 day privacy retention commitment by purging old reports,
   * expired ban history, and stale rate-limit buckets.
   */
  public purgeExpiredData(nowMs = Date.now(), retentionDays = 14): void {
    const safeDays = Math.min(30, Math.max(7, retentionDays));
    const cutoffMs = nowMs - safeDays * 24 * 60 * 60 * 1000;
    const rateCutoffMs = nowMs - 2 * 60 * 60 * 1000;

    this.sql.exec(`DELETE FROM reports WHERE created_at < ?`, cutoffMs);
    this.sql.exec(`DELETE FROM bans WHERE expires_at < ?`, cutoffMs);
    this.sql.exec(`DELETE FROM rate_limits WHERE window_start < ?`, rateCutoffMs);
  }
}
