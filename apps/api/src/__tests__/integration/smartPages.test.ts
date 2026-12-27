import express from 'express';
import { createApp } from '../../app';
import { CANONICAL_ATTRIBUTION_MODEL_VERSION, SOURCE_ATTRIBUTION_MODEL } from '../../modules/adPulse/attribution/attributionModels';
import request from 'supertest';
import prisma from '../../lib/database';
import { errorHandler } from '../../middleware/errorHandler';
import adPulseRoutes from '../../modules/adPulse/routes';
import type { SmartLinkPageDetailResponse, SmartLinkPageInsightResponse } from '../../modules/adPulse/smartLinks/smartLinkPagesTypes';
import { SMART_LINK_SLUG_ATTEMPTS } from '../../modules/adPulse/smartLinks/smartLinkPageSlug';
import { issueAccessToken } from './sessionFixture';

const app = express();
app.use(express.json());
app.use('/api/ad-pulse', adPulseRoutes);
app.use(errorHandler);
const server = app.listen(0, '127.0.0.1');
afterAll(() => server.close());

const scope = { userId: 'pages-owner', workspaceId: 'pages-workspace' };
let token: string;

beforeEach(async () => {
  const owner = await prisma.user.create({ data: { id: scope.userId, name: 'Owner' } });
  await prisma.workspace.create({ data: {
    id: scope.workspaceId, ownerUserId: owner.id, name: 'Smart Pages',
    complimentaryAccessUntil: new Date('2099-01-01'),
    members: { create: { userId: owner.id, role: 'OWNER' } },
  } });
  token = await issueAccessToken(owner);
});

function api(method: 'get' | 'post' | 'put' | 'delete', path: string) {
  return request(server)[method](`/api/ad-pulse${path}`)
    .set('Authorization', `Bearer ${token}`)
    .set('x-ad-pulse-workspace-id', scope.workspaceId);
}

async function newPage(slug: string) {
  const page = await prisma.smartLinkPage.create({ data: { ...scope, name: slug, slug } });
  const a = await prisma.smartLinkPageVariant.create({ data: { ...scope, pageId: page.id, name: 'Same variant name', contentJson: [] } });
  const b = await prisma.smartLinkPageVariant.create({ data: { ...scope, pageId: page.id, name: 'Same variant name', contentJson: [] } });
  return { page, a, b };
}

it('describes all eligible events, including 3,000 older events and repeated outcomes', async () => {
  const { page, a, b } = await newPage('scope');
  const recent = new Date('2025-11-02T00:00:00Z');
  const older = new Date('2025-01-01T00:00:00Z');
  const read = async (): Promise<SmartLinkPageInsightResponse[]> => (await api('get', `/smart-pages/${page.id}/insights`).expect(200)).body;

  async function add(count: number, eventName: string, variantId: string, createdAt = recent) {
    await prisma.smartLinkPageEvent.createMany({ data: Array.from({ length: count }, () => ({
      projectId: scope.userId, workspaceId: scope.workspaceId, pageId: page.id, visitorId: 'fixture',
      variantId, eventName, createdAt, utmSource: variantId === a.id ? 'Alpha' : 'Beta',
      device: variantId === a.id ? 'mobile' : 'desktop',
    })) });
  }

  await add(2300, 'ADPULSE_PAGE_VIEW', a.id);
  await add(2300, 'ADPULSE_PAGE_VIEW', b.id);
  await add(200, 'ADPULSE_CTA_CLICK', a.id);
  await add(50, 'ADPULSE_CTA_CLICK', b.id);
  await add(100, 'ADPULSE_LEAD', a.id);
  await add(20, 'ADPULSE_SIGNUP', b.id);
  await add(30, 'CUSTOM', b.id);
  const recentOnly = await read();
  expect(recentOnly[0]).toMatchObject({
    type: 'RECORDED_EVENT_ACTIVITY',
    observation: { eventCount: 5000 },
  });

  await add(2000, 'ADPULSE_PAGE_VIEW', b.id, older);
  await add(1000, 'ADPULSE_PURCHASE', b.id, older);
  await add(1, 'ADPULSE_LEAD', a.id, new Date('2098-01-01'));
  const all = await read();
  expect(all).toHaveLength(1);
  expect(all[0]).toMatchObject({
    type: 'RECORDED_EVENT_ACTIVITY',
    severity: 'INFO',
    observation: {
      scope: 'all_recorded_history', completeness: 'complete', eventCount: 8000, views: 6600,
      clicks: 250, conversions: 1120, firstEventAt: older.toISOString(),
    },
    metadata: {
      variants: expect.arrayContaining([
        expect.objectContaining({ id: a.id, views: 2300, clicks: 200, conversions: 100 }),
        expect.objectContaining({ id: b.id, views: 4300, clicks: 50, conversions: 1020 }),
      ]),
      sources: expect.arrayContaining([
        expect.objectContaining({ source: 'Beta', views: 4300, conversions: 1020 }),
        expect.objectContaining({ source: 'Alpha', views: 2300, conversions: 100 }),
      ]),
      devices: expect.arrayContaining([
        expect.objectContaining({ device: 'mobile', views: 2300, conversions: 100 }),
        expect.objectContaining({ device: 'desktop', views: 4300, conversions: 1020 }),
      ]),
    },
  });
  expect(all[0].description).toContain('One visit can produce several outcome events');
  expect(all[0].observation?.end).toBe(all[0].createdAt);
});

it('describes tiny samples without implying a conversion probability or a winner', async () => {
  const { page, a } = await newPage('evidence');
  const path = `/smart-pages/${page.id}/insights`;
  expect((await api('get', path).expect(200)).body[0]).toMatchObject({
    type: 'NO_EVENT_DATA', observation: { eventCount: 0, firstEventAt: null },
  });
  const common = { projectId: scope.userId, workspaceId: scope.workspaceId, pageId: page.id, visitorId: 'fixture', variantId: a.id };
  await prisma.smartLinkPageEvent.createMany({ data: [
    ...Array.from({ length: 10 }, () => ({ ...common, eventName: 'ADPULSE_PAGE_VIEW', utmSource: 'email' })),
    ...Array.from({ length: 10 }, () => ({ ...common, eventName: 'ADPULSE_PAGE_VIEW', utmSource: '' })),
  ] });
  expect((await api('get', path).expect(200)).body[0]).toMatchObject({
    type: 'RECORDED_EVENT_ACTIVITY', severity: 'INFO', observation: { views: 20, conversions: 0 },
  });
  await prisma.smartLinkPageEvent.createMany({ data: [
    { ...common, eventName: 'ADPULSE_LEAD', utmSource: 'email' },
    { ...common, eventName: 'ADPULSE_LEAD', utmSource: null },
  ] });
  expect((await api('get', path).expect(200)).body[0]).toMatchObject({
    type: 'RECORDED_EVENT_ACTIVITY', severity: 'INFO', observation: { views: 20, conversions: 2 },
  });
});

it('returns stable variant IDs with measured counts even when labels match', async () => {
  const { page, a, b } = await newPage('variants');
  await prisma.smartLinkPageVisit.create({ data: { ...scope, pageId: page.id, variantId: a.id, visitorId: 'fixture', url: 'https://adpulse.test/pages/variants' } });

  const { body } = await api('get', `/smart-pages/${page.id}/analytics`).expect(200);
  expect(body.byVariant).toEqual(expect.arrayContaining([
    expect.objectContaining({ variantId: a.id, label: a.name, visits: 1 }),
    expect.objectContaining({ variantId: b.id, label: b.name, visits: 0 }),
  ]));
});

it('keeps template guidance out of created content and validates legacy copy before rendering a publication', async () => {
  const created: SmartLinkPageDetailResponse = (await api('post', '/smart-pages').send({ templateId: 'creator_course_funnel' }).expect(201)).body;
  const path = `/smart-pages/${created.id}`;
  const variant = {
    id: created.variants[0].id,
    status: created.variants[0].status,
    name: created.variants[0].name,
    trafficWeight: created.variants[0].trafficWeight,
    content: created.variants[0].content,
    ctas: created.variants[0].ctas.map(({ id, type, label }) => ({
      id, type, label, destinationUrl: type === 'telegram_bot' ? 'https://t.me/course_enrollment_bot' : 'https://offers.adpulse.test/course',
    })),
  };
  const hero = variant.content.find((block) => block.type === 'hero');
  expect(hero).toMatchObject({ title: '' });
  expect(JSON.stringify(variant.content)).not.toContain('Say in one sentence');
  await api('put', path).send({ revision: 0, status: 'draft', variants: [variant] }).expect(200);
  const incomplete = await api('put', path).send({ revision: 1, status: 'published', variants: [variant] }).expect(400);
  expect(incomplete.body.error).toContain('Hero title is required');
  const inList = async () => (await api('get', '/smart-pages').expect(200)).body
    .find((page: { id: string }) => page.id === created.id);
  expect(await inList()).toMatchObject({ status: 'draft', publicUrl: null });

  if (!hero) throw new Error('Missing starter hero');
  const oldHero = { ...hero, title: 'Say in one sentence what people get.', subtitle: 'Add who it is for and what happens after the click.' };
  const oldContent = variant.content.map((block) => block.id === hero.id ? oldHero : block);
  await prisma.smartLinkPageVariant.update({ where: { id: variant.id }, data: { contentJson: oldContent } });
  const partiallyEdited = oldContent.map((block) => block.type === 'hero' ? { ...block, title: 'Build your first campaign' } : block);
  const legacy = await api('put', path).send({ revision: 1, status: 'published', variants: [{ ...variant, content: partiallyEdited }] }).expect(400);
  expect(legacy.body.error).toContain('template instructions');

  const completed = partiallyEdited.map((block) => block.type === 'hero' ? { ...block, subtitle: 'A practical workshop for small teams.' } : block);
  expect((await api('get', path).expect(200)).body.publicUrl).toBeNull();
  const published = (await api('put', path).send({
    revision: 1, status: 'published', variants: [{ ...variant, content: completed }],
  }).expect(200)).body;
  expect(published.publicUrl).toContain(`/p/${created.slug}`);
  expect(await inList()).toMatchObject({ status: 'published', publicUrl: published.publicUrl });
  const render = () => request(server).post(`/api/ad-pulse/public/pages/${created.slug}/render`)
    .send({ visitorId: 'public-visitor', currentUrl: published.publicUrl });
  const { body } = await render().expect(200);
  expect(JSON.stringify(body)).toContain('Build your first campaign');
  expect(JSON.stringify(body)).not.toContain('Add who it is for');
  await api('delete', path).send({ revision: 2 }).expect(200);
  await render().expect(404);
  expect(await inList()).toMatchObject({ status: 'archived', publicUrl: null });
  expect((await api('get', path).expect(200)).body.publicUrl).toBeNull();
});

it('preserves CTA measurements and token-only attribution through editing and retirement', async () => {
  const { page, a, b } = await newPage('history');
  const scopeVariant = { ...scope, pageId: page.id, variantId: a.id };
  const button = await prisma.smartLinkPageCta.create({ data: {
    ...scopeVariant, label: 'Original button', type: 'TELEGRAM_BOT', destinationUrl: 'https://t.me/fixture_bot',
  } });
  const visit = await prisma.smartLinkPageVisit.create({ data: {
    ...scopeVariant, visitorId: 'independent-visitor', url: 'https://adpulse.test/p/history',
  } });
  const profile = await prisma.adPulseIdentityProfile.create({ data: { workspaceId: scope.workspaceId } });
  const occurredAt = new Date('2026-03-26T12:00:00Z');
  const touch = await prisma.adPulseAttributionTouch.create({ data: {
    profileId: profile.id, workspaceId: scope.workspaceId, sourceApp: 'fixture', sourceType: 'smart_link_tracking_token',
    fingerprint: 'fixture-touch', occurredAt,
  } });
  const event = await prisma.adPulseEvent.create({ data: {
    profileId: profile.id, tenantId: scope.userId, workspaceId: scope.workspaceId, type: 'purchase',
    domain: 'commerce', sourceApp: 'fixture', occurredAt,
  } });
  await prisma.attributedConversion.create({ data: {
    projectId: scope.userId, workspaceId: scope.workspaceId, userId: profile.id, conversionEventId: event.id,
    revenueAmount: 12.5, currency: 'EUR', attributionModel: SOURCE_ATTRIBUTION_MODEL,
    attributionModelVersion: CANONICAL_ATTRIBUTION_MODEL_VERSION, source: 'telegram', touchpointId: touch.id,
    conversionTime: occurredAt, attributionWindowDays: 30,
  } });
  const consumed = await prisma.smartLinkTrackingToken.create({ data: {
    ...scopeVariant, token: 'historical-consumed-fixture', ctaId: button.id, attributionTouchId: touch.id,
    status: 'CONSUMED', consumedAt: occurredAt, metadata: { ctaType: 'telegram_bot', destinationProvider: 'telegram' },
  } });
  const outstanding = await prisma.smartLinkTrackingToken.create({ data: {
    ...scopeVariant, token: 'historical-outstanding-fixture', ctaId: button.id,
    metadata: { ctaType: 'telegram_bot', destinationProvider: 'telegram' },
  } });
  const click = await prisma.smartLinkPageCtaClick.create({ data: {
    ...scopeVariant, ctaId: button.id, visitId: visit.id, destinationUrl: 'https://t.me/fixture_bot',
  } });
  const path = `/smart-pages/${page.id}`;
  const measure = async () => (await api('get', `${path}/analytics`).expect(200)).body;
  const before = await measure();
  expect(before.summary).toMatchObject({ visits: 1, clicks: 1, messagingStarts: 1, telegramStarts: 1, payments: 1, revenue: 12.5 });

  const secondButton = await prisma.smartLinkPageCta.create({ data: {
    ...scopeVariant, position: 1, label: 'Second button', type: 'EXTERNAL_URL', destinationUrl: 'https://offers.adpulse.test/second',
  } });
  const other = { id: secondButton.id, label: secondButton.label, type: 'external_url', destinationUrl: secondButton.destinationUrl };
  const renamed = { id: button.id, label: 'Renamed button', type: 'external_url', destinationUrl: 'https://offers.adpulse.test/first' };
  const active = { id: a.id, name: 'Renamed version', status: 'draft', content: [] };
  const secondary = { id: b.id, name: b.name, status: 'draft', content: [], ctas: [] };

  const saved = (await api('put', path).send({
    revision: 0, variants: [{ ...active, ctas: [other, renamed] }, secondary],
  }).expect(200)).body;
  expect(saved.variants.find((variant: { id: string }) => variant.id === a.id).ctas.map((cta: { label: string }) => cta.label))
    .toEqual(['Second button', 'Renamed button']);
  expect((await measure()).summary).toEqual(before.summary);

  const afterButtonRemoval = (await api('put', path).send({
    revision: 1, variants: [{ ...active, ctas: [other] }, secondary],
  }).expect(200)).body;
  expect(afterButtonRemoval.variants.find((variant: { id: string }) => variant.id === a.id).ctas)
    .toEqual([expect.objectContaining({ label: 'Second button' })]);
  expect((await measure()).summary).toEqual(before.summary);
  expect(await prisma.smartLinkPageCta.findUnique({ where: { id: button.id } })).toMatchObject({ retiredAt: expect.any(Date) });
  await request(createApp()).get(`/r/page-cta/${button.id}`).expect(404);

  const retired = (await api('put', path).send({
    revision: 2, variants: [{ ...secondary, ctas: [{ label: 'Replacement', type: other.type, destinationUrl: other.destinationUrl }] }],
  }).expect(200)).body;
  expect(retired.variants.map((variant: { id: string }) => variant.id)).toEqual([b.id]);
  expect((await measure()).summary).toEqual(before.summary);
  expect(await prisma.smartLinkPageCtaClick.findUnique({ where: { id: click.id } })).toEqual(click);
  expect(await prisma.smartLinkTrackingToken.findUnique({ where: { id: consumed.id } })).toEqual(consumed);

  await request(server).post('/api/ad-pulse/public/tracking-tokens/consume').send({
    token: outstanding.token, eventType: 'telegram_bot_start', sourcePlatform: 'telegram',
    externalUserId: '12345',
  }).expect(200);
  expect(await prisma.smartLinkTrackingToken.findUnique({ where: { id: outstanding.id } }))
    .toMatchObject({ status: 'CONSUMED', attributionTouchId: expect.any(String) });

  // Deliberate tenant erasure still reaches the facts.
  await prisma.workspace.delete({ where: { id: scope.workspaceId } });
  expect(await prisma.smartLinkPageCtaClick.count({ where: { id: click.id } })).toBe(0);
  expect(await prisma.smartLinkTrackingToken.count({ where: { id: consumed.id } })).toBe(0);
});

it.each(['save', 'archive'] as const)('rejects a stale save across a concurrent %s by another session', async (transition) => {
  const { page } = await newPage('concurrent');
  const anotherSession = await issueAccessToken(await prisma.user.findUniqueOrThrow({ where: { id: scope.userId } }));
  const path = `/smart-pages/${page.id}`;
  const stale = (await api('get', path).expect(200)).body;
  const edit = (name: string) => api('put', path).set('Authorization', `Bearer ${anotherSession}`).send({ name, revision: stale.revision });
  if (transition === 'save') {
    const edits = await Promise.all([edit('First editor'), api('put', path).send({ name: 'Second editor', revision: stale.revision })]);
    expect(edits.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect((await api('get', path).expect(200)).body).toMatchObject({ name: edits.find(({ status }) => status === 200)!.body.name, revision: 1 });
  } else {
    await api('delete', path).send({ revision: stale.revision }).expect(200);
    expect((await edit('Stale edit').expect(409)).body.code).toBe('SMART_PAGE_REVISION_CONFLICT');
    expect((await api('get', path).expect(200)).body).toMatchObject({ status: 'archived', revision: 1 });
  }
  await api('put', path).send({ name: 'Unversioned client' }).expect(400);
  await api('delete', path).send({ revision: stale.revision }).expect(409);
  expect((await api('post', `${path}/duplicate`).send({ revision: stale.revision }).expect(409)).body.code)
    .toBe('SMART_PAGE_REVISION_CONFLICT');
});

it('returns document availability for both aliases without recording a visit or event', async () => {
  const { page, a } = await newPage('document-status');
  const oldFrontendDir = process.env.ADPULSE_FRONTEND_DIR;
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const fixture = mkdtempSync(join(tmpdir(), 'adpulse-document-'));
  writeFileSync(join(fixture, 'index.html'), '<html>AdPulse shell</html>');
  process.env.ADPULSE_FRONTEND_DIR = fixture;
  try {
    const publicApp = createApp();
    for (const prefix of ['/p', '/s']) {
      await request(publicApp).get(`${prefix}/missing`).expect(404, /AdPulse shell/);
      await request(publicApp).get(`${prefix}/${page.slug}`).expect(404);
    }
    await prisma.smartLinkPageVariant.update({ where: { id: a.id }, data: { status: 'ACTIVE' } });
    await prisma.smartLinkPage.update({ where: { id: page.id }, data: { status: 'PUBLISHED' } });
    for (const prefix of ['/p', '/s']) {
      await request(publicApp).get(`${prefix}/${page.slug}`).expect('Cache-Control', 'no-store').expect(200, /AdPulse shell/);
    }
    expect(await prisma.smartLinkPageVisit.count({ where: { pageId: page.id } })).toBe(0);
    expect(await prisma.smartLinkPageEvent.count({ where: { pageId: page.id } })).toBe(0);
  } finally {
    if (oldFrontendDir === undefined) delete process.env.ADPULSE_FRONTEND_DIR;
    else process.env.ADPULSE_FRONTEND_DIR = oldFrontendDir;
    rmSync(fixture, { recursive: true, force: true });
  }
});

it.each([78, 79, 80])('duplicates a %i-character slug through two-digit suffixes without changing the original URL', async (length) => {
  const slug = 'a'.repeat(length);
  const original = await prisma.smartLinkPage.create({ data: {
    ...scope, name: 'Original', slug, status: 'PUBLISHED',
    variants: { create: { ...scope, name: 'Active', status: 'ACTIVE', contentJson: [] } },
  } });
  const path = `/smart-pages/${original.id}`;
  const detail = (await api('get', path).expect(200)).body;
  expect(detail.publicUrl).toContain(`/p/${slug}`);
  const seen = new Set([slug]);

  for (let copy = 1; copy <= 11; copy += 1) {
    const { body } = await api('post', `${path}/duplicate`).send({ revision: 0 }).expect(201);
    const suffix = copy === 1 ? '-copy' : `-copy-${copy}`;
    expect(body).toMatchObject({ slug: slug.slice(0, 80 - suffix.length) + suffix, status: 'draft', publicUrl: null });
    expect(seen.has(body.slug)).toBe(false);
    seen.add(body.slug);
  }
  expect((await api('get', path).expect(200)).body.publicUrl).toBe(detail.publicUrl);
  const served = await request(server).post(`/api/ad-pulse/public/pages/${slug}/render`)
    .send({ visitorId: 'original-visitor', currentUrl: detail.publicUrl }).expect(200);
  expect(served.body.page.publicUrl).toBe(detail.publicUrl);
});

it('bounds allocation when every candidate is reserved', async () => {
  const slug = 'z'.repeat(80);
  const original = await prisma.smartLinkPage.create({ data: { ...scope, name: 'Original', slug } });
  await prisma.smartLinkPage.createMany({
    data: Array.from({ length: SMART_LINK_SLUG_ATTEMPTS }, (_, index) => {
      const suffix = index === 0 ? '-copy' : `-copy-${index + 1}`;
      return { ...scope, name: 'Reserved', slug: slug.slice(0, 80 - suffix.length) + suffix };
    }),
  });
  const { body } = await api('post', `/smart-pages/${original.id}/duplicate`).send({ revision: 0 }).expect(409);
  expect(body).toMatchObject({ code: 'SMART_PAGE_SLUG_EXHAUSTED', error: expect.stringContaining('Could not allocate') });
  expect(await prisma.smartLinkPage.count()).toBe(SMART_LINK_SLUG_ATTEMPTS + 1);
});

it.each(['create', 'duplicate'])('retries a concurrent %s that loses the unique slug insert', async (action) => {
  const slug = 'm'.repeat(80);
  const original = action === 'duplicate'
    ? await prisma.smartLinkPage.create({ data: { ...scope, name: 'Original', slug } })
    : null;
  const firstSlug = original ? `${slug.slice(0, 75)}-copy` : slug;
  const secondSlug = original ? `${slug.slice(0, 73)}-copy-2` : `${slug.slice(0, 78)}-2`;

  // Both requests must observe the same free candidate before either starts its real PostgreSQL insert.
  const lookedUp = Promise.withResolvers<void>();
  const lookup = prisma.smartLinkPage.findUnique.bind(prisma.smartLinkPage);
  let arrivals = 0;
  const spy = jest.spyOn(prisma.smartLinkPage, 'findUnique').mockImplementation((args) => {
    const matched = lookup(args);
    if (args.where.slug !== firstSlug) return matched;
    return matched.then(async (result) => {
      if (++arrivals === 2) lookedUp.resolve();
      await lookedUp.promise;
      return result;
    }) as typeof matched;
  });
  try {
    const submit = () => original
      ? api('post', `/smart-pages/${original.id}/duplicate`).send({ revision: 0 })
      : api('post', '/smart-pages').send({ templateId: 'product_launch', name: slug });
    const results = await Promise.all([submit().timeout(7000), submit().timeout(7000)]);
    expect(results.map(({ status }) => status)).toEqual([201, 201]);
    expect(results.map(({ body }) => body.slug).sort()).toEqual([firstSlug, secondSlug].sort());
  } finally {
    lookedUp.resolve();
    spy.mockRestore();
  }
});
