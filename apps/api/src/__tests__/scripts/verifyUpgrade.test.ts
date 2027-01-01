/** The contract of scripts/verify-upgrade.mjs: from which releases an upgrade is checked, and what it may change. */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(__dirname, '../../../../..');
const migrations = readdirSync(join(root, 'apps/api/prisma/migrations'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).map(({ name }) => name).sort();
const until = (last: string) => migrations.slice(0, migrations.indexOf(last) + 1);
const OLDER = '20261228090000_configuration_mutation_safety';
/** The last migration of the public main branch, from ad813a1 to e34f90a. */
const PUBLIC_MAIN = '20261231090000_interrupted_report_runs';

let directory: string;
beforeAll(() => { directory = mkdtempSync(join(tmpdir(), 'adpulse-upgrade-contract-')); });
afterAll(() => rmSync(directory, { recursive: true }));

const file = (name: string, lines: string[]) => {
  const path = join(directory, name);
  writeFileSync(path, `${lines.join('\n')}\n`);
  return path;
};
const verify = (...args: string[]) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(root, 'scripts/verify-upgrade.mjs'), ...args], { encoding: 'utf8' });
  return { status, stdout: stdout.trim(), stderr };
};

it.each([OLDER, PUBLIC_MAIN])('accepts the history that ends with %s and names it (CORE-06)', (last) => {
  expect(verify('before', file('history.txt', until(last)))).toMatchObject({ status: 0, stdout: last });
});

it('refuses a gap, an unknown end, an extra migration and the finished release', () => {
  const main = until(PUBLIC_MAIN);
  for (const history of [main.filter((name) => name !== '20261226090000_data_lifecycle'), main.slice(0, -1), [...main, '20261231100000_own_change'], migrations]) {
    expect(verify('before', file('history.txt', history))).toMatchObject({ status: 1, stderr: expect.stringContaining('Unexpected before migration history') });
  }
  expect(verify('after', file('history.txt', migrations)).status).toBe(0);
  expect(verify('after', file('history.txt', main)).status).toBe(1);
});

it('gives each predecessor its own release key, and the same key for this release', () => {
  const [older, main] = [verify('keys'), verify('keys', PUBLIC_MAIN)].map(({ stdout }) => stdout.split(' '));
  expect(verify('keys', OLDER).stdout.split(' ')).toEqual(older);
  expect(main![1]).toBe(older![1]);
  expect(new Set([older![0], main![0], main![1]]).size).toBe(3);
  expect(verify('keys', '20270101090000_billing_accounts').status).toBe(1);
});

it('expects the tables that are new after public main, and no change of a table that it already had', () => {
  const count = until(PUBLIC_MAIN).length;
  const before = ['payments stripe USD 2 30.00', 'rows PaymentCoverageWindow 3', 'rows PaymentRecord 2', 'rows ReleaseMaintenance 1', 'rows ShopifyRedaction 1', `rows _prisma_migrations ${count}`];
  const added = ['AlertPolicy', 'BillingAccount', 'BillingAccountWorkspace', 'ClientPortal', 'ClientPortalDomain', 'ClientPortalNote', 'ClientPortalSession', 'ClientReport', 'ClientReportProfile', 'ClientReportShare', 'ConnectionInvitation', 'ConnectionInvitationStep', 'DerivedResult', 'Incident', 'IncidentEvent', 'IncidentNotice', 'MemberDigest', 'OwnerTrial', 'ProviderSyncCompletion', 'ReportBrand', 'SpendBudget', 'WorkspaceCost', 'WorkspaceCostSettings', 'WorkspaceGrant', 'WorkspaceGrantEvent', 'WorkspaceGrantInvitation'];
  const after = [...before.slice(0, 3), 'rows ReleaseMaintenance 2', 'rows ShopifyRedaction 1', `rows _prisma_migrations ${migrations.length}`, ...added.map((table) => `rows ${table} 0`)].sort();
  const changes = (lines: string[]) => verify('changes', file('before.txt', before), file('after.txt', lines), PUBLIC_MAIN);
  expect(changes(after)).toMatchObject({ status: 0 });
  for (const [from, to] of [['rows PaymentCoverageWindow 3', 'rows PaymentCoverageWindow 0'], ['USD 2 30.00', 'USD 2 30.01'], ['rows BillingAccount 0', 'rows BillingAccount 1']] as const) {
    expect(changes(after.map((line) => line.replace(from, to)))).toMatchObject({ status: 1, stderr: expect.stringContaining('Unexpected upgrade data changes') });
  }
});
