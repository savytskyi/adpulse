import { logger } from './lib/logger';
import prisma from './lib/database';
import { createGracefulShutdown } from './bootstrap/gracefulShutdown';
import { socialAudienceSyncSchedulerService } from './modules/adPulse/scheduling/socialAudienceSyncSchedulerService';
import { organicSocialSyncSchedulerService } from './modules/adPulse/scheduling/organicSocialSyncSchedulerService';
import { adPulseSchedulerService } from './modules/adPulse/scheduling/schedulerService';
import { paymentSyncSchedulerService } from './modules/adPulse/scheduling/paymentSyncSchedulerService';
import { adPulseHistorySyncSchedulerService } from './modules/adPulse/scheduling/historySyncSchedulerService';
import { telegramTrackingSchedulerService } from './modules/adPulse/scheduling/telegramTrackingSchedulerService';
import { attributionWorker } from './modules/adPulse/attribution/attributionWorker';
import { lifecycleWorker } from './modules/adPulse/scheduling/lifecycleWorker';
import { isSyntheticReportingEnabled } from './modules/adPulse/syntheticData/syntheticData';
import { initializeObservability } from './lib/observability';
import { createApp } from './app';
import { listProvidersOffWithCredentials } from './config/deployment';
import { warnAboutExpiringProviderVersions } from './config/providerVersions';
import { assertProductionConfig } from './config/productionConfig';
import { communityExtension, installServerExtension, type ServerExtension } from './serverExtension';

/**
 * Checks the configuration, runs the startup work and serves requests until the process is stopped. A commercial edition
 * passes its extension. Nothing can replace it later.
 */
export async function startServer(source: ServerExtension = communityExtension): Promise<void> {
  process.once('uncaughtException', (error) => {
    logger.error('server_uncaught_exception', { error });
    process.exit(1);
  });

  let extension: Readonly<ServerExtension>;
  try {
    extension = installServerExtension(source);
    assertProductionConfig(process.env, extension);
  } catch (error) {
    // The logger redacts error messages. This one holds only variable names, and the operator needs it.
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }

  try {
    initializeObservability();
    await serve(source);
  } catch (error) {
    logger.error('index_failed_to_start_server', { error });
    process.exit(1);
  }
}

async function serve(source: ServerExtension) {
  const extension = installServerExtension(source);
  const app = createApp({ extension: source });
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';

  await prisma.$connect();
  if (extension.syntheticDemo) {
    if (!isSyntheticReportingEnabled()) throw new Error('A demo needs ADPULSE_SYNTHETIC_DEMO=true');
    await extension.syntheticDemo.assertOnlySyntheticData();
  }
  await extension.onStartup?.();

  const server = app.listen(port, host, () => {
    logger.info('index_server_running_on_port');
    warnAboutExpiringProviderVersions();
    for (const provider of listProvidersOffWithCredentials()) logger.warn('provider_off_with_credentials', { provider });

    lifecycleWorker.start();
    // The demo has no real provider behind its data. A sync would fail, ask to reconnect the sources and drop the
    // seeded attribution.
    if (isSyntheticReportingEnabled()) return;

    adPulseSchedulerService.start();
    socialAudienceSyncSchedulerService.start();
    organicSocialSyncSchedulerService.start();
    paymentSyncSchedulerService.start();
    adPulseHistorySyncSchedulerService.start();
    telegramTrackingSchedulerService.start();
    attributionWorker.start();
    for (const worker of extension.workers ?? []) worker.start();
  });

  const gracefulShutdown = createGracefulShutdown({
    server,
    stopSchedulers: [
      () => adPulseSchedulerService.stop(),
      () => socialAudienceSyncSchedulerService.stop(),
      () => organicSocialSyncSchedulerService.stop(),
      () => paymentSyncSchedulerService.stop(),
      () => adPulseHistorySyncSchedulerService.stop(),
      () => telegramTrackingSchedulerService.stop(),
      () => attributionWorker.stop(),
      ...(extension.workers ?? []).map((worker) => () => worker.stop()),
      () => lifecycleWorker.stop(),
    ],
    prismaClient: prisma,
  });

  process.once('SIGTERM', () => {
    void gracefulShutdown('SIGTERM');
  });
  process.once('SIGINT', () => {
    void gracefulShutdown('SIGINT');
  });
}
