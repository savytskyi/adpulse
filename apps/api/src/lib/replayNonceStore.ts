import prisma from './database';

type InMemoryReplayStore = Map<string, number>;

const inMemoryReplayNonces: InMemoryReplayStore = new Map();

function pruneInMemoryStore(now: number) {
  inMemoryReplayNonces.forEach((expiresAt, key) => {
    if (expiresAt <= now) {
      inMemoryReplayNonces.delete(key);
    }
  });
}

export function shouldUseDatabaseReplayStore() {
  return process.env.NODE_ENV === 'production' || process.env.AD_PULSE_USE_DATABASE_REPLAY_STORE === 'true';
}

export async function reserveReplayNonce(scope: string, nonce: string, expiresAtMs: number, nowMs = Date.now()): Promise<boolean> {
  if (!shouldUseDatabaseReplayStore()) {
    const key = `${scope}:${nonce}`;
    pruneInMemoryStore(nowMs);

    if (inMemoryReplayNonces.has(key)) {
      return false;
    }

    inMemoryReplayNonces.set(key, expiresAtMs);
    return true;
  }

  const now = new Date(nowMs);
  const expiresAt = new Date(expiresAtMs);
  const rows = await prisma.$queryRaw<Array<{ insertedCount: number | bigint }>>`
    WITH cleanup AS (
      DELETE FROM "WebhookReplayNonce" WHERE "expiresAt" <= ${now} RETURNING 1
    ), inserted AS (
      INSERT INTO "WebhookReplayNonce" ("scope", "nonce", "expiresAt", "createdAt")
      VALUES (${scope}, ${nonce}, ${expiresAt}, ${now})
      ON CONFLICT ("scope", "nonce") DO NOTHING
      RETURNING "nonce"
    )
    SELECT COUNT(*)::int AS "insertedCount" FROM inserted;
  `;

  return Number(rows[0]?.insertedCount ?? 0) === 1;
}

export async function hasReplayNonce(scope: string, nonce: string, nowMs = Date.now()): Promise<boolean> {
  if (!shouldUseDatabaseReplayStore()) {
    pruneInMemoryStore(nowMs);
    return inMemoryReplayNonces.has(`${scope}:${nonce}`);
  }

  const rows = await prisma.$queryRaw<Array<{ nonce: string }>>`
    SELECT "nonce" FROM "WebhookReplayNonce"
    WHERE "scope" = ${scope}
      AND "nonce" = ${nonce}
      AND "expiresAt" > ${new Date(nowMs)}
    LIMIT 1
  `;

  return rows.length > 0;
}

export async function releaseReplayNonce(scope: string, nonce: string): Promise<void> {
  if (!shouldUseDatabaseReplayStore()) {
    inMemoryReplayNonces.delete(`${scope}:${nonce}`);
    return;
  }

  await prisma.$executeRaw`
    DELETE FROM "WebhookReplayNonce" WHERE "scope" = ${scope} AND "nonce" = ${nonce}
  `;
}
