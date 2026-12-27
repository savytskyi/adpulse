import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';

export type DatabaseUrlSource = {
  source: string;
  url: string;
};

export type TestDatabaseConfig = {
  databaseUrl: string | null;
  runtimeDatabaseUrl: string;
  shouldUseDatabase: boolean;
  shouldPrepareSchema: boolean;
  schemaName: string | null;
  workerId: string | null;
  warnings: string[];
};

export const BLOCKED_TEST_DATABASE_URL = 'postgresql://blocked:blocked@127.0.0.1:1/test_database_blocked';
const DEFAULT_DATABASE_PORTS: Record<string, string> = {
  'postgres:': '5432',
  'postgresql:': '5432',
};
const DATABASE_NAME_HINT = /(test|tests|spec|ci)/i;
const PROJECT_ROOT = path.resolve(__dirname, '../../../');
const ENV_FILE_PATHS = ['.env', '.env.development', '.env.dev', '.env.production', '.env.prod'];
const DATABASE_ENV_KEYS = [
  'DATABASE_URL',
  'DEV_DATABASE_URL',
  'DEVELOPMENT_DATABASE_URL',
  'PROD_DATABASE_URL',
  'PRODUCTION_DATABASE_URL',
];
const WORKER_DATABASE_URL_PATTERN = /^TEST_DATABASE_URL_(\d+)$/;

type DatabaseIdentity = {
  protocol: string;
  hostname: string;
  port: string;
  databaseName: string;
};

function trimEnvValue(value?: string) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function parseDatabaseIdentity(databaseUrl: string): DatabaseIdentity | null {
  try {
    const parsed = new URL(databaseUrl);
    const databaseName = decodeURIComponent(parsed.pathname.replace(/^\/+/, '')).toLowerCase();

    if (!parsed.hostname || !databaseName) {
      return null;
    }

    return {
      protocol: parsed.protocol,
      hostname: parsed.hostname.toLowerCase(),
      port: parsed.port || DEFAULT_DATABASE_PORTS[parsed.protocol] || '',
      databaseName,
    };
  } catch {
    return null;
  }
}

function parseDatabaseSchema(databaseUrl: string) {
  try {
    return new URL(databaseUrl).searchParams.get('schema') || 'public';
  } catch {
    return 'public';
  }
}

function resolveTestWorkerId(env: NodeJS.ProcessEnv) {
  return (
    trimEnvValue(env.TEST_DATABASE_WORKER_ID) ||
    trimEnvValue(env.JEST_WORKER_ID) ||
    trimEnvValue(env.VITEST_POOL_ID) ||
    trimEnvValue(env.VITEST_WORKER_ID) ||
    null
  );
}

function resolveConfiguredTestDatabaseUrl(env: NodeJS.ProcessEnv) {
  const workerId = resolveTestWorkerId(env);
  const workerDatabaseUrlKey = workerId ? `TEST_DATABASE_URL_${workerId}` : null;
  const workerDatabaseUrl = workerDatabaseUrlKey ? trimEnvValue(env[workerDatabaseUrlKey]) : undefined;
  const hasWorkerDatabaseUrls = collectConfiguredTestDatabaseUrls(env).some(({ source }) => WORKER_DATABASE_URL_PATTERN.test(source));

  if (workerDatabaseUrl && workerDatabaseUrlKey) {
    return { source: workerDatabaseUrlKey, url: workerDatabaseUrl, workerId };
  }

  if (workerId && hasWorkerDatabaseUrls && workerDatabaseUrlKey) {
    throw new Error(
      `[tests] ${workerDatabaseUrlKey} is required because worker-specific test databases are configured. Refusing to let worker ${workerId} share TEST_DATABASE_URL.`
    );
  }

  return { source: 'TEST_DATABASE_URL', url: trimEnvValue(env.TEST_DATABASE_URL), workerId };
}

function collectConfiguredTestDatabaseUrls(env: NodeJS.ProcessEnv): DatabaseUrlSource[] {
  const configuredUrls: DatabaseUrlSource[] = [];
  const testDatabaseUrl = trimEnvValue(env.TEST_DATABASE_URL);

  if (testDatabaseUrl) {
    configuredUrls.push({ source: 'TEST_DATABASE_URL', url: testDatabaseUrl });
  }

  for (const key of Object.keys(env)) {
    if (!WORKER_DATABASE_URL_PATTERN.test(key)) {
      continue;
    }

    const url = trimEnvValue(env[key]);

    if (url) {
      configuredUrls.push({ source: key, url });
    }
  }

  return configuredUrls;
}

export function describeDatabaseTarget(databaseUrl: string) {
  const identity = parseDatabaseIdentity(databaseUrl);

  if (!identity) {
    return 'an unparseable database target';
  }

  return `${identity.hostname}:${identity.port}/${identity.databaseName}`;
}

export function databaseTargetsMatch(left: string, right: string) {
  const leftIdentity = parseDatabaseIdentity(left);
  const rightIdentity = parseDatabaseIdentity(right);

  if (!leftIdentity || !rightIdentity) {
    return left.trim() === right.trim();
  }

  return (
    leftIdentity.protocol === rightIdentity.protocol &&
    leftIdentity.hostname === rightIdentity.hostname &&
    leftIdentity.port === rightIdentity.port &&
    leftIdentity.databaseName === rightIdentity.databaseName
  );
}

export function collectConfiguredDatabaseUrls(baseDir = PROJECT_ROOT): DatabaseUrlSource[] {
  const configuredUrls: DatabaseUrlSource[] = [];

  for (const key of DATABASE_ENV_KEYS) {
    const url = trimEnvValue(process.env[key]);

    if (url) {
      configuredUrls.push({ source: key, url });
    }
  }

  for (const relativePath of ENV_FILE_PATHS) {
    const envPath = path.resolve(baseDir, relativePath);

    if (!fs.existsSync(envPath)) {
      continue;
    }

    const parsed = dotenv.parse(fs.readFileSync(envPath));
    const url = trimEnvValue(parsed.DATABASE_URL);

    if (url) {
      configuredUrls.push({ source: relativePath, url });
    }
  }

  return configuredUrls;
}

export function resolveTestDatabaseConfig(
  env: NodeJS.ProcessEnv,
  compareAgainst = collectConfiguredDatabaseUrls()
): TestDatabaseConfig {
  const warnings: string[] = [];
  const selectedDatabase = resolveConfiguredTestDatabaseUrl(env);
  const testDatabaseUrl = selectedDatabase.url;

  if (!testDatabaseUrl) {
    warnings.push(
      '[tests] TEST_DATABASE_URL is not set. Refusing to use DATABASE_URL during tests; database-backed tests will fail until a dedicated test database is configured.'
    );

    return {
      databaseUrl: null,
      runtimeDatabaseUrl: BLOCKED_TEST_DATABASE_URL,
      shouldUseDatabase: false,
      shouldPrepareSchema: false,
      schemaName: null,
      workerId: null,
      warnings,
    };
  }

  const conflictingDatabase = [...compareAgainst, ...collectConfiguredTestDatabaseUrls(env)].find(({ source, url }) => {
    if (source === selectedDatabase.source) {
      return false;
    }

    return databaseTargetsMatch(testDatabaseUrl, url);
  });

  if (conflictingDatabase) {
    throw new Error(
      `[tests] Unsafe database configuration: ${selectedDatabase.source} (${describeDatabaseTarget(testDatabaseUrl)}) matches ${conflictingDatabase.source} (${describeDatabaseTarget(conflictingDatabase.url)}). Refusing to run tests against a development or production database.`
    );
  }

  warnings.push(`[tests] Using dedicated test database ${describeDatabaseTarget(testDatabaseUrl)} from ${selectedDatabase.source}.`);

  const identity = parseDatabaseIdentity(testDatabaseUrl);

  if (identity && !DATABASE_NAME_HINT.test(identity.databaseName)) {
    warnings.push(
      `[tests] ${selectedDatabase.source} points at ${describeDatabaseTarget(testDatabaseUrl)} but the database name does not look like a disposable test database. Double-check it before running destructive test cleanup.`
    );
  }

  return {
    databaseUrl: testDatabaseUrl,
    runtimeDatabaseUrl: testDatabaseUrl,
    shouldUseDatabase: true,
    shouldPrepareSchema: false,
    schemaName: parseDatabaseSchema(testDatabaseUrl),
    workerId: selectedDatabase.workerId,
    warnings,
  };
}
