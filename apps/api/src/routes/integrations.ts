import express from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import {
  telegramChannelTrackerWebhook,
  telegramCustomerBotWebhook,
} from '../modules/adPulse/telegram/telegramTrackingController';

const router = express.Router();

router.post('/telegram/customer-bot/webhook/:workspaceOrBotKey', asyncHandler(telegramCustomerBotWebhook));
router.post('/telegram/channel-tracker/webhook', asyncHandler(telegramChannelTrackerWebhook));

export default router;
