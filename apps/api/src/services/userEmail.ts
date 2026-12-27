import type { User } from '../generated/prisma/client';
import prisma from '../lib/database';
import { equalsIgnoringCase } from '../lib/ignoringCase';

// New accounts store their address in lower case. Accounts from before that rule can still hold capital letters.

export function sameEmail(email: string) {
  return equalsIgnoringCase(email.trim());
}

/** The account of an address in any capitalisation. When two old accounts differ only in it, only the exact spelling finds one. */
export async function findUserByEmail(email: string): Promise<User | null> {
  // Both run every time, because a second query only for unknown addresses would show by its duration which ones exist.
  const [exact, matches] = await Promise.all([
    prisma.user.findUnique({ where: { email: email.trim() } }),
    prisma.user.findMany({ where: { email: sameEmail(email) }, take: 2 }),
  ]);
  if (exact) return exact;

  // PostgreSQL also equates a few foreign letters, such as İ and i. Sign-in attempts are counted per spelling, so these must not match.
  const [match] = matches;
  return matches.length === 1 && match.email?.toLowerCase() === email.trim().toLowerCase() ? match : null;
}

/** True when an account uses this address in any capitalisation. */
export async function isEmailTaken(email: string) {
  return Boolean(await prisma.user.findFirst({ where: { email: sameEmail(email) }, select: { id: true } }));
}
