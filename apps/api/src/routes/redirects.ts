import express from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import { createRedirectLimiter } from '../middleware/rateLimits';
import { redirectTelegramTrackedLink } from '../modules/adPulse/telegram/telegramTrackingController';
import { redirectSmartLinkPageCta } from '../modules/adPulse/smartLinks/smartLinkPagesController';
import { redirectSlackTrackedLink } from '../modules/adPulse/socialAudience/slackAudienceController';
import { redirectDiscordTrackedLink } from '../modules/adPulse/socialAudience/discordAudienceController';

const router = express.Router();

router.get('/tg/:linkId', createRedirectLimiter(), asyncHandler(redirectTelegramTrackedLink));
router.get('/slack/:connectionId', createRedirectLimiter(), asyncHandler(redirectSlackTrackedLink));
router.get('/discord/:connectionId', createRedirectLimiter(), asyncHandler(redirectDiscordTrackedLink));
router.get('/page-cta/:ctaId', createRedirectLimiter(), asyncHandler(redirectSmartLinkPageCta));

export default router;
