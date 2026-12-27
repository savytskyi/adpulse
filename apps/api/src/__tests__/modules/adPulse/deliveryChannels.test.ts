jest.mock('../../../lib/database', () => ({
  $transaction: jest.fn(),
  $queryRaw: jest.fn().mockResolvedValue([{ id: 'workspace-1' }]),
  user: {
    findUnique: jest.fn(),
  },
  workspace: {
    findFirst: jest.fn(),
  },
  notificationChannel: {
    findUnique: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
  },
  reportConfig: {
    findUnique: jest.fn(),
    update: jest.fn(),
  },
}));

import prisma from '../../../lib/database';
import {
  assertDeliverableChannels,
  syncTelegramDeliveryPreference,
  validateDeliveryChannels,
} from '../../../modules/adPulse/delivery/deliveryChannels';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

describe('deliveryChannels', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (mockedPrisma.$transaction as jest.Mock).mockImplementation((operation) => operation(mockedPrisma));
    mockedPrisma.workspace.findFirst.mockResolvedValue(null as any);
  });

  describe('validateDeliveryChannels', () => {
    it('deduplicates requested channels and returns the deliverable ones', async () => {
      mockedPrisma.user.findUnique.mockResolvedValue({ email: 'owner@example.com' } as any);
      mockedPrisma.notificationChannel.findMany.mockResolvedValue([
        { type: 'TELEGRAM', status: 'CONNECTED', address: '@owner' },
      ] as any);

      const result = await validateDeliveryChannels(testScope, ['email', 'telegram', 'email']);

      expect(result).toEqual({
        requested: ['email', 'telegram'],
        deliverable: ['email', 'telegram'],
        blocked: [],
        reasons: [],
      });
    });

    it('returns blocked channels and user-facing reasons when destinations are unavailable', async () => {
      mockedPrisma.user.findUnique.mockResolvedValue({ email: null } as any);
      mockedPrisma.notificationChannel.findMany.mockResolvedValue([
        { type: 'TELEGRAM', status: 'PENDING', address: null },
      ] as any);

      const result = await validateDeliveryChannels(testScope, ['email', 'telegram']);

      expect(result).toEqual({
        requested: ['email', 'telegram'],
        deliverable: [],
        blocked: ['email', 'telegram'],
        reasons: [
          'Add an email address before enabling email delivery',
          'Connect Telegram before enabling Telegram delivery',
        ],
      });
    });

    it('blocks email on a server without an email service', async () => {
      const apiKey = process.env.MAILGUN_API_KEY;
      delete process.env.MAILGUN_API_KEY;
      mockedPrisma.user.findUnique.mockResolvedValue({ email: 'owner@example.com' } as any);
      mockedPrisma.notificationChannel.findMany.mockResolvedValue([] as any);
      try {
        await expect(validateDeliveryChannels(testScope, ['email'])).resolves.toEqual({
          requested: ['email'],
          deliverable: [],
          blocked: ['email'],
          reasons: ['Email delivery is not configured on this server'],
        });
      } finally {
        process.env.MAILGUN_API_KEY = apiKey;
      }
    });

    it('does not look up legacy workspace email fallbacks', async () => {
      mockedPrisma.user.findUnique.mockResolvedValue({ email: null } as any);
      mockedPrisma.workspace.findFirst.mockResolvedValue({ owner: { email: 'owner@example.com' } } as any);
      mockedPrisma.notificationChannel.findMany.mockResolvedValue([] as any);

      const result = await validateDeliveryChannels({ userId: 'workspace-owner-1', workspaceId: 'workspace-legacy' }, ['email']);

      expect(result).toEqual({
        requested: ['email'],
        deliverable: [],
        blocked: ['email'],
        reasons: ['Add an email address before enabling email delivery'],
      });
      expect(mockedPrisma.workspace.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('assertDeliverableChannels', () => {
    it('rejects empty channel selections with the default message', async () => {
      mockedPrisma.user.findUnique.mockResolvedValue({ email: 'owner@example.com' } as any);
      mockedPrisma.notificationChannel.findMany.mockResolvedValue([
        { type: 'TELEGRAM', status: 'CONNECTED', address: '@owner' },
      ] as any);

      await expect(assertDeliverableChannels(testScope, [])).rejects.toThrow(
        'Select at least one delivery channel before sending reports',
      );
    });

    it('rejects blocked channels with the aggregated validation reasons', async () => {
      mockedPrisma.user.findUnique.mockResolvedValue({ email: null } as any);
      mockedPrisma.notificationChannel.findMany.mockResolvedValue([
        { type: 'TELEGRAM', status: 'DISCONNECTED', address: null },
      ] as any);

      await expect(
        assertDeliverableChannels(testScope, ['email', 'telegram']),
      ).rejects.toThrow(
        'Add an email address before enabling email delivery. Connect Telegram before enabling Telegram delivery',
      );
    });

    it('validates Slack delivery when a Slack notification channel is connected', async () => {
      mockedPrisma.user.findUnique.mockResolvedValue({ email: 'owner@example.com' } as any);
      mockedPrisma.notificationChannel.findMany.mockResolvedValue([
        { type: 'SLACK', status: 'CONNECTED', address: 'C123' },
      ] as any);

      await expect(assertDeliverableChannels(testScope, ['slack'])).resolves.toEqual(['slack']);
    });
  });

  describe('syncTelegramDeliveryPreference', () => {
    it('updates the Telegram channel and normalizes stored channel names when enabling delivery', async () => {
      mockedPrisma.notificationChannel.findUnique.mockResolvedValue({ id: 'channel-1' } as any);
      mockedPrisma.reportConfig.findUnique.mockResolvedValue({
        id: 'config-1',
        deliveryChannels: ['EMAIL', 'telegram', 'UNKNOWN'],
      } as any);

      await syncTelegramDeliveryPreference(testScope, true);

      expect(mockedPrisma.notificationChannel.update).toHaveBeenCalledWith({
        where: { id: 'channel-1' },
        data: { isEnabled: true },
      });
      expect(mockedPrisma.reportConfig.update).toHaveBeenCalledWith({
        where: { id: 'config-1' },
        data: { deliveryChannels: ['EMAIL', 'TELEGRAM'] },
      });
    });

    it('removes Telegram from report config when disabling delivery even if the channel record is missing', async () => {
      mockedPrisma.notificationChannel.findUnique.mockResolvedValue(null as any);
      mockedPrisma.reportConfig.findUnique.mockResolvedValue({
        id: 'config-1',
        deliveryChannels: ['EMAIL', 'TELEGRAM'],
      } as any);

      await syncTelegramDeliveryPreference(testScope, false);

      expect(mockedPrisma.notificationChannel.update).not.toHaveBeenCalled();
      expect(mockedPrisma.reportConfig.update).toHaveBeenCalledWith({
        where: { id: 'config-1' },
        data: { deliveryChannels: ['EMAIL'] },
      });
    });

    it('turns scheduled delivery off when Telegram was the last configured channel', async () => {
      mockedPrisma.notificationChannel.findUnique.mockResolvedValue({ id: 'channel-1' } as any);
      mockedPrisma.reportConfig.findUnique.mockResolvedValue({
        id: 'config-1',
        deliveryChannels: ['TELEGRAM'],
      } as any);

      await syncTelegramDeliveryPreference(testScope, false);

      expect(mockedPrisma.reportConfig.update).toHaveBeenCalledWith({
        where: { id: 'config-1' },
        data: { deliveryChannels: [], isEnabled: false },
      });
    });

    it('returns after updating the channel when no report config exists', async () => {
      mockedPrisma.notificationChannel.findUnique.mockResolvedValue({ id: 'channel-1' } as any);
      mockedPrisma.reportConfig.findUnique.mockResolvedValue(null as any);

      await syncTelegramDeliveryPreference(testScope, true);

      expect(mockedPrisma.notificationChannel.update).toHaveBeenCalledWith({
        where: { id: 'channel-1' },
        data: { isEnabled: true },
      });
      expect(mockedPrisma.reportConfig.update).not.toHaveBeenCalled();
    });
  });
});
