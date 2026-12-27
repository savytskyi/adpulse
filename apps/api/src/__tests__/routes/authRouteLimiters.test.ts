import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';

const mockAuthLimiter = jest.fn((_req: Request, _res: Response, next: NextFunction) => next());
const mockAuthSessionLimiter = jest.fn((_req: Request, _res: Response, next: NextFunction) => next());
const mockSensitiveAuthLimiter = jest.fn((_req: Request, _res: Response, next: NextFunction) => next());
const mockSocialAuthLimiter = jest.fn((_req: Request, _res: Response, next: NextFunction) => next());

const sendOk = jest.fn((_req: Request, res: Response) => res.status(200).json({ ok: true }));
const mockAuthController = {
  register: sendOk,
  login: sendOk,
  refreshToken: sendOk,
  logout: jest.fn((_req: Request, res: Response) => res.status(204).send()),
  verifyEmail: sendOk,
  resendVerificationEmail: sendOk,
  checkEmailVerificationStatus: sendOk,
  googleAuth: sendOk,
  appleAuth: sendOk,
  appleWebCallback: sendOk,
  facebookAuth: sendOk,
  passwordResetRequest: sendOk,
  passwordResetConfirm: sendOk,
};

jest.mock('../../middleware/rateLimits', () => ({
  createAuthLimiter: jest.fn(() => mockAuthLimiter),
  createAuthSessionLimiter: jest.fn(() => mockAuthSessionLimiter),
  createSensitiveAuthLimiter: jest.fn(() => mockSensitiveAuthLimiter),
  createSocialAuthLimiter: jest.fn(() => mockSocialAuthLimiter),
}));

jest.mock('../../middleware/validation', () => ({
  validate: jest.fn(() => (_req: Request, _res: Response, next: NextFunction) => next()),
  authSchemas: {
    register: {},
    login: {},
    socialAuth: {},
    passwordResetRequest: {},
    passwordResetConfirm: {},
    passwordResetConfirmParams: {},
  },
}));

jest.mock('../../middleware/errorHandler', () => ({
  asyncHandler: jest.fn((handler: express.RequestHandler) => (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  }),
}));

jest.mock('../../middleware/auth', () => ({
  authenticate: jest.fn((_req: Request, _res: Response, next: NextFunction) => next()),
}));

jest.mock('../../controllers/authController', () => mockAuthController);

import authRoutes from '../../routes/auth';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  return app;
}

describe('auth route limiters', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('applies the auth limiter to password routes', async () => {
    const app = buildApp();

    await request(app).post('/api/auth/register').send({});
    await request(app).post('/api/auth/login').send({});

    expect(mockAuthLimiter).toHaveBeenCalledTimes(2);
    expect(mockAuthSessionLimiter).not.toHaveBeenCalled();
    expect(mockSocialAuthLimiter).not.toHaveBeenCalled();
  });

  it('applies the session auth limiter to refresh and logout routes', async () => {
    const app = buildApp();

    await request(app).post('/api/auth/refresh').send({});
    await request(app).post('/api/auth/logout').send({});

    expect(mockAuthSessionLimiter).toHaveBeenCalledTimes(2);
    expect(mockAuthLimiter).not.toHaveBeenCalled();
  });

  it('applies the social auth limiter to social token routes', async () => {
    const app = buildApp();

    await request(app).post('/api/auth/google').send({});
    await request(app).post('/api/auth/apple').send({});
    await request(app).post('/api/auth/apple/callback').send({});
    await request(app).post('/api/auth/facebook').send({});

    expect(mockSocialAuthLimiter).toHaveBeenCalledTimes(4);
    expect(mockAuthLimiter).not.toHaveBeenCalled();
  });
});
