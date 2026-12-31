import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from './isolated';

// The isolation of the other browser tests has to notice what a page hides. The names end in .invalid, which nobody can
// register, and the page comes from this process, so nothing here can reach anybody.
let server: Server;
let origin = '';
test.beforeAll(async () => {
  server = createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/html' }).end('<h1>Local</h1>'); });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  origin = `http://localhost:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => { server.close(); });

test('records a request that the page hides, and not one that a test answers', async ({ page, refusingProxy }) => {
  await page.route('https://answered.invalid/**', (route) => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: 'synthetic' }));
  await page.goto(origin);
  expect(await page.evaluate(() => fetch('https://answered.invalid/rates').then((response) => response.text()))).toBe('synthetic');
  expect(refusingProxy.attempts).toEqual([]);

  await page.evaluate(() => fetch('https://hidden.invalid/secret?token=secret').catch(() => undefined));
  await page.evaluate(() => new Promise<void>((done) => { const socket = new WebSocket('wss://socket.invalid/'); socket.onerror = () => done(); }));
  expect([...new Set(refusingProxy.attempts)].sort()).toEqual(['hidden.invalid:443', 'socket.invalid:443']);
  // These two were wanted. Without this line the test would fail like any other.
  refusingProxy.attempts.length = 0;
});
