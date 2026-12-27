import { jest } from '@jest/globals';

// Mock all dependencies before importing routes
jest.mock('../../middleware/auth');
jest.mock('../../middleware/validation');
jest.mock('../../middleware/errorHandler');
jest.mock('../../controllers/authController');
jest.mock('../../controllers/userController');
jest.mock('../../controllers/settingsController');
jest.mock('../../modules/adPulse/controller');
jest.mock('../../modules/adPulse/socialAudience/metaAudienceController');
jest.mock('../../modules/adPulse/organicSocial/organicSocialController');

// Mock validation schemas
jest.mock('../../middleware/validation', () => ({
  validate: jest.fn(() => (req: any, res: any, next: any) => next()),
  authSchemas: {
    register: {},
    login: {},
    socialAuth: {},
    passwordResetRequest: {},
    passwordResetConfirm: {}
  },
  settingsSchemas: {
    updateProfile: {},
    requestEmailUpdate: {},
    verifyEmailUpdate: {},
    connectSocialAccount: {},
    deleteAccount: {},
    submitSupportRequest: {}
  },
  userSchemas: {
    updateProfile: {}
  },
  adPulseSchemas: {
    startIntegration: {},
    completeIntegration: {},
    selectAccounts: {},
    updateTelegram: {},
    updateReportConfig: {},
    createChangeMarker: {},
    updateChangeMarker: {},
  },
}));

jest.mock('../../middleware/auth', () => ({
  authenticate: jest.fn((req: any, res: any, next: any) => next()),
  requireStaffAccess: jest.fn((req: any, res: any, next: any) => next()),
}));

jest.mock('../../middleware/errorHandler', () => ({
  asyncHandler: jest.fn((fn: any) => fn),
  BadRequestError: class BadRequestError extends Error {},
  ConflictError: class ConflictError extends Error {},
  ForbiddenError: class ForbiddenError extends Error {},
  NotFoundError: class NotFoundError extends Error {},
  UnauthorizedError: class UnauthorizedError extends Error {},
}));

describe('Routes Module Imports', () => {
  it('should import auth routes without errors', async () => {
    const authRoutes = await import('../../routes/auth');
    expect(authRoutes.default).toBeDefined();
  });

  it('should import user routes without errors', async () => {
    const userRoutes = await import('../../routes/user');
    expect(userRoutes.default).toBeDefined();
  });

  it('should import settings routes without errors', async () => {
    const settingsRoutes = await import('../../routes/settings');
    expect(settingsRoutes.default).toBeDefined();
  });

  it('should import ad pulse routes without errors', async () => {
    const adPulseRoutes = await import('../../modules/adPulse/routes');
    expect(adPulseRoutes.default).toBeDefined();
  });

});
