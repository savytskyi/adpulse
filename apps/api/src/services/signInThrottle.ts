import { createHash } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { ipKeyGenerator } from 'express-rate-limit';
import prisma from '../lib/database';
import { TooManyRequestsError } from '../middleware/errorHandler';

/**
 * Slows down guessing at one account from many addresses. The limiter in front of the route counts per address.
 *
 * After FREE_ATTEMPTS, the next attempt has to wait 30 seconds, then twice as long each time, up to MAX_WAIT_SECONDS.
 * An address that signed in to the account before has its own count, so strangers cannot keep its owner out.
 * Invented accounts are counted like real ones, so an answer never tells which accounts exist.
 */
export const FREE_ATTEMPTS = 10;
export const MAX_WAIT_SECONDS = 5 * 60;
const FIRST_WAIT_SECONDS = 30;
const COUNT_LIFETIME_MS = 60 * 60 * 1000;
const KNOWN_ADDRESS_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

/** Checked when an account does not exist or has no password, so that the answer takes as long. Its password is unknown. */
export const UNUSED_PASSWORD_HASH = '$2b$12$c2PPsmHwkA6Ufw3HQlAYHOQ2wS1dI5e0cefqXF3mV1gm1PLqx1/.q';

/** At about a quarter of a second each, the last one waits some 5 seconds. */
export const MAX_WAITING_CHECKS = 20;
let waitingChecks = 0;
let lastCheck: Promise<unknown> = Promise.resolve();

/** Called first as well, so that a flood costs no database work and nobody's attempt is counted. */
export function assertSignInCapacity() {
  if (waitingChecks >= MAX_WAITING_CHECKS) throw new TooManyRequestsError('Too many people are signing in right now. Try again in a moment.');
}

/**
 * Checks one password at a time. The hash runs on the main thread in slices of 100 ms, so checks side by side would hold
 * up every other request for the sum of their slices. A flood is refused instead of kept waiting.
 */
export async function checkSignInPassword(password: string, passwordHash: string | null | undefined): Promise<boolean> {
  assertSignInCapacity();
  waitingChecks += 1;
  const check = lastCheck.then(() => bcrypt.compare(password, passwordHash || UNUSED_PASSWORD_HASH));
  lastCheck = check.catch(() => undefined);
  try {
    return await check && Boolean(passwordHash);
  } finally {
    waitingChecks -= 1;
  }
}

// The rows share the table of the other limiters. A hash keeps every key short and private.
const buildKey = (kind: string, ...parts: string[]) => `${kind}:${createHash('sha256').update(parts.join(' ')).digest('hex')}`;

function buildKeys(identifier: string, ip: string) {
  const account = identifier.trim().toLowerCase();
  const address = ipKeyGenerator(ip);
  return {
    account: buildKey('sign-in', account),
    accountAtAddress: buildKey('sign-in', account, address),
    knownAddress: buildKey('sign-in-known', account, address),
  };
}

/**
 * Counts an attempt before its password is checked, so parallel requests cannot pass together.
 * Returns the key of the count, or null while the account has to wait. A refused attempt changes nothing.
 */
export async function claimSignInAttempt(identifier: string, ip: string): Promise<string | null> {
  const keys = buildKeys(identifier, ip);
  const now = new Date();
  const known = await prisma.rateLimitBucket.findUnique({ where: { key: keys.knownAddress }, select: { resetTime: true } });
  const key = known && known.resetTime > now ? keys.accountAtAddress : keys.account;
  const expiresAt = new Date(now.getTime() + COUNT_LIFETIME_MS);

  const claimed = await prisma.$executeRaw`
    INSERT INTO "RateLimitBucket" AS bucket ("key", "totalHits", "resetTime", "createdAt", "updatedAt")
    VALUES (${key}, 1, ${expiresAt}, ${now}, ${now})
    ON CONFLICT ("key") DO UPDATE SET
      "totalHits" = CASE WHEN bucket."resetTime" <= ${now} THEN 1 ELSE bucket."totalHits" + 1 END,
      "resetTime" = ${expiresAt},
      "updatedAt" = ${now}
    WHERE bucket."resetTime" <= ${now}
      OR bucket."totalHits" < ${FREE_ATTEMPTS}::int
      OR bucket."updatedAt" + make_interval(secs => least(
        ${MAX_WAIT_SECONDS}::int, ${FIRST_WAIT_SECONDS}::int * power(2, least(bucket."totalHits" - ${FREE_ATTEMPTS}::int, 10))
      )) <= ${now}`;
  if (claimed !== 1) return null;

  // Every attempt adds one row at most and removes up to 100 expired ones. Skipping locked rows avoids deadlocks.
  await prisma.$executeRaw`
    DELETE FROM "RateLimitBucket" WHERE "key" = ANY(ARRAY(
      SELECT "key" FROM "RateLimitBucket" WHERE "resetTime" <= ${now} ORDER BY "resetTime" LIMIT 100 FOR UPDATE SKIP LOCKED
    ))`;
  return key;
}

/** After a correct password or a completed reset: forgets the failures and remembers the address. */
export async function rememberSignIn(identifier: string, ip: string, claimedKey?: string): Promise<void> {
  const keys = buildKeys(identifier, ip);
  const resetTime = new Date(Date.now() + KNOWN_ADDRESS_LIFETIME_MS);
  await prisma.rateLimitBucket.deleteMany({ where: { key: claimedKey ?? keys.accountAtAddress } });
  await prisma.rateLimitBucket.upsert({
    where: { key: keys.knownAddress },
    create: { key: keys.knownAddress, resetTime },
    update: { resetTime },
  });
}
