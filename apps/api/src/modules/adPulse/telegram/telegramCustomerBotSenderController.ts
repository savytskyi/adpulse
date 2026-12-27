import type { Request, Response } from 'express';
import { telegramCustomerBotSenderService } from './telegramCustomerBotSenderService';
import { getWorkspaceTenantScope } from '../workspace/workspaceScope';

export async function getTelegramCustomerBotSenderSettings(req: Request, res: Response): Promise<void> {
  res.json(await telegramCustomerBotSenderService.getSettings(getWorkspaceTenantScope(req)));
}

export async function updateTelegramCustomerBotSenderSettings(req: Request, res: Response): Promise<void> {
  res.json(await telegramCustomerBotSenderService.updateSettings(getWorkspaceTenantScope(req), {
    botToken: req.body.botToken,
    chatUsername: req.body.chatUsername,
  }));
}

export async function testTelegramCustomerBotSender(req: Request, res: Response): Promise<void> {
  res.json(await telegramCustomerBotSenderService.sendTestMessage(getWorkspaceTenantScope(req)));
}

export async function disconnectTelegramCustomerBotSender(req: Request, res: Response): Promise<void> {
  res.json(await telegramCustomerBotSenderService.disconnect(getWorkspaceTenantScope(req)));
}
