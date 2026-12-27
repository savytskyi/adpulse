import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import prisma from '../lib/database';
import { authSchemas } from '../middleware/validation';
import { findUserByEmail } from '../services/userEmail';

export async function createLocalAccount(email: string, name: string, preferredCurrency?: string) {
  const password = randomBytes(24).toString('base64url');
  const { error, value } = authSchemas.register.validate({ email, name, password });
  if (error) throw new Error('Provide a valid email address and a name between 1 and 150 characters');

  await prisma.user.create({
    data: { email: value.email, name, preferredCurrency, passwordHash: await bcrypt.hash(password, 12) },
  });
  // The operator owns this terminal. Keep this credential out of application logs.
  process.stdout.write(`Account: ${value.email}\nPassword: ${password}\n`);
}

export async function resetLocalAccountPassword(email: string) {
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await bcrypt.hash(password, 12);
  const storedEmail = (await findUserByEmail(email))?.email ?? email;
  await prisma.$transaction(async (tx) => {
    const user = await tx.user.update({
      where: { email: storedEmail, isDeleted: false },
      data: { passwordHash, tokenVersion: { increment: 1 } },
    });
    await tx.refreshTokenSession.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  });
  process.stdout.write(`Account: ${storedEmail}\nPassword: ${password}\n`);
}
