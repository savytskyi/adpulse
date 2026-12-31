// The proxy of every browser in a verification. Local pages go past it, so whatever arrives here was on its way out. It
// answers nothing and records the host. A request that a test answers itself never leaves the browser and never gets here.
import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';

export async function startRefusingProxy(log) {
  const attempts = [];
  const refuse = (host, port) => {
    attempts.push(`${host}:${port}`);
    if (log) appendFileSync(log, `${JSON.stringify({ event: 'refused', kind: 'browser', host, port: Number(port), program: 'browser' })}\n`);
  };
  const server = createServer((req, res) => {
    const url = URL.parse(req.url, 'http://unknown');
    refuse(url?.hostname ?? 'unknown', url?.port || 80);
    res.writeHead(502, { connection: 'close' }).end();
  });
  server.on('connect', (req, socket) => {
    const [, host, port] = /^(.*):(\d+)$/.exec(req.url) ?? [null, req.url, 443];
    refuse(host, port);
    socket.on('error', () => undefined);
    socket.end('HTTP/1.1 502 Refused during verification\r\nConnection: close\r\n\r\n');
  });
  await new Promise((done, fail) => { server.once('error', fail).listen(0, '127.0.0.1', done); });
  return {
    /** For `launch({ proxy })` of Playwright. */
    proxy: { server: `http://127.0.0.1:${server.address().port}`, bypass: 'localhost,127.0.0.1' },
    attempts,
    stop: () => { server.closeAllConnections(); server.close(); },
  };
}
