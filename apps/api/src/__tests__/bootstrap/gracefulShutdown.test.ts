import { createGracefulShutdown } from '../../bootstrap/gracefulShutdown';

describe('createGracefulShutdown', () => {
  it('waits for async scheduler shutdown before disconnecting Prisma', async () => {
    const events: string[] = [];
    let resolveStop: (() => void) | null = null;
    const stopCompleted = new Promise<void>((resolve) => {
      resolveStop = resolve;
    });
    const shutdownPromise = createGracefulShutdown({
      server: {
        close: (callback) => {
          events.push('close_server');
          callback(null);
          return {} as any;
        },
      },
      stopSchedulers: [async () => {
        events.push('stop_scheduler_start');
        await stopCompleted;
        events.push('stop_scheduler_done');
      }],
      prismaClient: {
        $disconnect: jest.fn(async () => {
          events.push('disconnect_prisma');
        }),
      },
      logger: { log: jest.fn(), error: jest.fn() },
      exit: jest.fn((code: number) => {
        events.push(`exit_${code}`);
      }),
    })('SIGTERM');

    await Promise.resolve();
    expect(events).toEqual(['stop_scheduler_start', 'close_server']);

    resolveStop?.();
    await shutdownPromise;

    expect(events).toEqual([
      'stop_scheduler_start',
      'close_server',
      'stop_scheduler_done',
      'disconnect_prisma',
      'exit_0',
    ]);
  });

  it('reuses the in-flight shutdown promise for repeated signals', async () => {
    let closeCallback: ((error?: Error | null) => void) | null = null;
    const close = jest.fn((callback: (error?: Error | null) => void) => {
      closeCallback = callback;
      return {} as any;
    });
    const stopScheduler = jest.fn();
    const disconnect = jest.fn().mockResolvedValue(undefined);
    const exit = jest.fn();
    const shutdown = createGracefulShutdown({
      server: { close },
      stopSchedulers: [stopScheduler],
      prismaClient: { $disconnect: disconnect },
      logger: { log: jest.fn(), error: jest.fn() },
      exit,
    });

    const firstShutdown = shutdown('SIGTERM');
    const secondShutdown = shutdown('SIGINT');

    await Promise.resolve();

    expect(firstShutdown).toBe(secondShutdown);
    expect(close).toHaveBeenCalledTimes(1);
    expect(stopScheduler).toHaveBeenCalledTimes(1);

    closeCallback?.(null);
    await firstShutdown;

    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('exits successfully when the server is already stopped', async () => {
    const close = jest.fn((callback: (error?: Error | null) => void) => {
      callback({ code: 'ERR_SERVER_NOT_RUNNING' } as Error & { code: string });
      return {} as any;
    });
    const stopScheduler = jest.fn();
    const disconnect = jest.fn().mockResolvedValue(undefined);
    const logger = { log: jest.fn(), error: jest.fn() };
    const exit = jest.fn();

    await createGracefulShutdown({
      server: { close },
      stopSchedulers: [stopScheduler],
      prismaClient: { $disconnect: disconnect },
      logger,
      exit,
    })('SIGTERM');

    expect(stopScheduler).toHaveBeenCalledTimes(1);
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('exits with failure when server shutdown returns another error', async () => {
    const shutdownError = new Error('close failed');
    const close = jest.fn((callback: (error?: Error | null) => void) => {
      callback(shutdownError);
      return {} as any;
    });
    const disconnect = jest.fn().mockResolvedValue(undefined);
    const logger = { log: jest.fn(), error: jest.fn() };
    const exit = jest.fn();

    await createGracefulShutdown({
      server: { close },
      stopSchedulers: [],
      prismaClient: { $disconnect: disconnect },
      logger,
      exit,
    })('SIGTERM');

    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith('Graceful shutdown failed');
    expect(exit).toHaveBeenCalledWith(1);
  });
});
