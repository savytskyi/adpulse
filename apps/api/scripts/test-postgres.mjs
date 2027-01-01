import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { assertNoEgress } from '../../../scripts/verification/egress-log.mjs';

// The verification cluster has a private Unix socket and no TCP listeners.
const env = { PATH: process.env.PATH, NODE_ENV: 'test', TZ: 'UTC', LC_ALL: 'C' };
const bin = process.env.PG_BIN || spawnSync('pg_config', ['--bindir'], { env, encoding: 'utf8' }).stdout?.trim();
if (!bin) throw new Error('Install PostgreSQL server tools or set PG_BIN to their bin directory.');

const root = mkdtempSync('/tmp/adpulse-pg-');
const data = join(root, 'data');
const socket = join(root, 'socket');
const marker = randomUUID();
const databaseUrl = `postgresql://adpulse@localhost/adpulse_test?host=${encodeURIComponent(socket)}`;
// A test that reaches for a real service fails the run, also when the code under test catches the error.
const egress = join(root, 'egress.jsonl');
const testEnv = {
  ...env,
  NODE_OPTIONS: `--require=${JSON.stringify(fileURLToPath(new URL('../../../scripts/verification/no-egress.cjs', import.meta.url)))}`,
  ADPULSE_EGRESS_LOG: egress,
  CHECKPOINT_DISABLE: '1',
  DATABASE_URL: databaseUrl,
  SHADOW_DATABASE_URL: '',
  ADPULSE_TEST_SOCKET: socket,
  // For tests that compare whole databases with pg_dump.
  PG_BIN: bin,
  ADPULSE_TEST_CLUSTER: marker,
};

let child;
let interrupted = false;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    interrupted = true;
    child?.kill(signal);
    process.exitCode = signal === 'SIGINT' ? 130 : 143;
  });
}

function run(command, args) {
  if (interrupted) throw new Error('Verification interrupted.');
  return new Promise((resolve, reject) => {
    child = spawn(command, args, { env: testEnv, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      child = undefined;
      if (code === 0 && !interrupted) resolve();
      else reject(Object.assign(new Error(`${command} exited with ${signal || code}`), { exitCode: code }));
    });
  });
}

try {
  mkdirSync(socket, { mode: 0o700 });
  await run(join(bin, 'initdb'), ['-D', data, '-U', 'adpulse', '--auth=trust', '--no-locale', '--encoding=UTF8']);
  await run(join(bin, 'pg_ctl'), [
    '-D', data, '-l', join(root, 'postgres.log'), '-w', 'start', '-o',
    `-c listen_addresses='' -c unix_socket_directories=${socket} -c cluster_name=${marker}`,
  ]);
  await run(join(bin, 'createdb'), ['-h', socket, '-U', 'adpulse', 'adpulse_test']);

  // Check the server identity before handing the URL to the migration tool.
  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    const { rows: [server] } = await db.query(
      "SELECT current_setting('cluster_name') AS marker, inet_server_addr() IS NULL AS socket"
    );
    if (!server.socket || server.marker !== marker) throw new Error('Unexpected PostgreSQL server.');
  } finally {
    await db.end();
  }

  // Set this to run several parts of the suite at once. Each part has its own server, but they share the client files.
  if (process.env.ADPULSE_SKIP_PRISMA_GENERATE !== 'true') {
    await run(process.execPath, ['./node_modules/prisma/build/index.js', 'generate']);
  }
  await run(process.execPath, ['./node_modules/prisma/build/index.js', 'migrate', 'deploy']);
  await run(process.execPath, [
    '--unhandled-rejections=strict', './node_modules/jest/bin/jest.js',
    // A commercial edition runs its own tests on the same disposable server.
    ...process.argv.slice(2), '--config', process.env.ADPULSE_JEST_CONFIG || 'jest.integration.config.js', '--runInBand',
  ]);
  assertNoEgress(egress, ['jest/bin/jest.js', 'prisma/build/index.js']);
  console.log('No test tried to reach a service outside this computer.');
} catch (error) {
  console.error(error.message);
  const log = join(root, 'postgres.log');
  if (existsSync(log) && !existsSync(join(data, 'postmaster.pid'))) {
    console.error(readFileSync(log, 'utf8'));
  }
  process.exitCode ||= error.exitCode || 1;
} finally {
  const pidFile = join(data, 'postmaster.pid');
  if (existsSync(pidFile)) {
    const stopped = spawnSync(join(bin, 'pg_ctl'), ['-D', data, '-m', 'fast', '-w', 'stop'], { env, stdio: 'inherit' });
    if (stopped.status !== 0) {
      console.error(`Could not stop the disposable PostgreSQL cluster in ${root}`);
      process.exitCode ||= 1;
    }
  }
  if (!existsSync(pidFile)) rmSync(root, { recursive: true, force: true });
}
