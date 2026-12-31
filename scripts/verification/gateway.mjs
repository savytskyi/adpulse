// The verified stack is on a network without a way out, and Docker publishes no port from there. This process is on both
// sides and passes connections from the published port on to the app. Usage: gateway.mjs <host> <port>
import net from 'node:net';

const [host, port] = process.argv.slice(2);
net.createServer((client) => {
  const app = net.connect(Number(port), host);
  for (const [from, to] of [[client, app], [app, client]]) from.on('error', () => to.destroy()).pipe(to);
}).listen(3000, '0.0.0.0');
