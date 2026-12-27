import { statSync } from 'node:fs';
import { collectConfiguredDatabaseUrls, resolveTestDatabaseConfig } from '../helpers/testDatabaseSafety';
import { bindTestServersToLoopback } from '../helpers/loopbackServers';

bindTestServersToLoopback();

const { ADPULSE_TEST_SOCKET: socket, ADPULSE_TEST_CLUSTER: marker, DATABASE_URL: url } = process.env;
if (!socket || !/^\/tmp\/adpulse-pg-[\da-zA-Z]+\/socket$/.test(socket) ||
    !marker || !/^[\da-f-]{36}$/.test(marker) ||
    url !== `postgresql://adpulse@localhost/adpulse_test?host=${encodeURIComponent(socket)}`) {
  throw new Error('Use npm run test:integration to provision a disposable PostgreSQL cluster.');
}

const socketDir = statSync(socket);
if (!socketDir.isDirectory() || socketDir.uid !== process.getuid?.() || (socketDir.mode & 0o077) !== 0) {
  throw new Error('Integration tests require a private PostgreSQL socket.');
}
resolveTestDatabaseConfig({ TEST_DATABASE_URL: url }, collectConfiguredDatabaseUrls().filter(
  ({ source }) => source !== 'DATABASE_URL'
));

process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY = 'test-token-encryption-key';
// Email counts as set up, so tests of email delivery reach their mocked sender. Nothing listens at the address.
process.env.MAILGUN_API_KEY = 'test-mailgun-key';
process.env.MAILGUN_DOMAIN = 'mail.example.test';
process.env.MAILGUN_URL = 'http://127.0.0.1:1';
// Providers that an installation has to opt in to. Their tests use recorded answers.
process.env.ADPULSE_LINKEDIN_ADS_ENABLED = 'true';
process.env.ADPULSE_YOUTUBE_ENABLED = 'true';
process.env.JWT_SECRET = 'fixture-access-token-secret';
process.env.REFRESH_TOKEN_SECRET = 'fixture-refresh-token-secret';
// Require after validating the exact destination. App code and fixtures share this client.
const prisma = (require('../../lib/database') as typeof import('../../lib/database')).default;

let clusterVerified = false;

beforeAll(async () => {
  const [server] = await prisma.$queryRaw<Array<{ marker: string; local: boolean; migrated: boolean }>>`
    SELECT current_setting('cluster_name') AS marker,
           inet_server_addr() IS NULL AND current_database() = 'adpulse_test' AS local,
           to_regclass('public._prisma_migrations') IS NOT NULL AS migrated
  `;
  if (server?.marker !== marker || !server.local || !server.migrated) {
    throw new Error('Integration tests require the migrated disposable PostgreSQL cluster.');
  }
  clusterVerified = true;
});

beforeEach(async () => {
  if (!clusterVerified) throw new Error('Refusing to clean an unverified PostgreSQL cluster.');
  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `;
  if (!tables.length) throw new Error('No application tables found in the disposable PostgreSQL database.');
  const identifiers = tables.map(({ tablename }) => `"public"."${tablename.replace(/"/g, '""')}"`);
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${identifiers.join(', ')} CASCADE`);
});

afterAll(() => prisma.$disconnect());
