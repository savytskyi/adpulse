import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test as base } from '@playwright/test';

interface RefusingProxy { proxy: { server: string; bypass: string }; attempts: string[]; stop: () => void }

/**
 * A browser that reaches this computer only. Everything else goes to a proxy that refuses and records it, also a request
 * of a worker, a popup or a socket, and fails the test. A request that a test answers itself never gets there.
 */
export const test = base.extend<{ staysInside: void }, { refusingProxy: RefusingProxy }>({
  refusingProxy: [async ({ browserName: _browserName }, use) => {
    const file = pathToFileURL(join(__dirname, '../scripts/verification/refusing-proxy.mjs')).href;
    const { startRefusingProxy } = await import(file) as { startRefusingProxy: () => Promise<RefusingProxy> };
    const started = await startRefusingProxy();
    await use(started);
    started.stop();
  }, { scope: 'worker' }],
  launchOptions: [async ({ launchOptions, refusingProxy }, use) => { await use({ ...launchOptions, proxy: refusingProxy.proxy }); }, { scope: 'worker' }],
  staysInside: [async ({ refusingProxy }, use) => {
    refusingProxy.attempts.length = 0;
    await use();
    expect(refusingProxy.attempts, 'requests that would have left this computer').toEqual([]);
  }, { auto: true }],
});
export { expect };
export type { Page, Response } from '@playwright/test';
