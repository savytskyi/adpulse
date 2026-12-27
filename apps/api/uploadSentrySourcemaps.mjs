import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(rootDir, 'dist');

for (const envFile of ['.env', '.env.local', '.env.prod', '.env.production']) {
  const envPath = path.resolve(rootDir, envFile);
  if (existsSync(envPath)) {
    dotenv.config({ path: envPath, override: false, quiet: true });
  }
}

const requiredEnvVars = ['SENTRY_AUTH_TOKEN', 'SENTRY_ORG', 'SENTRY_PROJECT'];
const missingEnvVars = requiredEnvVars.filter((key) => !process.env[key]?.trim());

if (missingEnvVars.length > 0) {
  console.log(`[sentry] Skipping source map upload; missing ${missingEnvVars.join(', ')}`);
  process.exit(0);
}

const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const runSentryCli = (args) => {
  const result = spawnSync(npmCommand, ['exec', '--', 'sentry-cli', ...args], {
    cwd: rootDir,
    env: process.env,
    stdio: 'inherit',
  });

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
};

runSentryCli(['sourcemaps', 'inject', distDir]);
runSentryCli(['sourcemaps', 'upload', '--org', process.env.SENTRY_ORG, '--project', process.env.SENTRY_PROJECT, distDir]);
