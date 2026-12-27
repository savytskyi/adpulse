import express from "express";
import { authSchemas, validate } from '../middleware/validation';
import { asyncHandler } from '../middleware/errorHandler';
import { authenticate } from '../middleware/auth';
import { createAuthLimiter, createAuthSessionLimiter, createSensitiveAuthLimiter, createSocialAuthLimiter } from '../middleware/rateLimits';
import { isEmailDeliveryConfigured } from '../services/emailService';
import * as authController from '../controllers/authController';

const router = express.Router();
const authLimiter = createAuthLimiter();
const authSessionLimiter = createAuthSessionLimiter();
const sensitiveAuthLimiter = createSensitiveAuthLimiter();
const socialAuthLimiter = createSocialAuthLimiter();

router.get('/capabilities', (_req, res) => {
  res.set('Cache-Control', 'no-store').json({ emailAuth: isEmailDeliveryConfigured() });
});

// Basic authentication
router.post('/register', authLimiter, validate(authSchemas.register), asyncHandler(authController.register));
router.post('/login', authLimiter, validate(authSchemas.login), asyncHandler(authController.login));
router.post('/refresh', authSessionLimiter, asyncHandler(authController.refreshToken));
router.post('/logout', authSessionLimiter, asyncHandler(authController.logout));
router.post('/logout-everywhere', authSessionLimiter, authenticate, asyncHandler(authController.logoutEverywhere));

// Email verification
router.get('/verify-email', asyncHandler(authController.verifyEmail));
router.post('/resend-verification', authenticate, asyncHandler(authController.resendVerificationEmail));
router.get('/email-verification-status', authenticate, asyncHandler(authController.checkEmailVerificationStatus));

// Social authentication
router.post('/google', socialAuthLimiter, validate(authSchemas.socialAuth), asyncHandler(authController.googleAuth));
router.post('/apple', socialAuthLimiter, validate(authSchemas.socialAuth), asyncHandler(authController.appleAuth));
router.post('/apple/callback', socialAuthLimiter, asyncHandler(authController.appleWebCallback));
router.post('/facebook', socialAuthLimiter, validate(authSchemas.socialAuth), asyncHandler(authController.facebookAuth));

// Password reset
router.post('/password-reset', sensitiveAuthLimiter, validate(authSchemas.passwordResetRequest), asyncHandler(authController.passwordResetRequest));
router.post(
  '/password-reset/confirm/:uidb64/:token',
  sensitiveAuthLimiter,
  validate(authSchemas.passwordResetConfirmParams, 'params'),
  validate(authSchemas.passwordResetConfirm),
  asyncHandler(authController.passwordResetConfirm),
);


export default router;
