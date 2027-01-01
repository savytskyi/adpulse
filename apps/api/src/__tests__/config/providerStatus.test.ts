/** Keeps docs/provider-status.json true to the code. A pass is not evidence that a provider works. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isLinkedInAdsEnabled, isYouTubeEnabled } from '../../config/deployment';
import { versionedApis } from '../../config/providerVersions';
import { providerPolicies } from '../../modules/adPulse/lifecycle/retentionPolicies';

const FAILURE_CASES = ['expiredAccess', 'reconnect', 'pagination', 'duplicates', 'partialAnswer', 'zeroOrMissing', 'rateLimit'] as const;
type Connector = {
  key: string; label: string; category: string; status: string; historicalHostedUse: string;
  defaults: { community: string; cloud: string }; switch: string | null; credentials: string[]; apiVersion: string | null;
  retentionPolicy: string | null; evidence: string[]; demo: { seed: string | null; scenarios: string[] }; liveCheck: string;
  failureCases: Record<(typeof FAILURE_CASES)[number], [string, string] | null>;
  liveVerification?: { date: string; revision: string; apiVersion: string; accountType: string };
};

const root = join(__dirname, '../../../../..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const readSources = (path: string): string => readdirSync(join(root, path), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && /\.(ts|tsx|mjs)$/.test(entry.name) && !/__tests__|node_modules|\.test\./.test(join(entry.parentPath, entry.name)))
  .map((entry) => readFileSync(join(entry.parentPath, entry.name), 'utf8')).join('\n');

const status = JSON.parse(read('docs/provider-status.json')) as {
  vocabulary: Record<'status' | 'historicalHostedUse' | 'defaults', Record<string, string>>; demo: { scenarios: Record<string, string> }; connectors: Connector[];
};
const { connectors } = status;
const apiSource = readSources('apps/api/src');
const find = (key: string) => connectors.find((connector) => connector.key === key)!;

it('uses the defined words, and live only with a record of the check', () => {
  expect(new Set(connectors.map(({ key }) => key)).size).toBe(connectors.length);
  for (const connector of connectors) {
    expect(Object.keys(status.vocabulary.status)).toContain(connector.status);
    expect(Object.keys(status.vocabulary.historicalHostedUse)).toContain(connector.historicalHostedUse);
    expect(Object.keys(status.vocabulary.defaults)).toEqual(expect.arrayContaining(Object.values(connector.defaults)));
    expect(connector.liveCheck).not.toBe('');
    if (connector.status === 'live') {
      expect(connector.liveVerification).toEqual({
        date: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), revision: expect.stringMatching(/^[0-9a-f]{7,40}$/), apiVersion: expect.any(String), accountType: expect.any(String),
      });
    } else expect(connector.liveVerification).toBeUndefined();
  }
});

it('covers every provider with a retention policy, and names settings and versions that the code uses', () => {
  expect([...new Set(connectors.map(({ retentionPolicy }) => retentionPolicy).filter(Boolean))].sort()).toEqual(providerPolicies.map(({ key }) => key).sort());
  for (const { credentials, switch: name } of connectors) {
    for (const variable of name ? [...credentials, name] : credentials) expect(apiSource).toContain(variable);
  }
  expect([find('google'), find('meta'), find('linkedin'), find('shopify')].map(({ apiVersion }) => apiVersion))
    .toEqual([versionedApis.googleAds, versionedApis.metaAds, versionedApis.linkedin, versionedApis.shopify].map(({ defaultVersion }) => defaultVersion));
});

it('states the defaults of both editions as the switches decide them', () => {
  for (const [connector, isEnabled] of [[find('linkedin'), isLinkedInAdsEnabled], [find('youtube'), isYouTubeEnabled]] as const) {
    expect(isEnabled({})).toBe(false);
    expect(isEnabled({ [connector.switch!]: 'true' })).toBe(true);
    const hosted = { ADPULSE_DEPLOYMENT: 'hosted', [connector.switch!]: 'true' };
    expect([hosted, { ...hosted, ADPULSE_PROVIDER_RETENTION: 'enforce' }].map((env) => isEnabled(env))).toEqual([false, true]);
    expect(connector.defaults).toEqual({ community: 'off', cloud: 'off' });
  }
  expect(connectors.filter((connector) => connector.switch).map(({ key }) => key)).toEqual(['linkedin', 'youtube']);
});

it('points to tests that exist', () => {
  for (const { evidence, failureCases } of connectors) {
    expect(evidence.length).toBeGreaterThan(0);
    for (const file of evidence) expect(existsSync(join(root, 'apps/api/src/__tests__', file))).toBe(true);
    for (const [file, title] of Object.values(failureCases).flatMap((entry) => (entry ? [entry] : []))) {
      expect(read(`apps/api/src/__tests__/${file}`)).toContain(`'${title}'`);
    }
  }
});

it('lets the demo show exactly what the seed creates', () => {
  const seed = read('apps/api/src/scripts/seedMockData.ts');
  for (const { key, demo } of connectors) {
    expect(Object.keys(status.demo.scenarios)).toEqual(expect.arrayContaining(demo.scenarios));
    expect({ key, seeded: Boolean(demo.seed && seed.includes(`'${demo.seed}'`)) }).toEqual({ key, seeded: demo.scenarios.length > 0 });
  }
  const minimalAds = seed.match(/const minimalPlatformConfigs[\s\S]*?\n\];/)![0].match(/platform: '(\w+)'/g);
  expect(minimalAds).toEqual(["platform: 'META'"]);
  expect(connectors.filter(({ demo }) => demo.scenarios.includes('minimal')).map(({ key }) => key))
    .toEqual(['meta', 'stripe', 'paddle', 'instagram', 'facebook_page']);
});

it('says the same as the provider support page', () => {
  const page = read('docs/provider-support.md');
  const hosted: Record<string, string> = { in_use: '**In use**', not_confirmed: 'Not confirmed' };
  const release: Record<string, string> = { simulated: 'Automated tests', disabled: 'Off', live: 'Live', blocked: 'Blocked' };
  for (const { label, historicalHostedUse, status: state, demo } of connectors) {
    const row = page.split('\n').find((line) => line.startsWith(`| ${label} | `));
    expect(row?.split(' | ').slice(1, 3)).toEqual([hosted[historicalHostedUse], release[state]]);
    expect(row).toContain(demo.scenarios.length ? '| Synthetic |' : '| No |');
  }
});

it('names for every connector which failure cases have a test, and the page says the same (CORE-07)', () => {
  const section = read('docs/provider-support.md').split('## Tested failure cases')[1]!.split('\n## ')[0]!;
  for (const { key, label, failureCases } of connectors) {
    expect({ key, cases: Object.keys(failureCases ?? {}) }).toEqual({ key, cases: [...FAILURE_CASES] });
    const row = section.split('\n').find((line) => line.startsWith(`| ${label} | `));
    expect({ key, row }).toEqual({ key, row: `| ${[label, ...FAILURE_CASES.map((name) => (failureCases[name] ? 'Tested' : '—'))].join(' | ')} |` });
  }
});

it('advertises only report channels that somebody can set up (CORE-02)', () => {
  const delivery = connectors.filter(({ category }) => category === 'delivery');
  expect(delivery.map(({ key, status: state }) => [key, state])).toEqual([['telegram_reports', 'simulated'], ['mailgun', 'simulated'], ['slack_reports', 'blocked']]);
  // Nothing stores a Slack channel for messages. Whoever adds that changes the status, the README and this test together.
  const created = [...apiSource.matchAll(/notificationChannel\.(?:create|upsert)\w*\(\{[\s\S]{0,600}?type: '(\w+)'/g)].map(([, type]) => type);
  expect([...new Set(created)]).toEqual(['TELEGRAM']);
  const row = read('README.md').split('\n').find((line) => line.startsWith('| Report delivery | '))!;
  expect(row).toBe('| Report delivery | Telegram, email via Mailgun |');
  expect(find('slack')).toMatchObject({ category: 'community', status: 'simulated' });
});

it('documents only settings that something reads', () => {
  const sources = [apiSource, readSources('apps/web/src'), ...readdirSync(join(root, 'apps/api')).filter((name) => /\.(ts|mjs)$/.test(name)).map((name) => read(`apps/api/${name}`))].join('\n');
  const names = [...read('apps/api/.env.example').matchAll(/^(?:# ?)?([A-Z][A-Z0-9_]+)=/gm)].map(([, name]) => name!);
  expect(names.length).toBeGreaterThan(50);
  expect(names.filter((name) => !new RegExp(`\\b${name}\\b`).test(sources))).toEqual([]);
});
