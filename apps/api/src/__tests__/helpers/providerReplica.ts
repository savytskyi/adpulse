import prisma from '../../lib/database';
import { acquireProviderReadPermit, type ProviderName } from '../../lib/providerThrottle';

/** Runs as its own process, like one more API replica. It reports when each request held a permit. */
type Plan = { provider: ProviderName; bucket: string; workspaces: string[]; holdMs: number };
const now = () => performance.timeOrigin + performance.now();

async function main() {
  const { provider, bucket, workspaces, holdMs } = JSON.parse(process.argv[2]!) as Plan;
  await prisma.$queryRaw`SELECT 1`;
  process.send!('ready');
  await new Promise((resolve) => { process.once('message', resolve); });
  const held = await Promise.all(workspaces.map(async (workspace) => {
    try {
      const release = await acquireProviderReadPermit({ provider, bucket }, workspace, new AbortController().signal, 5_000);
      const from = now();
      await new Promise((resolve) => { setTimeout(resolve, holdMs); });
      const to = now();
      release();
      return { workspace, from, to };
    } catch (error) {
      return { workspace, error: (error as Error).name };
    }
  }));
  process.send!(held);
  // The last releases are still on their way to the database.
  await new Promise((resolve) => { setTimeout(resolve, 100); });
  await prisma.$disconnect();
  process.disconnect();
}

void main();
