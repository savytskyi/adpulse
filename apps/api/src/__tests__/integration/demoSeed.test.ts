import { providerAxios } from '../../lib/providerRequests';
import { MetaAudienceAuthService } from '../../modules/adPulse/socialAudience/metaAudienceAuthService';
import prisma from '../../lib/database';
import { SocialAudienceService } from '../../modules/adPulse/socialAudience/socialAudienceService';
import { SUPPORTED_ATTRIBUTION_MODELS } from '../../modules/adPulse/attribution/attributionModels';
import { createLocalAccount } from '../../scripts/localAccounts';
import { seedMockData } from '../../scripts/seedMockData';

const originalEnv = { ...process.env };

afterAll(() => { process.env = originalEnv; });
afterEach(() => jest.restoreAllMocks());

it('seeds a demo whose attribution and customers add up', async () => {
  process.env.ADPULSE_DEPLOYMENT = 'self-hosted';
  jest.spyOn(process.stdout, 'write').mockReturnValue(true);
  await createLocalAccount('demo-owner@example.com', 'Demo Owner', 'USD');
  await createLocalAccount('demo-guest@example.com', 'Second Demo Owner', 'USD');
  const refuseTransport = () => Promise.reject(new Error('Provider transport is disabled for demo seeding'));
  const providerCalls = [
    jest.spyOn(providerAxios, 'get').mockImplementation(refuseTransport),
    jest.spyOn(providerAxios, 'post').mockImplementation(refuseTransport),
    jest.spyOn(providerAxios, 'delete').mockImplementation(refuseTransport),
    jest.spyOn(MetaAudienceAuthService.prototype, 'refreshManagedSources').mockImplementation(refuseTransport),
  ];
  await seedMockData(21);
  for (const call of providerCalls) expect(call).not.toHaveBeenCalled();

  const owner = await prisma.user.findFirstOrThrow({ where: { email: 'demo-owner@example.com' } });
  const { id: workspaceId } = await prisma.workspace.findFirstOrThrow({ where: { ownerUserId: owner.id } });
  const day = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
  const legacyMarker = { source: 'local_mock_data' };
  await Promise.all([
    prisma.socialAudienceConnection.updateMany({ where: { workspaceId }, data: { metadata: legacyMarker } }),
    prisma.socialAudienceAuthConnection.updateMany({ where: { workspaceId }, data: { metadata: legacyMarker } }),
  ]);
  const legacy = await new SocialAudienceService().getDailyAudienceRows({ userId: owner.id, workspaceId }, { dateFrom: day, dateTo: day });
  expect(legacy.some((row) => row.provider === 'instagram')).toBe(true);
  for (const call of providerCalls) expect(call).not.toHaveBeenCalled();

  const sales = await prisma.adPulsePurchase.aggregate({ where: { workspaceId }, _count: true, _sum: { amount: true } });

  // Every model splits the same revenue, and no two models split it the same way.
  const splits = await Promise.all(SUPPORTED_ATTRIBUTION_MODELS.map(async (attributionModel) => {
    const conversions = await prisma.attributedConversion.findMany({ where: { workspaceId, attributionModel }, include: { credits: true } });
    const byCampaign = new Map<string, number>();
    let total = 0;
    for (const { campaignId, revenueAmount } of conversions.flatMap(({ credits }) => credits)) {
      total += Number(revenueAmount);
      if (campaignId) byCampaign.set(campaignId, (byCampaign.get(campaignId) || 0) + Number(revenueAmount));
    }
    expect(conversions).toHaveLength(sales._count);
    expect(total).toBeCloseTo(Number(sales._sum.amount), 2);
    expect(byCampaign.size).toBeGreaterThan(5);
    return JSON.stringify([...byCampaign].map(([id, amount]) => [id, amount.toFixed(2)]).sort());
  }));
  expect(new Set(splits).size).toBe(SUPPORTED_ATTRIBUTION_MODELS.length);

  // The profile summary agrees with the payments listed below it.
  const people = await prisma.person.findMany({ where: { workspaceId }, include: { paymentRecords: true, paymentRefunds: true } });
  expect(people.some(({ purchaseCount }) => purchaseCount > 1)).toBe(true);
  expect(people.some(({ purchaseCount }) => purchaseCount === 0)).toBe(true);
  for (const person of people) {
    const sum = (rows: Array<{ amount: unknown }>) => rows.reduce((total, { amount }) => total + Number(amount), 0);
    expect(person.purchaseCount).toBe(person.paymentRecords.length);
    expect(Number(person.ltvAmount)).toBeCloseTo(sum(person.paymentRecords) - sum(person.paymentRefunds), 2);
    expect(person.paymentRecords.every(({ occurredAt }) => occurredAt >= person.firstSeenAt)).toBe(true);
  }
}, 240_000);
