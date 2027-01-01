#!/usr/bin/env node
import { logger } from '../lib/logger';

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { assertDeploymentMode } from '../config/deployment';

const backendDir = path.resolve(__dirname, '..', '..');

function buildReleaseKey() {
  const migrationsDir = path.join(backendDir, 'prisma', 'migrations');
  const hash = createHash('sha256');
  for (const entry of readdirSync(migrationsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    hash.update(entry.name);
    hash.update(readFileSync(path.join(migrationsDir, entry.name, 'migration.sql')));
  }
  hash.update(process.env.ADPULSE_RELEASE_ID || '');
  return hash.digest('hex');
}

function runMigrations(signal: AbortSignal) {
  logger.info('deploy_with_migrations_starting_deployment_migrations');
  return new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      stdio: 'inherit',
      cwd: backendDir,
      env: process.env,
      signal,
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Migration process exited with status ${code}`));
    });
  });
}

function startApplication(entry: string) {
  logger.info('deploy_with_migrations_starting_backend_application');

  const child = spawn(process.execPath, ['--enable-source-maps', entry], {
    stdio: 'inherit',
    env: process.env,
  });

  const forwardSignal = (signal: NodeJS.Signals) => {
    if (!child.killed) {
      child.kill(signal);
    }
  };

  process.on('SIGINT', () => forwardSignal('SIGINT'));
  process.on('SIGTERM', () => forwardSignal('SIGTERM'));

  child.on('error', (error) => {
    logger.error('deploy_with_migrations_failed_to_start_the_application', { error: error });
    process.exit(1);
  });

  child.on('exit', (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }

    process.exit(code ?? 0);
  });
}

/**
 * Runs the migrations and the release backfill, then starts the server. A commercial edition passes its own server file.
 * The schema and its history always come from this repository.
 */
export async function deployWithMigrations({ entry = path.join(backendDir, 'dist', 'index.js'), maintenanceOnly = false } = {}) {
  dotenv.config({ quiet: true });
  assertDeploymentMode();
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required for release maintenance');
  const { runReleaseMaintenance } = await import('./releaseMaintenance');
  const limit = process.env.ADPULSE_ATTRIBUTION_CREDIT_BACKFILL_LIMIT?.trim();
  await runReleaseMaintenance({
    releaseKey: buildReleaseKey(),
    databaseUrl,
    migrate: runMigrations,
    limit: limit ? Number(limit) : undefined,
    skipBackfill: ['1', 'true', 'yes'].includes(process.env.ADPULSE_SKIP_ATTRIBUTION_CREDIT_BACKFILL?.trim().toLowerCase() || ''),
  });
  const runtimeRole = process.env.ADPULSE_DB_RUNTIME_ROLE;
  if (maintenanceOnly && runtimeRole) {
    const { grantRuntimeDatabaseAccess } = await import('./grantRuntimeDatabaseAccess');
    await grantRuntimeDatabaseAccess(databaseUrl, runtimeRole);
  }
  // Compose runs maintenance as its own step and starts the app from a smaller image.
  if (!maintenanceOnly) startApplication(entry);
}

/**
 * The start of this repository without an edition. The server refuses hosted mode too, but only after the migrations, and
 * this build may have been deployed by mistake in place of a commercial edition, on the database of that edition.
 */
export async function startCommunity(args: readonly string[]) {
  dotenv.config({ quiet: true });
  const { installServerExtension } = await import('../serverExtension');
  installServerExtension();
  await deployWithMigrations({ maintenanceOnly: args.includes('--maintenance-only') });
}

if (require.main === module) {
  void startCommunity(process.argv).catch((error: unknown) => {
    // The logger redacts messages. This one names the setting, and the operator needs it.
    if (error instanceof Error && error.message.startsWith('ADPULSE_DEPLOYMENT')) process.stderr.write(`${error.message}\n`);
    logger.error('deploy_with_migrations_release_maintenance_failed', { error });
    process.exitCode = 1;
  });
}
