import prisma from '../../lib/database';
import { findUserByEmail, isEmailTaken } from '../../services/userEmail';

const createUser = (email: string) => prisma.user.create({ data: { email, name: 'Person' } });

describe('accounts and the spelling of their address', () => {
  afterEach(async () => {
    await prisma.user.deleteMany({ where: { email: { endsWith: '@email-case.example.com', mode: 'insensitive' } } });
  });

  it('finds an old account with capital letters by any spelling', async () => {
    const user = await createUser('Mixed.Case@email-case.example.com');

    await expect(findUserByEmail('mixed.case@email-case.example.com')).resolves.toMatchObject({ id: user.id });
    await expect(findUserByEmail(' MIXED.CASE@email-case.example.com ')).resolves.toMatchObject({ id: user.id });
    await expect(isEmailTaken('mixed.case@email-case.example.com')).resolves.toBe(true);
  });

  it('never picks one of two old accounts that differ only in capitals', async () => {
    const upper = await createUser('Twin@email-case.example.com');
    const lower = await createUser('twin@email-case.example.com');

    await expect(findUserByEmail('Twin@email-case.example.com')).resolves.toMatchObject({ id: upper.id });
    await expect(findUserByEmail('twin@email-case.example.com')).resolves.toMatchObject({ id: lower.id });
    await expect(findUserByEmail('TWIN@email-case.example.com')).resolves.toBeNull();
  });

  it('does not read _ and % in an address as wildcards', async () => {
    await createUser('annaxlee@email-case.example.com');

    await expect(findUserByEmail('anna_lee@email-case.example.com')).resolves.toBeNull();
    await expect(findUserByEmail('%@email-case.example.com')).resolves.toBeNull();

    const user = await createUser('Anna_Lee@email-case.example.com');
    await expect(findUserByEmail('anna_lee@email-case.example.com')).resolves.toMatchObject({ id: user.id });
  });
});
