import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { ModerationStore, type SqlStorageLike } from '../src/moderation';

function createRealSqliteAdapter(): SqlStorageLike {
  const db = new DatabaseSync(':memory:');
  return {
    exec(query: string, ...bindings: unknown[]) {
      if (bindings.length === 0) {
        // Multi-statement DDL or parameterless query
        const trimmed = query.trim().toUpperCase();
        if (trimmed.startsWith('SELECT')) {
          const stmt = db.prepare(query);
          const rows = stmt.all() as Record<string, unknown>[];
          return { toArray: () => rows };
        }
        db.exec(query);
        return { toArray: () => [] };
      }
      const stmt = db.prepare(query);
      if (query.trim().toUpperCase().startsWith('SELECT')) {
        const rows = stmt.all(...(bindings as (string | number | null)[])) as Record<
          string,
          unknown
        >[];
        return { toArray: () => rows };
      }
      stmt.run(...(bindings as (string | number | null)[]));
      return { toArray: () => [] };
    },
  };
}

describe('ModerationStore (Real SQLite Durable Object Engine)', () => {
  it('deduplicates repeated reports from a single user and triggers 24h auto-ban at 3 distinct reporters', () => {
    const store = new ModerationStore(createRealSqliteAdapter());
    const now = 1_750_000_000_000;

    // Reporter 1 spams 3 reports -> still only 1 unique reporter, NOT banned
    expect(
      store.recordReport({
        targetIpHash: 'offender_hash',
        reporterIpHash: 'reporter_1',
        targetClientId: 'cid-offender',
        reason: 'nudity',
        nowMs: now,
      }),
    ).toEqual({ recorded: true, uniqueReporters: 1, bannedNow: false });

    expect(
      store.recordReport({
        targetIpHash: 'offender_hash',
        reporterIpHash: 'reporter_1',
        targetClientId: 'cid-offender',
        reason: 'harassment',
        nowMs: now + 1000,
      }),
    ).toEqual({ recorded: true, uniqueReporters: 1, bannedNow: false });

    // Self-report from offender's own IP is rejected
    expect(
      store.recordReport({
        targetIpHash: 'offender_hash',
        reporterIpHash: 'offender_hash',
        targetClientId: 'cid-offender',
        reason: 'spam',
        nowMs: now + 2000,
      }).recorded,
    ).toBe(false);

    // Reporter 2 reports -> 2 unique reporters, still not banned
    expect(
      store.recordReport({
        targetIpHash: 'offender_hash',
        reporterIpHash: 'reporter_2',
        targetClientId: 'cid-offender',
        reason: 'nudity',
        nowMs: now + 3000,
      }),
    ).toEqual({ recorded: true, uniqueReporters: 2, bannedNow: false });

    // Reporter 3 reports -> crosses threshold (3) -> 24h ban triggered!
    const third = store.recordReport({
      targetIpHash: 'offender_hash',
      reporterIpHash: 'reporter_3',
      targetClientId: 'cid-offender',
      reason: 'nudity',
      nowMs: now + 4000,
    });
    expect(third.bannedNow).toBe(true);
    expect(third.uniqueReporters).toBe(3);

    const activeBan = store.getBanStatus('offender_hash', now + 10_000);
    expect(activeBan.banned).toBe(true);
    expect(activeBan.expiresAt).toBe(now + 4000 + 24 * 3600 * 1000);

    // After 25 hours, ban automatically expires
    const afterExpiry = store.getBanStatus('offender_hash', now + 25 * 3600 * 1000);
    expect(afterExpiry.banned).toBe(false);
  });

  it('escalates repeat offenders from 24h to 72h on second ban', () => {
    const store = new ModerationStore(createRealSqliteAdapter());
    const t0 = 1_750_000_000_000;

    for (const r of ['r1', 'r2', 'r3']) {
      store.recordReport({
        targetIpHash: 'repeat_offender',
        reporterIpHash: r,
        targetClientId: 'cid',
        reason: 'harassment',
        nowMs: t0,
      });
    }

    // Move past first 24h ban expiry, new report arrives -> escalates to 72h (3x)
    const t1 = t0 + 26 * 3600 * 1000;
    const secondBan = store.recordReport({
      targetIpHash: 'repeat_offender',
      reporterIpHash: 'r4',
      targetClientId: 'cid',
      reason: 'harassment',
      nowMs: t1,
    });
    expect(secondBan.bannedNow).toBe(true);
    expect(secondBan.banExpiresAt).toBe(t1 + 72 * 3600 * 1000);
  });

  it('enforces per-bucket HTTP rate limits and resets after window expires', () => {
    const store = new ModerationStore(createRealSqliteAdapter());
    const t0 = 1_750_000_000_000;

    expect(store.checkRateLimit('turn:ip1', 2, 60_000, t0).allowed).toBe(true);
    expect(store.checkRateLimit('turn:ip1', 2, 60_000, t0 + 100).allowed).toBe(true);
    const blocked = store.checkRateLimit('turn:ip1', 2, 60_000, t0 + 200);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);

    // After 61s window resets
    expect(store.checkRateLimit('turn:ip1', 2, 60_000, t0 + 61_000).allowed).toBe(true);
  });

  it('purges records older than retention window (7-30 days privacy compliance)', () => {
    const store = new ModerationStore(createRealSqliteAdapter());
    const oldTime = 1_750_000_000_000;
    const after15Days = oldTime + 15 * 24 * 3600 * 1000;

    store.recordReport({
      targetIpHash: 'old_target',
      reporterIpHash: 'old_reporter',
      targetClientId: 'cid',
      reason: 'spam',
      nowMs: oldTime,
    });

    store.purgeExpiredData(after15Days, 14);

    // New report at day 15 should see uniqueReporters === 1 because day-0 report was purged
    const fresh = store.recordReport({
      targetIpHash: 'old_target',
      reporterIpHash: 'new_reporter',
      targetClientId: 'cid',
      reason: 'spam',
      nowMs: after15Days,
    });
    expect(fresh.uniqueReporters).toBe(1);
  });
});
