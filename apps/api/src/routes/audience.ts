import express from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import { authenticate } from '../middleware/auth';
import { requireWorkspaceHeader, resolveWorkspace, requireWorkspaceWrite } from '../middleware/workspace';
import { audienceSchemas, validate } from '../middleware/validation';
import {
  addAudienceIdentity,
  deleteAudienceIdentity,
  deleteAudiencePerson,
  getAudienceOverview,
  getAudiencePerson,
  getAudienceWebhookSetup,
  listAudienceEvents,
  listAudiencePeople,
  listAudienceSources,
  mergeAudiencePeople,
  rotateAudienceWebhookSecret,
} from '../modules/adPulse/audience/audienceController';

const router = express.Router();

router.use(authenticate);
router.use(requireWorkspaceHeader);
router.use(resolveWorkspace);

router.get('/overview', asyncHandler(getAudienceOverview));
router.get('/webhook', requireWorkspaceWrite, asyncHandler(getAudienceWebhookSetup));
router.post('/webhook/rotate', requireWorkspaceWrite, asyncHandler(rotateAudienceWebhookSecret));
router.get('/people', asyncHandler(listAudiencePeople));
router.get('/people/:id', asyncHandler(getAudiencePerson));
router.delete('/people/:id', requireWorkspaceWrite, asyncHandler(deleteAudiencePerson));
router.post('/people/:id/merge', requireWorkspaceWrite, validate(audienceSchemas.mergePeople), asyncHandler(mergeAudiencePeople));
router.post('/people/:id/identity', requireWorkspaceWrite, validate(audienceSchemas.addIdentity), asyncHandler(addAudienceIdentity));
router.delete('/people/:id/identity/:identityId', requireWorkspaceWrite, asyncHandler(deleteAudienceIdentity));
router.get('/sources', asyncHandler(listAudienceSources));
router.get('/events', asyncHandler(listAudienceEvents));

export default router;
