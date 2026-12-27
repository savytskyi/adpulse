import express from 'express';
import { userSchemas, validate } from '../middleware/validation';
import { asyncHandler } from '../middleware/errorHandler';
import { authenticate } from '../middleware/auth';
import * as userController from '../controllers/userController';

const router = express.Router();

// User profile endpoints
router.get('/me', authenticate, asyncHandler(userController.getProfile));
router.put('/profile', authenticate, validate(userSchemas.updateProfile), asyncHandler(userController.updateProfile));

export default router;
