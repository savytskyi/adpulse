import http from 'node:http';
import type { AddressInfo } from 'node:net';

describe('test servers', () => {
  it.each([['without', []], ['with', [() => undefined]]])('bind a random port to 127.0.0.1 %s a callback', async (_name, args) => {
    const server = http.createServer();
    (server.listen as (...values: unknown[]) => http.Server)(0, ...args);
    try {
      // Supertest reads the address before the listening event.
      const address = server.address() as AddressInfo;
      expect(address.address).toBe('127.0.0.1');
      expect(address.port).toBeGreaterThan(0);
    } finally {
      await new Promise((resolve) => { server.close(resolve); });
    }
  });
});
