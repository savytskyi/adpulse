import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const directory = new URL('../apps/api/prisma/migrations/', import.meta.url);
const migrations = readdirSync(directory, { withFileTypes: true })
  .filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
// The releases from which the upgrade is checked, by their last migration.
const older = '20261228090000_configuration_mutation_safety';
// Public main, from the first commit ad813a1 to e34f90a.
const publicMain = '20261231090000_interrupted_report_runs';
const predecessors = [older, publicMain];
const additions = [
  '20261229090000_payment_lifecycle',
  '20261229100000_shopify_archived_store_lookup',
  '20261230090000_financial_coverage_and_precision',
  '20261231090000_interrupted_report_runs',
  '20270101090000_billing_accounts',
  '20270102090000_owner_trials',
  '20270103090000_member_digest',
  '20270104090000_client_reports',
  '20270105090000_connection_invitations',
  '20270106090000_incidents',
  '20270107090000_spend_budgets',
  '20270107090000_workspace_costs',
  '20270107090000_workspace_grants',
  '20270108090000_client_portals',
  '20270109090000_derived_results',
  '20270110090000_single_workspace_payer',
  '20270111090000_provisional_client_connections',
];
assert.deepEqual(migrations.slice(-additions.length - 1), [older, ...additions],
  'Update the upgrade contract for the new release');

function releaseKey(names) {
  const hash = createHash('sha256');
  for (const name of names) {
    hash.update(name);
    hash.update(readFileSync(new URL(`${name}/migration.sql`, directory)));
  }
  return hash.digest('hex');
}

const until = (last) => migrations.slice(0, migrations.indexOf(last) + 1);
function choose(name = older) {
  assert(predecessors.includes(name), `Unknown predecessor ${name}`);
  return name;
}

// Tables that the additions create, with the predecessor that does not have them yet.
const newTables = {
  [older]: ['PaymentCoverageWindow', 'ShopifyRedaction'],
  [publicMain]: [
    'AlertPolicy', 'BillingAccount', 'BillingAccountWorkspace', 'ClientPortal', 'ClientPortalDomain', 'ClientPortalNote', 'ClientPortalSession',
    'ClientReport', 'ClientReportProfile', 'ClientReportShare', 'ConnectionInvitation', 'ConnectionInvitationStep', 'DerivedResult', 'Incident',
    'IncidentEvent', 'IncidentNotice', 'MemberDigest', 'OwnerTrial', 'ProviderSyncCompletion', 'ReportBrand', 'SpendBudget', 'WorkspaceCost',
    'WorkspaceCostSettings', 'WorkspaceGrant', 'WorkspaceGrantEvent', 'WorkspaceGrantInvitation',
  ],
};

const [mode, first, second, third] = process.argv.slice(2);
if (mode === 'keys') {
  console.log(releaseKey(until(choose(first))), releaseKey(migrations));
} else if (mode === 'before') {
  const history = readFileSync(first, 'utf8').trimEnd().split('\n');
  const from = predecessors.find((name) => history.at(-1) === name) ?? older;
  assert.deepEqual(history, until(from), 'Unexpected before migration history');
  console.log(from);
} else if (mode === 'after') {
  assert.deepEqual(readFileSync(first, 'utf8').trimEnd().split('\n'), migrations, 'Unexpected after migration history');
} else if (mode === 'changes') {
  const from = choose(third);
  const applied = BigInt(migrations.length - until(from).length);
  const before = readFileSync(first, 'utf8').trimEnd().split('\n');
  const expected = before.map(line => line.replace(
    /^(rows (?:ReleaseMaintenance|_prisma_migrations) )(\d+)$/,
    (_, prefix, count) => prefix + (BigInt(count) + (prefix.includes('_prisma_migrations') ? applied : 1n)),
  ));
  for (const release of predecessors.slice(predecessors.indexOf(from))) expected.push(...newTables[release].map((table) => `rows ${table} 0`));
  expected.sort();
  assert.deepEqual(readFileSync(second, 'utf8').trimEnd().split('\n'), expected, 'Unexpected upgrade data changes');
} else {
  throw new Error('Specify keys, before, after or changes');
}
