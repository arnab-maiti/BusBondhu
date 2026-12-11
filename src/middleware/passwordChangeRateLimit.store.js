import { prisma } from "../config/database.js";

// Expired rows are removed on startup and periodically afterwards. The
// increment query also treats an expired row as a fresh window, so expiry is
// enforced even if this timer has not run yet.
const CLEANUP_INTERVAL_MS = 15 * 60 * 1000;

// A PostgreSQL-backed Store keeps the counter shared across every Node process
// and makes the increment/decrement operations atomic. The single SQL upsert
// below is the authoritative check: two concurrent requests cannot both read
// the same old count and bypass the limit.
export class PasswordChangeRateLimitStore {
  constructor() {
    this.windowMs = 15 * 60 * 1000;
    this.cleanupTimer = null;
    this.localKeys = false;
    this.prefix = "password-change:";
  }

  init(options) {
    this.windowMs = options?.windowMs ?? this.windowMs;

    this.cleanupTimer = setInterval(() => {
      this.cleanupExpired().catch(() => {});
    }, CLEANUP_INTERVAL_MS);
    this.cleanupTimer.unref?.();

    return this.cleanupExpired();
  }

  now() {
    return new Date();
  }

  async cleanupExpired(now = this.now()) {
    await prisma.$executeRaw`
      DELETE FROM "PasswordChangeRateLimit"
      WHERE "resetTime" <= ${now}::timestamp
    `;
  }

  async get(key) {
    const now = this.now();
    const rows = await prisma.$queryRaw`
      SELECT "totalHits", "resetTime"
      FROM "PasswordChangeRateLimit"
      WHERE "key" = ${key}
        AND "resetTime" > ${now}::timestamp
    `;

    if (rows.length === 0) {
      return undefined;
    }

    return {
      totalHits: Number(rows[0].totalHits),
      resetTime: new Date(rows[0].resetTime),
    };
  }

  async increment(key) {
    const now = this.now();
    const resetTime = new Date(now.getTime() + this.windowMs);

    const rows = await prisma.$queryRaw`
      INSERT INTO "PasswordChangeRateLimit"
        ("key", "totalHits", "resetTime", "createdAt", "updatedAt")
      VALUES (${key}, 1, ${resetTime}::timestamp, ${now}::timestamp, ${now}::timestamp)
      ON CONFLICT ("key") DO UPDATE
      SET
        "totalHits" = CASE
          WHEN "PasswordChangeRateLimit"."resetTime" <= ${now}::timestamp THEN 1
          ELSE "PasswordChangeRateLimit"."totalHits" + 1
        END,
        "resetTime" = CASE
          WHEN "PasswordChangeRateLimit"."resetTime" <= ${now}::timestamp THEN ${resetTime}::timestamp
          ELSE "PasswordChangeRateLimit"."resetTime"
        END,
        "updatedAt" = ${now}::timestamp
      RETURNING "totalHits", "resetTime"
    `;

    return {
      totalHits: Number(rows[0].totalHits),
      resetTime: new Date(rows[0].resetTime),
    };
  }

  async decrement(key) {
    const now = this.now();

    await prisma.$executeRaw`
      UPDATE "PasswordChangeRateLimit"
      SET "totalHits" = GREATEST("totalHits" - 1, 0),
          "updatedAt" = ${now}::timestamp
      WHERE "key" = ${key}
    `;
  }

  async resetKey(key) {
    await prisma.$executeRaw`
      DELETE FROM "PasswordChangeRateLimit"
      WHERE "key" = ${key}
    `;
  }

  async resetAll() {
    await prisma.$executeRaw`DELETE FROM "PasswordChangeRateLimit"`;
  }

  shutdown() {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }
}

export default PasswordChangeRateLimitStore;
