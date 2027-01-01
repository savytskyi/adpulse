import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const directory = new URL('../apps/api/prisma/migrations/', import.meta.url);
const migrations = readdirSync(directory, { withFileTypes: true })
  .filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
const predecessor = '20261228090000_configuration_mutation_safety';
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
assert.deepEqual(migrations.slice(-additions.length - 1), [predecessor, ...additions],
  'Update the upgrade contract for the new release');

function releaseKey(names) {
  const hash = createHash('sha256');
  for (const name of names) {
    hash.update(name);
    hash.update(readFileSync(new URL(`${name}/migration.sql`, directory)));
  }
  return hash.digest('hex');
}

const [mode, first, second] = process.argv.slice(2);
const previous = migrations.slice(0, -additions.length);
if (mode === 'keys') {
  console.log(releaseKey(previous), releaseKey(migrations));
} else if (mode === 'before' || mode === 'after') {
  const expected = mode === 'before' ? previous : migrations;
  assert.deepEqual(readFileSync(first, 'utf8').trimEnd().split('\n'), expected, `Unexpected ${mode} migration history`);
} else if (mode === 'changes') {
  const before = readFileSync(first, 'utf8').trimEnd().split('\n');
  const expected = before.map(line => line.replace(
    /^(rows (?:ReleaseMaintenance|_prisma_migrations) )(\d+)$/,
    (_, prefix, count) => prefix + (BigInt(count) + (prefix.includes('_prisma_migrations') ? BigInt(additions.length) : 1n)),
  ));
  expected.push('rows AlertPolicy 0', 'rows BillingAccount 0', 'rows BillingAccountWorkspace 0', 'rows ClientPortal 0', 'rows ClientPortalDomain 0', 'rows ClientPortalNote 0', 'rows ClientPortalSession 0', 'rows ClientReport 0', 'rows ClientReportProfile 0', 'rows ClientReportShare 0', 'rows ConnectionInvitation 0', 'rows ConnectionInvitationStep 0', 'rows DerivedResult 0', 'rows Incident 0', 'rows IncidentEvent 0', 'rows IncidentNotice 0', 'rows MemberDigest 0', 'rows OwnerTrial 0', 'rows PaymentCoverageWindow 0', 'rows ProviderSyncCompletion 0', 'rows ReportBrand 0', 'rows ShopifyRedaction 0', 'rows SpendBudget 0', 'rows WorkspaceCost 0', 'rows WorkspaceCostSettings 0', 'rows WorkspaceGrant 0', 'rows WorkspaceGrantEvent 0', 'rows WorkspaceGrantInvitation 0');
  expected.sort();
  assert.deepEqual(readFileSync(second, 'utf8').trimEnd().split('\n'), expected, 'Unexpected upgrade data changes');
} else {
  throw new Error('Specify keys, before, after or changes');
}
