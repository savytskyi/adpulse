import express from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import { audienceSchemas, validate } from '../middleware/validation';
import { authenticatePublicAudienceRequest, ingestPublicAudienceEvent } from '../modules/adPulse/audience/audienceController';

const router = express.Router();

router.post('/events', asyncHandler(authenticatePublicAudienceRequest), validate(audienceSchemas.publicEvent), asyncHandler(ingestPublicAudienceEvent));

export default router;
