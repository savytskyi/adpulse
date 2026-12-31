// Loaded with `node --require` into every Node process of a verification, also inside its containers and in the processes
// that they start. A connection or a name lookup that would leave the verified stack is refused before anything is sent,
// and recorded. The record makes the check fail later, also when the program caught the error.
//
//   ADPULSE_EGRESS_LOG     where to record. One line of JSON for each process and each refusal
//   ADPULSE_EGRESS_ALLOW   names of the other containers of the stack, separated by commas
//
// A record holds the program, the host and the port. Never a path, a query, a header or an argument, which can be secret.
const { appendFileSync } = require('node:fs');
const dgram = require('node:dgram');
const dns = require('node:dns');
const { syncBuiltinESMExports } = require('node:module');
const net = require('node:net');

const file = process.env.ADPULSE_EGRESS_LOG;
if (!file) throw new Error('Set ADPULSE_EGRESS_LOG to the file for the record of outside connections');
const allowed = new Set(['', 'localhost', '0.0.0.0', '::', '::1', ...(process.env.ADPULSE_EGRESS_ALLOW ?? '').split(',').map((name) => name.trim()).filter(Boolean)]);
const isInside = (host) => host === undefined || host === null || allowed.has(String(host).toLowerCase()) || (net.isIPv4(String(host)) && String(host).startsWith('127.'));
const program = (process.argv[1] ?? 'node -e').split(/[\\/]/).slice(-3).join('/');
// Without a record nothing is proven, so a failure to write ends the process.
const record = (entry) => appendFileSync(file, `${JSON.stringify({ ...entry, program, pid: process.pid })}\n`);
const refuse = (kind, host, port) => {
  record({ event: 'refused', kind, host: String(host).slice(0, 253), ...(port ? { port: Number(port) } : {}) });
  return Object.assign(new Error(`Refused during verification: ${kind} ${host}`), { code: 'ECONNREFUSED' });
};
/** Keeps what else is attached to the original, such as the form that util.promisify uses. */
const replace = (target, name, create) => {
  const original = target[name];
  if (typeof original !== 'function') return;
  const guarded = create(original);
  for (const key of Reflect.ownKeys(original)) if (!Reflect.has(guarded, key)) Object.defineProperty(guarded, key, Object.getOwnPropertyDescriptor(original, key));
  target[name] = guarded;
};

// HTTP, TLS, fetch and the database client all end here.
replace(net.Socket.prototype, 'connect', (connect) => function guarded(...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const isOptions = typeof first === 'object' && first !== null;
  const host = isOptions ? (first.path ? null : first.host) : typeof args[1] === 'string' ? args[1] : null;
  if (isInside(host)) return connect.apply(this, args);
  const error = refuse('connect', host, isOptions ? first.port : first);
  process.nextTick(() => this.destroy(error));
  return this;
});
replace(dgram.Socket.prototype, 'connect', (connect) => function guarded(port, address, ...rest) {
  if (typeof address !== 'string' || isInside(address)) return connect.call(this, port, address, ...rest);
  throw refuse('datagram', address, port);
});
replace(dgram.Socket.prototype, 'send', (send) => function guarded(message, ...rest) {
  const index = rest.findIndex((value) => typeof value === 'string');
  if (index < 0 || isInside(rest[index])) return send.call(this, message, ...rest);
  throw refuse('datagram', rest[index], rest[index - 1]);
});

const LOOKUPS = ['lookup', 'lookupService', 'resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveCaa', 'resolveCname', 'resolveMx', 'resolveNaptr', 'resolveNs', 'resolvePtr', 'resolveSoa', 'resolveSrv', 'resolveTlsa', 'resolveTxt', 'reverse'];
// An address needs no name server. Connecting to it is checked above.
const needsNoServer = (name, host) => isInside(host) || (name === 'lookup' && net.isIP(String(host)) !== 0);
for (const name of LOOKUPS) {
  for (const target of [dns, dns.Resolver.prototype]) {
    replace(target, name, (original) => function guarded(host, ...rest) {
      if (needsNoServer(name, host)) return original.call(this, host, ...rest);
      process.nextTick(rest.at(-1), refuse('lookup', host));
      return undefined;
    });
  }
  for (const target of [dns.promises, dns.promises.Resolver.prototype]) {
    replace(target, name, (original) => function guarded(host, ...rest) {
      return needsNoServer(name, host) ? original.call(this, host, ...rest) : Promise.reject(refuse('lookup', host));
    });
  }
}
// `import { lookup } from 'node:dns'` gets the guarded ones too.
syncBuiltinESMExports();
record({ event: 'observed' });
