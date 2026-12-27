import prisma from '../lib/database';

type RateLimitIncrementResult = {
  totalHits: number;
  resetTime: Date;
};

export class PrismaRateLimitStore {
  private windowMs = 60_000;

  constructor(readonly prefix: string) {}

  init(options: { windowMs?: number }): void {
    if (typeof options.windowMs === 'number' && Number.isFinite(options.windowMs)) {
      this.windowMs = options.windowMs;
    }
  }

  async increment(key: string): Promise<RateLimitIncrementResult> {
    const now = new Date();
    const nextResetTime = new Date(now.getTime() + this.windowMs);
    const bucketKey = `${this.prefix}:${key}`;

    const rows = await prisma.$queryRaw<Array<{ totalHits: number | bigint; resetTime: Date }>>`
      WITH cleanup AS (
        DELETE FROM "RateLimitBucket" WHERE "resetTime" <= ${now} RETURNING 1
      )
      INSERT INTO "RateLimitBucket" ("key", "totalHits", "resetTime", "createdAt", "updatedAt")
      VALUES (${bucketKey}, 1, ${nextResetTime}, ${now}, ${now})
      ON CONFLICT ("key") DO UPDATE SET
        "totalHits" = CASE
          WHEN "RateLimitBucket"."resetTime" <= ${now} THEN 1
          ELSE "RateLimitBucket"."totalHits" + 1
        END,
        "resetTime" = CASE
          WHEN "RateLimitBucket"."resetTime" <= ${now} THEN ${nextResetTime}
          ELSE "RateLimitBucket"."resetTime"
        END,
        "updatedAt" = ${now}
      RETURNING "totalHits", "resetTime";
    `;

    const row = rows[0];
    return {
      totalHits: Number(row?.totalHits ?? 1),
      resetTime: row?.resetTime ?? nextResetTime,
    };
  }

  async decrement(key: string): Promise<void> {
    const bucketKey = `${this.prefix}:${key}`;
    await prisma.$executeRaw`
      UPDATE "RateLimitBucket"
      SET "totalHits" = GREATEST("totalHits" - 1, 0), "updatedAt" = ${new Date()}
      WHERE "key" = ${bucketKey};
    `;
  }

  async resetKey(key: string): Promise<void> {
    const bucketKey = `${this.prefix}:${key}`;
    await prisma.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "key" = ${bucketKey};`;
  }
}
