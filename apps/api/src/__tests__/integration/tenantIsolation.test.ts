import express from 'express';
import request from 'supertest';
import prisma from '../../lib/database';
import { errorHandler } from '../../middleware/errorHandler';
import adPulseRoutes from '../../modules/adPulse/routes';
import { issueAccessToken } from './sessionFixture';

const app = express();
app.use(express.json());
app.use('/api/ad-pulse', adPulseRoutes);
app.use(errorHandler);

const reportDate = '2026-07-14';
const markersPath = '/api/ad-pulse/changes';
const exportPath = '/api/ad-pulse/reporting/payments/export.csv';

async function fixture() {
  const [owner, other, guest] = await Promise.all(['owner', 'other', 'guest'].map((id) =>
    prisma.user.create({ data: { id, name: id, preferredCurrency: 'EUR' } }),
  ));
  for (const [id, userId, amount] of [['alpha', owner.id, 13], ['beta', owner.id, 29], ['foreign', other.id, 41]] as const) {
    await prisma.workspace.create({ data: {
      id, name: id, ownerUserId: userId, complimentaryAccessUntil: new Date('2099-01-01'),
      members: { create: { userId, role: 'OWNER' } },
      reportConfigs: { create: { userId, timezone: 'UTC' } },
    } });
    await prisma.changeMarker.create({ data: {
      id: `marker-${id}`, userId, workspaceId: id, date: new Date(reportDate),
      accountId: '__global__', type: 'CHANGED_LANDING_PAGE', note: `original-${id}`,
    } });
    const payment = await prisma.paymentIntegration.create({
      data: { userId, workspaceId: id, provider: 'STRIPE', status: 'CONNECTED' },
    });
    await prisma.paymentRecord.create({ data: {
      userId, workspaceId: id, paymentIntegrationId: payment.id, externalPaymentId: 'same-reference',
      provider: 'stripe', paymentKind: 'one_time', currency: 'EUR', amount,
      sourceLabel: `cash-${id}`, occurredAt: new Date(`${reportDate}T12:00:00Z`),
    } });
  }
  await prisma.workspaceMember.create({ data: { workspaceId: 'alpha', userId: guest.id, role: 'GUEST' } });

  return { owner: await issueAccessToken(owner), guest: await issueAccessToken(guest) };
}

function get(token: string, workspace: string, path: string) {
  return request(app).get(path).set('Authorization', `Bearer ${token}`).set('x-ad-pulse-workspace-id', workspace);
}

function patchMarker(token: string, workspace: string, marker: string) {
  return request(app).patch(`${markersPath}/${marker}`).set('Authorization', `Bearer ${token}`)
    .set('x-ad-pulse-workspace-id', workspace).send({ note: 'updated' });
}

async function persistedNote(id: string) {
  return (await prisma.changeMarker.findUniqueOrThrow({ where: { id } })).note;
}

describe('workspace isolation through the AdPulse HTTP routes', () => {
  it('scopes listings and CSV amounts to the selected workspace even with a shared owner', async () => {
    const { owner, guest } = await fixture();
    for (const [token, workspace, amount] of [[owner, 'alpha', 13], [owner, 'beta', 29], [guest, 'alpha', 13]] as const) {
      const list = await get(token, workspace, markersPath).expect(200);
      expect(list.body.map(({ id }: { id: string }) => id)).toEqual([`marker-${workspace}`]);
      const csv = await get(token, workspace, exportPath)
        .query({ startDate: reportDate, endDate: reportDate }).expect('Content-Type', /text\/csv/).expect(200);
      expect(csv.text).toContain(`summary,Cash payments,${reportDate}/${reportDate},EUR,${amount},0,${amount},1,`);
      expect(csv.text).toContain(`cash-${workspace}`);
      for (const hidden of ['alpha', 'beta', 'foreign'].filter((id) => id !== workspace)) {
        expect(csv.text).not.toContain(`cash-${hidden}`);
      }
    }
    await get(owner, 'foreign', markersPath).expect(403);
    await get(guest, 'beta', exportPath).query({ startDate: reportDate, endDate: reportDate }).expect(403);
  });

  it('prevents cross-workspace and guest mutations and enforces membership revocation on the same token', async () => {
    const { owner, guest } = await fixture();

    await patchMarker(owner, 'alpha', 'marker-beta').expect(404);
    expect(await persistedNote('marker-beta')).toBe('original-beta');
    await patchMarker(owner, 'alpha', 'marker-foreign').expect(404);
    expect(await persistedNote('marker-foreign')).toBe('original-foreign');
    await patchMarker(guest, 'alpha', 'marker-alpha').expect(403);
    expect(await persistedNote('marker-alpha')).toBe('original-alpha');

    await get(guest, 'alpha', markersPath).expect(200);
    await prisma.workspaceMember.deleteMany({ where: { userId: 'guest', workspaceId: 'alpha' } });
    await get(guest, 'alpha', markersPath).expect(403);
    await patchMarker(guest, 'alpha', 'marker-alpha').expect(403);
    expect(await persistedNote('marker-alpha')).toBe('original-alpha');

    await patchMarker(owner, 'alpha', 'marker-alpha').expect(200);
    expect(await persistedNote('marker-alpha')).toBe('updated');
  });
});
