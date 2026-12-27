import { logger as diagnostics } from '../lib/logger';
import type { Server } from 'node:http';

type ShutdownLogger = Pick<typeof console, 'error' | 'log'>;

type ShutdownDependencies = {
  server: Pick<Server, 'close'>;
  stopSchedulers: Array<() => Promise<void> | void>;
  prismaClient: {
    $disconnect(): Promise<void>;
  };
  logger?: ShutdownLogger;
  exit?: (code: number) => void;
};

function isServerNotRunningError(error: unknown): boolean {
  return typeof error === 'object'
    && error !== null
    && 'code' in error
    && (error as { code?: string }).code === 'ERR_SERVER_NOT_RUNNING';
}

function closeServer(server: Pick<Server, 'close'>) {
  return new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error && !isServerNotRunningError(error)) {
        reject(error);
        return;
      }

      resolve();
    });
  });
}

export function createGracefulShutdown({
  server,
  stopSchedulers,
  prismaClient,
  logger = { log: () => diagnostics.info('shutdown_started'), error: () => diagnostics.error('shutdown_failed') },
  exit = process.exit,
}: ShutdownDependencies) {
  let shutdownPromise: Promise<void> | null = null;

  return function gracefulShutdown(signal: NodeJS.Signals) {
    if (shutdownPromise) {
      return shutdownPromise;
    }

    shutdownPromise = (async () => {
      logger.log(`Received ${signal}, closing connections...`);

      const errors: unknown[] = [];
      const stopSchedulerPromises = stopSchedulers.map(async (stopScheduler) => {
        try {
          await stopScheduler();
        } catch (error) {
          errors.push(error);
        }
      });

      try {
        await closeServer(server);
      } catch (error) {
        errors.push(error);
      }

      await Promise.all(stopSchedulerPromises);

      try {
        await prismaClient.$disconnect();
      } catch (error) {
        errors.push(error);
      }

      if (errors.length > 0) {
        logger.error('Graceful shutdown failed');
        exit(1);
        return;
      }

      exit(0);
    })();

    return shutdownPromise;
  };
}
