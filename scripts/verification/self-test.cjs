// Tries to leave in every way that a program has, and swallows each error like a careless one. The names end in .invalid,
// which nobody can register, and the guard has to stop them before a name server is asked. See no-egress.cjs.
const dns = require('node:dns');
const dgram = require('node:dgram');
const https = require('node:https');
const net = require('node:net');

const ignore = () => undefined;
(async () => {
  await fetch('https://fetch.invalid/secret-path?token=secret').catch(ignore);
  await new Promise((done) => { https.get('https://https.invalid/').on('error', done); });
  await new Promise((done) => { net.connect(443, 'socket.invalid').on('error', done); });
  await dns.promises.resolve4('resolver.invalid').catch(ignore);
  await new Promise((done) => { dns.lookup('lookup.invalid', done); });
  const socket = dgram.createSocket('udp4');
  try { socket.send('x', 53, 'datagram.invalid'); } catch { /* A careless program goes on. */ }
  socket.close();
})();
