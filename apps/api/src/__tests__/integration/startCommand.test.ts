/** Runs the production commands of package.json against databases of their own, on a fresh build of these sources. */
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { connect, createServer, type AddressInfo, type Server } from 'node:net';
import path from 'node:path';
import { Client } from 'pg';

const api = path.resolve(__dirname, '../../..');
const { scripts } = JSON.parse(readFileSync(path.join(api, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
/** The last migration of the public main branch, as in predecessorUpgrade.test.ts. */
const PUBLIC_MAIN = '20261231090000_interrupted_report_runs';
const INVALID = ['Hosted', 'HOSTED', 'production', 'self-hostd', 'selfhosted', 'Self-Hosted', 'cloud', 'true'];
const REASON = 'ADPULSE_DEPLOYMENT must be self-hosted or hosted';
const secret = (name: string) => name.padEnd(64, '-3f9c1');

const { ADPULSE_TEST_SOCKET: socket, DATABASE_URL: source, PG_BIN: bin } = process.env;
if (!socket || !source || !bin) throw new Error('Use npm run test:integration to provision a disposable PostgreSQL cluster.');
const work = mkdtempSync('/tmp/adpulse-start-');
const app = path.join(work, 'app');
const prefix = `start_${randomUUID().slice(0, 8)}`;
const names = { empty: `${prefix}_empty`, older: `${prefix}_older`, fresh: `${prefix}_fresh`, upgrade: `${prefix}_upgrade` };
const admin = new Client({ connectionString: source });

function run(command: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): string {
  const { status, stdout, stderr, error } = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 28, ...options });
  if (status !== 0) throw new Error(`${path.basename(command)} ${args[0]}: ${stderr || stdout || error}`);
  return stdout;
}
const urlOf = (database: string, host = socket) => `postgresql://adpulse@localhost/${database}?host=${encodeURIComponent(host)}`;
/** Everything in a database: tables, rows, sequences, grants and the history of migrations. */
const dump = (database: string) => run(path.join(bin, 'pg_dump'), ['-h', socket, '-U', 'adpulse', database])
  .split('\n').filter((line) => !/^\\(un)?restrict /.test(line)).join('\n');
const query = async (database: string, sql: string) => {
  const client = new Client({ connectionString: urlOf(database) });
  await client.connect();
  try { return (await client.query(sql)).rows; } finally { await client.end(); }
};

/** Forwards to the real server and counts, so a command could use the database but is seen when it does. */
async function countingSocket() {
  const host = mkdtempSync(path.join(work, 's'));
  const seen = { host, connections: 0 };
  const server: Server = createServer((client) => {
    seen.connections += 1;
    const upstream = connect(path.join(socket!, '.s.PGSQL.5432'));
    client.pipe(upstream).pipe(client);
    for (const [one, other] of [[client, upstream], [upstream, client]] as const) one.on('error', () => other.destroy()).on('close', () => other.destroy());
  });
  await new Promise<void>((resolve) => { server.listen(path.join(host, '.s.PGSQL.5432'), resolve); });
  return { seen, close: () => new Promise<void>((resolve) => { server.close(() => resolve()); }) };
}

type Options = { args?: string[]; health?: boolean; env?: NodeJS.ProcessEnv };
/** `script` is a command of package.json, or a file to run. */
async function start(script: string, database: string, mode: string | undefined, { args = [], health = false, env = {} }: Options = {}) {
  const proxy = await countingSocket();
  const port = await new Promise<number>((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => { const { port: free } = probe.address() as AddressInfo; probe.close(() => resolve(free)); });
  });
  const origin = `http://localhost:${port}`;
  const [command, ...rest] = (scripts[script] ?? `node ${script}`).split(' ');
  const child = spawn(command === 'node' ? process.execPath : command!, [...rest, ...args], {
    cwd: app, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: `${path.join(app, 'node_modules/.bin')}:${process.env.PATH}`, HOME: work, TZ: 'UTC', CHECKPOINT_DISABLE: '1', NODE_OPTIONS: process.env.NODE_OPTIONS, ADPULSE_EGRESS_LOG: process.env.ADPULSE_EGRESS_LOG,
      NODE_ENV: 'production', DATABASE_URL: urlOf(database, proxy.seen.host), PAYMENT_RECONCILIATION_DATABASE_URL: urlOf(database, proxy.seen.host), HOST: '127.0.0.1', PORT: String(port), FRONTEND_URL: origin, ADMIN_URL: origin, BACKEND_URL: origin,
      JWT_SECRET: secret('access'), REFRESH_TOKEN_SECRET: secret('refresh'), AD_PULSE_TOKEN_ENCRYPTION_KEY: secret('tokens'),
      AD_PULSE_INTERNAL_INGESTION_SECRET: secret('ingestion'), IP_HASH_SALT: secret('addresses'), ...(mode === undefined ? {} : { ADPULSE_DEPLOYMENT: mode }), ...env,
    },
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { output += data; });
  const ended = new Promise<number | string | null>((resolve) => { child.once('exit', (code, signal) => resolve(code ?? signal)); });
  const timer = setTimeout(() => child.kill('SIGKILL'), 90_000);
  let status: number | null = null;
  while (health && child.exitCode === null && child.signalCode === null && status !== 200) {
    status = await fetch(`http://127.0.0.1:${port}/health`).then((response) => response.status, () => null);
    if (status !== 200) await new Promise((resolve) => { setTimeout(resolve, 200); });
  }
  if (health) child.kill('SIGTERM');
  const code = await ended;
  clearTimeout(timer);
  await proxy.close();
  return { code, output, status, connections: proxy.seen.connections };
}

/** A few at once: every one is a program of its own. */
async function inGroups<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: 4 }, async () => { for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item); }));
}

beforeAll(async () => {
  mkdirSync(app);
  for (const name of ['package.json', 'prisma.config.ts', 'prisma']) cpSync(path.join(api, name), path.join(app, name), { recursive: true });
  symlinkSync(path.join(api, 'node_modules'), path.join(app, 'node_modules'));
  // The types are checked elsewhere.
  run(process.execPath, [path.join(api, 'node_modules/typescript/bin/tsc'), '-p', path.join(api, 'tsconfig.build.json'), '--outDir', path.join(app, 'dist'), '--noCheck', '--declaration', 'false']);

  await admin.connect();
  for (const name of [names.empty, names.older, names.fresh]) await admin.query(`CREATE DATABASE "${name}"`);
  const migrations = path.join(app, 'prisma/migrations');
  const later = readdirSync(migrations).filter((name) => /^\d/.test(name) && name > PUBLIC_MAIN);
  for (const name of later) rmSync(path.join(migrations, name), { recursive: true });
  run(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { cwd: app, env: { ...process.env, DATABASE_URL: urlOf(names.older) } });
  for (const name of later) cpSync(path.join(api, 'prisma/migrations', name), path.join(migrations, name), { recursive: true });
  await query(names.older, `
    INSERT INTO "User" (id, name, email, "updatedAt") VALUES ('u1', 'Ann', 'ann@example.test', now()), ('u2', 'Bo', 'bo@example.test', now());
    INSERT INTO "Workspace" (id, name, "ownerUserId", "updatedAt") VALUES ('w1', 'One', 'u1', now()), ('w2', 'Two', 'u2', now());`);
  await admin.query(`CREATE DATABASE "${names.upgrade}" TEMPLATE "${names.older}"`);
}, 180_000);

afterAll(async () => {
  for (const name of Object.values(names)) await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.end();
  rmSync(work, { recursive: true, force: true });
});

describe('a deployment mode that is not one', () => {
  const databases = [names.empty, names.older];
  let before: string[];
  beforeAll(() => {
    // Otherwise "unchanged" would say nothing.
    const [empty, older] = databases.map(dump);
    expect(empty).not.toContain('CREATE TABLE');
    expect(older).toContain('ann@example.test');
    expect(older).toContain(PUBLIC_MAIN);
  });
  beforeEach(() => { before = databases.map(dump); });
  afterEach(() => { expect(databases.map((name, index) => dump(name) === before[index])).toEqual([true, true]); });

  const expectRefusal = (reason: string, name: string, { code, output, connections }: Awaited<ReturnType<typeof start>>) =>
    expect({ name, code, connections, isReasonNamed: output.includes(reason) }).toEqual({ name, code: 1, connections: 0, isReasonNamed: true });

  it.each(['start', 'db:maintain', 'start:prod'])('stops "npm run %s" before it opens the database, which stays as it was', async (script) => {
    await inGroups(INVALID.flatMap((mode) => databases.map((database) => [mode, database] as const)), async ([mode, database]) => {
      expectRefusal(REASON, `${mode} on ${database}`, await start(script, database, mode));
    });
  }, 180_000);

  describe('in a command that an operator runs', () => {
    /** With these a command goes on to the database, so that only the mode can stop it before. */
    const range = ['--workspaceId=w1', '--from=2026-12-01', '--to=2026-12-02'];
    const payments = ['--workspace=w1', '--owner=u1', '--from=2026-12-01', '--through=2026-12-02'];
    const commands: Record<string, Options & { reason?: string }> = {
      backfillAdPulseDailyHistory: {}, backfillAdPulseMetricRows: {}, backfillPurchaseAttributionCredits: { args: ['--status'] },
      currencyRecords: { args: ['list'] }, dataLifecycle: { args: ['expire', '--apply'] }, deployWithMigrations: {},
      // It never repeats the message of an error.
      manageLocalAccount: { args: ['create', 'eve@example.test', 'Eve'], reason: 'Account operation failed. Check the command and database configuration.' },
      recomputeAttribution: { args: range }, reconcileAdPulsePayments: { args: payments }, seedDemo: { env: { NODE_ENV: 'development' } },
      seedMockData: { env: { NODE_ENV: 'development' } }, smokeOrganicSocialEndToEnd: { args: ['--workspaceId=w1'] },
    };
    /** Other files import these. Alone they do nothing. */
    const libraries = ['grantRuntimeDatabaseAccess', 'localAccounts', 'releaseMaintenance'];
    const launch = (name: string, mode: string | undefined) => {
      const { args, env } = commands[name]!;
      return start(`dist/scripts/${name}.js`, names.older, mode, { args, env });
    };

    it('covers every file of the scripts folder', () => {
      const files = readdirSync(path.join(api, 'src/scripts')).map((file) => path.parse(file).name);
      expect([...Object.keys(commands), ...libraries].sort()).toEqual(files.sort());
    });

    it('stops all of them before they open the database', async () => {
      // All of them in one comparison, so that a failure names every command that went on.
      const wentOn: object[] = [];
      await inGroups(Object.keys(commands).flatMap((name) => ['Hosted', 'production'].map((mode) => [name, mode] as const)), async ([name, mode]) => {
        const { code, connections, output } = await launch(name, mode);
        const isReasonNamed = output.includes(commands[name]!.reason ?? REASON);
        if (code !== 1 || connections > 0 || !isReasonNamed) wentOn.push({ name, mode, code, connections, isReasonNamed });
      });
      expect(wentOn).toEqual([]);
    }, 180_000);

    it('lets the ones that only read go on with a valid mode', async () => {
      await inGroups(['backfillPurchaseAttributionCredits', 'currencyRecords', 'recomputeAttribution'].flatMap((name) => [undefined, 'self-hosted', 'hosted'].map((mode) => [name, mode] as const)), async ([name, mode]) => {
        const { connections, output } = await launch(name, mode);
        expect({ name, mode, isUsed: connections > 0, isRefused: output.includes(REASON) }).toEqual({ name, mode, isUsed: true, isRefused: false });
      });
    }, 180_000);
  });

  // Plain Prisma commands run none of the code above, only prisma.config.ts.
  const plain = Object.keys(scripts).filter((name) => /^prisma (?!generate)/.test(scripts[name]!));

  it('stops the plain Prisma commands that open a database', async () => {
    expect(plain.sort()).toEqual(['db:migrate', 'db:migrate:prod', 'db:push', 'db:reset']);
    const wentOn: object[] = [];
    await inGroups(plain.flatMap((script) => ['Hosted', 'production'].map((mode) => [script, mode] as const)), async ([script, mode]) => {
      const { code, connections, output } = await start(script, names.empty, mode);
      if (code !== 1 || connections > 0 || !output.includes(REASON)) wentOn.push({ script, mode, code, connections, isReasonNamed: output.includes(REASON) });
    });
    expect(wentOn).toEqual([]);
  }, 120_000);

  it('does not stop the generation of the client, which opens no database', async () => {
    const { code, connections } = await start('db:generate', names.empty, 'Hosted');
    expect([code, connections]).toEqual([0, 0]);
  }, 60_000);

  it('is found in the .env file too', async () => {
    writeFileSync(path.join(app, '.env'), 'ADPULSE_DEPLOYMENT=Hosted\n');
    try {
      const scriptNames = ['start', 'db:maintain', 'ad-pulse:backfill-attribution-credits', 'ad-pulse:backfill-metric-rows', 'ad-pulse:recompute-attribution', 'data:currencies', 'data:lifecycle', 'db:migrate:prod'];
      await inGroups(scriptNames, async (script) => expectRefusal(REASON, script, await start(script, names.older, undefined)));
    } finally {
      rmSync(path.join(app, '.env'));
    }
  }, 60_000);

  it('does not replace the refusal of hosted mode, which needs an edition', async () => {
    await inGroups(['start', 'db:maintain', 'start:prod'].flatMap((script) => databases.map((database) => [script, database] as const)), async ([script, database]) => {
      expectRefusal('needs the commercial extension', `${script} on ${database}`, await start(script, database, 'hosted'));
    });
  }, 60_000);
});

describe('a self-hosted installation', () => {
  const migrationCount = async (database: string) => Number((await query(database, 'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL'))[0].count);
  const expected = readdirSync(path.join(api, 'prisma/migrations')).filter((name) => /^\d/.test(name)).length;

  it('is the default without a mode, and with an empty or blank one', async () => {
    // The first one prepares an empty database, the others find it prepared.
    for (const mode of [undefined, '', '  ', 'self-hosted', ' self-hosted ']) {
      const { code, connections, output } = await start('db:maintain', names.fresh, mode);
      expect({ mode, code, isUsed: connections > 0, output: code === 0 ? '' : output }).toEqual({ mode, code: 0, isUsed: true, output: '' });
      expect(await migrationCount(names.fresh)).toBe(expected);
    }
  }, 180_000);

  it.each([undefined, '', '  ', 'self-hosted'])('upgrades an older database and serves with the mode %j', async (mode) => {
    const { status, output } = await start('start', names.upgrade, mode, { health: true });
    expect({ status, output: status === 200 ? '' : output }).toEqual({ status: 200, output: '' });
    expect(await migrationCount(names.upgrade)).toBe(expected);
    expect(await query(names.upgrade, 'SELECT id, email FROM "User" ORDER BY id')).toEqual([{ id: 'u1', email: 'ann@example.test' }, { id: 'u2', email: 'bo@example.test' }]);
  }, 120_000);
});
