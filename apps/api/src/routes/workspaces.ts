import express from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import { authenticate } from '../middleware/auth';
import { requireWorkspaceHeader, resolveWorkspace, requireWorkspaceOwner } from '../middleware/workspace';
import { createSensitiveAuthLimiter } from '../middleware/rateLimits';
import { validate, workspaceSchemas } from '../middleware/validation';
import {
  acceptWorkspaceInvitation,
  createWorkspace,
  deleteCurrentWorkspace,
  deleteWorkspaceProviderData,
  getWorkspaceData,
  getWorkspaceMembers,
  inviteWorkspaceMember,
  listWorkspaces,
  previewWorkspaceInvitation,
  removeWorkspaceMember,
  revokeWorkspaceInvitation,
  updateWorkspaceSettings,
} from '../controllers/workspaceController';

const router = express.Router();

router.get('/', authenticate, asyncHandler(listWorkspaces));
router.post('/', authenticate, validate(workspaceSchemas.createWorkspace), asyncHandler(createWorkspace));
router.get('/invitations/:token', authenticate, validate(workspaceSchemas.invitationTokenParams, 'params'), asyncHandler(previewWorkspaceInvitation));
router.post('/invitations/:token/accept', authenticate, validate(workspaceSchemas.invitationTokenParams, 'params'), asyncHandler(acceptWorkspaceInvitation));

router.use(authenticate, requireWorkspaceHeader, resolveWorkspace);

router.get('/current/members', requireWorkspaceOwner, asyncHandler(getWorkspaceMembers));
router.patch('/current/settings', requireWorkspaceOwner, validate(workspaceSchemas.updateWorkspaceSettings), asyncHandler(updateWorkspaceSettings));
router.delete('/current', requireWorkspaceOwner, createSensitiveAuthLimiter(), validate(workspaceSchemas.deleteWorkspace), asyncHandler(deleteCurrentWorkspace));
router.get('/current/data', requireWorkspaceOwner, asyncHandler(getWorkspaceData));
router.delete('/current/data/:provider', requireWorkspaceOwner, validate(workspaceSchemas.providerParams, 'params'), asyncHandler(deleteWorkspaceProviderData));
router.post('/current/invitations', requireWorkspaceOwner, validate(workspaceSchemas.inviteMember), asyncHandler(inviteWorkspaceMember));
router.delete('/current/invitations/:invitationId', requireWorkspaceOwner, validate(workspaceSchemas.invitationIdParams, 'params'), asyncHandler(revokeWorkspaceInvitation));
router.delete('/current/members/:memberId', requireWorkspaceOwner, validate(workspaceSchemas.memberIdParams, 'params'), asyncHandler(removeWorkspaceMember));

export default router;
