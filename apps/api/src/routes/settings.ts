import express from 'express';
import { settingsSchemas, validate } from '../middleware/validation';
import { asyncHandler } from '../middleware/errorHandler';
import { authenticate } from '../middleware/auth';
import { requireWorkspaceHeader, resolveWorkspace } from '../middleware/workspace';
import * as settingsController from '../controllers/settingsController';

const router = express.Router();

// Profile management
router.get('/profile', authenticate, requireWorkspaceHeader, resolveWorkspace, asyncHandler(settingsController.getSettingsProfile));
router.put('/profile', authenticate, requireWorkspaceHeader, resolveWorkspace, validate(settingsSchemas.updateProfile), asyncHandler(settingsController.updateUserProfile));

// Email update
router.post('/email/request-update', authenticate, validate(settingsSchemas.requestEmailUpdate), asyncHandler(settingsController.requestEmailUpdate));
router.post('/email/verify-update', authenticate, validate(settingsSchemas.verifyEmailUpdate), asyncHandler(settingsController.verifyEmailUpdate));
router.get('/email/verify-update', asyncHandler(settingsController.verifyEmailUpdateFromLink));
router.get('/email/report-delivery/disable', asyncHandler(settingsController.previewReportEmailDeliveryDisableFromLink));
router.post('/email/report-delivery/disable', validate(settingsSchemas.disableReportEmailDelivery), asyncHandler(settingsController.disableReportEmailDeliveryFromLink));

// Social account connections
router.post('/social/connect', authenticate, validate(settingsSchemas.connectSocial), asyncHandler(settingsController.connectSocialAccount));
router.delete('/social/:provider', authenticate, asyncHandler(settingsController.disconnectSocialAccount));

// Account deletion
router.delete('/account', authenticate, validate(settingsSchemas.deleteAccount), asyncHandler(settingsController.deleteAccount));

export default router;
