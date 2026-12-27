import { readFileSync } from 'node:fs';

const file = process.argv[2];
const tables = new Map();
const groups = new Map();
function invalid(reason) {
  throw new Error(`Invalid fingerprint ${file}: ${reason}`);
}
for (const line of readFileSync(file, 'utf8').trimEnd().split('\n')) {
  const row = /^rows ([A-Za-z_][A-Za-z_0-9]*) (0|[1-9]\d*)$/.exec(line);
  if (row && !tables.has(row[1])) {
    tables.set(row[1], BigInt(row[2]));
    continue;
  }
  const group = /^(payments|refunds) ([A-Za-z_][A-Za-z_0-9]*) ([A-Z]{3}) ([1-9]\d*) -?\d+\.\d{9}$/.exec(line);
  if (!group || groups.has(group.slice(1, 4).join(' '))) invalid(`unexpected or duplicate line: ${line}`);
  groups.set(group.slice(1, 4).join(' '), BigInt(group[4]));
}
for (const table of ['User', 'Workspace', 'PaymentRecord', 'PaymentRefund', 'ReportRun', 'ReportCampaignRow', 'ReleaseMaintenance', '_prisma_migrations']) {
  if (!tables.has(table)) invalid(`missing table ${table}`);
}
if (!tables.get('_prisma_migrations')) invalid('no migration records');
for (const [kind, table] of [['payments', 'PaymentRecord'], ['refunds', 'PaymentRefund']]) {
  const groupedRows = [...groups].filter(([key]) => key.startsWith(`${kind} `))
    .reduce((sum, [, count]) => sum + count, 0n);
  if (groupedRows !== tables.get(table)) invalid(`${kind} group counts do not match ${table}`);
}
