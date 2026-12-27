import net from 'node:net';

const patched = Symbol.for('adpulse.loopbackServers');
type Listen = (this: net.Server, ...args: unknown[]) => net.Server;
type Internals = typeof net & { _createServerHandle(host: string, port: number, family: 4): unknown };

/**
 * Supertest calls `app.listen(0)` and then connects to 127.0.0.1. That listener is bound to every address,
 * and macOS can give it a port that another local program already holds on 127.0.0.1. The request then reaches
 * that program, and the test sees an unrelated 401, 403 or 404. Binding to 127.0.0.1 makes the port exclusive.
 * The handle is created here because `listen(0, host)` resolves too late for Supertest to read the port.
 */
export function bindTestServersToLoopback() {
  const prototype = net.Server.prototype as unknown as { listen: Listen; [patched]?: true };
  if (prototype[patched]) return;
  const listen = prototype.listen;
  prototype.listen = function (...args) {
    const usesRandomPort = args[0] === 0 && (args.length === 1 || (args.length === 2 && typeof args[1] === 'function'));
    return usesRandomPort
      ? listen.call(this, (net as Internals)._createServerHandle('127.0.0.1', 0, 4), ...args.slice(1))
      : listen.apply(this, args);
  };
  prototype[patched] = true;
}
