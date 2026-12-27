import prisma from '../../../lib/database';
import {
  TELEGRAM_CUSTOMER_BOT_SENDER_DISABLED_MESSAGE,
  TelegramCustomerBotSenderService,
} from '../../../modules/adPulse/telegram/telegramCustomerBotSenderService';

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: {
    telegramCustomerBotSender: {
      findFirst: jest.fn(),
      delete: jest.fn(),
    },
  },
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  assertActiveSubscription: jest.fn().mockResolvedValue(undefined),
}));

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

describe('TelegramCustomerBotSenderService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedPrisma.telegramCustomerBotSender.findFirst.mockResolvedValue(null as any);
  });

  it('rejects saving customer bot sender settings', async () => {
    const service = new TelegramCustomerBotSenderService();

    await expect(service.updateSettings(testScope, {
      botToken: '123456789:sender-bot-token',
      chatUsername: '@growthdaily',
    })).rejects.toThrow(TELEGRAM_CUSTOMER_BOT_SENDER_DISABLED_MESSAGE);
  });

  it('rejects sending customer bot sender test messages', async () => {
    const service = new TelegramCustomerBotSenderService();

    await expect(service.sendTestMessage(testScope)).rejects.toThrow(TELEGRAM_CUSTOMER_BOT_SENDER_DISABLED_MESSAGE);
  });

  it('still allows disconnecting stored sender settings', async () => {
    mockedPrisma.telegramCustomerBotSender.findFirst
      .mockResolvedValueOnce({ id: 'sender-1' } as any)
      .mockResolvedValueOnce(null as any);
    mockedPrisma.telegramCustomerBotSender.delete.mockResolvedValue({} as any);

    const service = new TelegramCustomerBotSenderService();
    const result = await service.disconnect(testScope);

    expect(mockedPrisma.telegramCustomerBotSender.delete).toHaveBeenCalledWith({
      where: { id: 'sender-1' },
    });
    expect(result).toEqual(expect.objectContaining({
      botUsername: null,
      targetChatTitle: null,
      connectedAt: null,
    }));
  });
});
