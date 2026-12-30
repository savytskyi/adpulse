import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { credentialColumns, otherSecretLikeColumns } from '../../../modules/adPulse/workspaceDeletion/credentialErasure';
import { providerPolicies } from '../../../modules/adPulse/lifecycle/retentionPolicies';

const schema = readFileSync(join(__dirname, '../../../../prisma/schema.prisma'), 'utf8');
const models = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)].map(([, name, body]) => ({ name: name!, body: body! }));

describe('credential inventory', () => {
  it('knows every column of the schema that looks like a secret', () => {
    const secretLike = models.flatMap(({ name, body }) => [...body.matchAll(/^ {2}(\w+)\s+(?:String|Json|Bytes|Int|DateTime)\b/gm)]
      .map(([, column]) => column!)
      .filter((column) => /encrypted|token|secret|password|credential|apiKey|verifier|privateKey/i.test(column))
      .map((column) => `${name}.${column}`));
    const known = new Set([
      ...Object.entries(credentialColumns).flatMap(([table, columns]) => columns.map((column) => `${table}.${column}`)),
      ...Object.keys(otherSecretLikeColumns),
    ]);

    expect(secretLike.length).toBeGreaterThan(30);
    expect(secretLike.filter((column) => !known.has(column))).toEqual([]);
    expect([...known].filter((column) => !secretLike.includes(column) && !/appSecretRef|secretHash|secretPreview/.test(column))).toEqual([]);
  });

  it('lets a workspace deletion reach every table that belongs to a workspace', () => {
    const outside = models
      .filter(({ body }) => /^ {2}workspaceId\s+String/m.test(body))
      .filter(({ body }) => !/^ {2}workspace\s+Workspace\??\s+@relation\(.*onDelete: Cascade/m.test(body))
      .map(({ name }) => name).sort();
    // AdPulse's own charges stay. A permit lives for seconds.
    expect(outside).toEqual(['AdPulseProviderPermit', 'Transaction']);
  });
});

describe('provider policies', () => {
  const enumValues = (name: string) => new RegExp(`^enum ${name} \\{([\\s\\S]*?)^\\}`, 'm').exec(schema)![1]!.match(/^ {2}\w+/gm)!.map((value) => value.trim());

  it('covers every provider that can store data', () => {
    const used = (pick: (sources: (typeof providerPolicies)[number]['sources']) => string | string[] | undefined) => (
      providerPolicies.flatMap(({ sources }) => pick(sources) || []).sort());
    expect(used(({ ads }) => ads)).toEqual(enumValues('AdPlatform').sort());
    expect(used(({ payments }) => payments)).toEqual(enumValues('PaymentIntegrationProvider').sort());
    expect(used(({ audience }) => audience)).toEqual(enumValues('SocialAudienceProvider').sort());
  });

  it('gives a period only with an official source, and never the same one to every provider', () => {
    for (const policy of providerPolicies) {
      if (policy.maxAgeDays || policy.maxDaysWithoutAuthorization || policy.afterDisconnect) {
        expect(policy.basis).toBe('official');
        expect(policy.policyUrl).toMatch(/^https:/);
      }
      if (policy.afterDisconnect) expect(policy.afterDisconnect.startDays).toBeLessThan(policy.afterDisconnect.deadlineDays);
    }
    expect(Object.fromEntries(providerPolicies.flatMap(({ key, afterDisconnect }) => (afterDisconnect ? [[key, afterDisconnect.deadlineDays]] : []))))
      .toEqual({ youtube: 7, linkedin: 10, slack: 14, shopify: 30 });
  });
});
