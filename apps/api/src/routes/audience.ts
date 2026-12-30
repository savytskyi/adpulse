import express from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import { authenticate } from '../middleware/auth';
import { requireWorkspaceHeader, requireWorkspaceOwner, resolveWorkspace, requireWorkspaceWrite } from '../middleware/workspace';
import { requireAccessTo, requireActiveSubscription } from '../modules/adPulse/workspace/subscriptionAccess';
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

// Deleting personal data needs no access. Only the owner erases a whole person.

router.get('/overview', requireAccessTo('read'), asyncHandler(getAudienceOverview));
router.get('/webhook', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(getAudienceWebhookSetup));
router.post('/webhook/rotate', requireActiveSubscription, requireWorkspaceWrite, asyncHandler(rotateAudienceWebhookSecret));
router.get('/people', requireAccessTo('read'), asyncHandler(listAudiencePeople));
router.get('/people/:id', requireAccessTo('read'), asyncHandler(getAudiencePerson));
router.delete('/people/:id', requireWorkspaceOwner, asyncHandler(deleteAudiencePerson));
router.post('/people/:id/merge', requireActiveSubscription, requireWorkspaceWrite, validate(audienceSchemas.mergePeople), asyncHandler(mergeAudiencePeople));
router.post('/people/:id/identity', requireActiveSubscription, requireWorkspaceWrite, validate(audienceSchemas.addIdentity), asyncHandler(addAudienceIdentity));
router.delete('/people/:id/identity/:identityId', requireWorkspaceWrite, asyncHandler(deleteAudienceIdentity));
router.get('/sources', requireAccessTo('read'), asyncHandler(listAudienceSources));
router.get('/events', requireAccessTo('read'), asyncHandler(listAudienceEvents));

export default router;
