import { jest } from '@jest/globals';
import { Request, Response, NextFunction } from 'express';
import Joi from 'joi';
import {
  validate,
  authSchemas,
  PASSWORD_MIN_LENGTH,
  userSchemas,
  settingsSchemas,
} from '../../middleware/validation';
import { BadRequestError } from '../../middleware/errorHandler';

describe('Validation Middleware', () => {
  let mockReq: Partial<Request>;
  let mockRes: Partial<Response>;
  let mockNext: NextFunction;

  beforeEach(() => {
    mockReq = {
      body: {},
    };
    mockRes = {};
    mockNext = jest.fn();
    
    jest.clearAllMocks();
  });

  describe('validate function', () => {
    const testSchema = Joi.object({
      name: Joi.string().required(),
      age: Joi.number().min(0).required(),
    });

    it('should pass validation with valid data', () => {
      mockReq.body = { name: 'John', age: 25 };
      const middleware = validate(testSchema);
      
      middleware(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalled();
    });

    it('should throw BadRequestError with single validation error', () => {
      mockReq.body = { age: 25 }; // Missing name
      const middleware = validate(testSchema);
      
      expect(() => {
        middleware(mockReq as Request, mockRes as Response, mockNext);
      }).toThrow(BadRequestError);
    });

    it('should combine multiple validation errors', () => {
      mockReq.body = {}; // Missing both fields
      const middleware = validate(testSchema);
      
      expect(() => {
        middleware(mockReq as Request, mockRes as Response, mockNext);
      }).toThrow(BadRequestError);
    });

    it('should throw error with correct message format', () => {
      mockReq.body = { name: '', age: -1 };
      const middleware = validate(testSchema);
      
      try {
        middleware(mockReq as Request, mockRes as Response, mockNext);
      } catch (error) {
        expect(error).toBeInstanceOf(BadRequestError);
        expect(error.message).toBe('Name is required. Age must be greater than or equal to 0');
      }
    });

    const messageFor = (schema: Joi.ObjectSchema, body: unknown, target?: 'query') => {
      const req = { body, query: body } as Request;
      try {
        validate(schema, target)(req, mockRes as Response, mockNext);
      } catch (error) {
        return (error as Error).message;
      }
      return null;
    };

    it.each([
      ['an empty sign-in form', authSchemas.login, { email: '', password: '' }, 'Enter a valid email address. Password is required'],
      ['a missing password', authSchemas.login, { email: 'person@example.com' }, 'Password is required'],
      ['a birthdate in the future', settingsSchemas.updateProfile, { birthdate: '2999-01-01' }, 'Birthdate cannot be in the future'],
      ['a field with several words', Joi.object({ deliveryTime: Joi.string().required() }), {}, 'Delivery time is required'],
      ['an unknown field, by its name', Joi.object({}), { colour: 'red' }, 'Colour is not an accepted field'],
    ])('explains %s in plain words', (_case, schema, body, expected) => {
      expect(messageFor(schema as Joi.ObjectSchema, body)).toBe(expected);
    });

    it('keeps the exact name of a query parameter for people who call the API', () => {
      expect(messageFor(Joi.object({ dateFrom: Joi.string().required() }), {}, 'query')).toBe('dateFrom is required');
    });

    it('should validate route params when requested', () => {
      mockReq.params = { userId: 'user-123' };
      const middleware = validate(Joi.object({ userId: Joi.string().required() }), 'params');

      middleware(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalled();
    });

    it('should validate and coerce query values when requested', () => {
      mockReq.query = { page: '3' };
      const middleware = validate(Joi.object({ page: Joi.number().integer().min(1).required() }), 'query');

      middleware(mockReq as Request, mockRes as Response, mockNext);

      expect(mockReq.query).toEqual({ page: 3 });
      expect(mockNext).toHaveBeenCalled();
    });

    it('should throw BadRequestError for invalid params', () => {
      mockReq.params = { userId: '' };
      const middleware = validate(Joi.object({ userId: Joi.string().min(1).required() }), 'params');

      expect(() => {
        middleware(mockReq as Request, mockRes as Response, mockNext);
      }).toThrow(BadRequestError);
    });
  });

  describe('authSchemas', () => {
    describe('register schema', () => {
      it('should validate email registration', () => {
        const validData = {
          email: 'test@example.com',
          name: 'John Doe',
          password: 'password123',
        };
        const { error } = authSchemas.register.validate(validData);
        expect(error).toBeUndefined();
      });

      it('should reject phone registration even with a password', () => {
        const invalidData = {
          phoneNumber: '+1234567890',
          name: 'John Doe',
          password: 'password123',
        };
        const { error } = authSchemas.register.validate(invalidData, { abortEarly: false });
        expect(error).toBeDefined();
        expect(error?.details).toEqual(expect.arrayContaining([
          expect.objectContaining({ path: ['phoneNumber'] }),
        ]));
      });

      it('should reject registration with both email and phone', () => {
        const invalidData = {
          email: 'test@example.com',
          phoneNumber: '+1234567890',
          name: 'John Doe',
          password: 'password123',
        };
        const { error } = authSchemas.register.validate(invalidData, { abortEarly: false });
        expect(error).toBeDefined();
      });

      it('should reject registration without email', () => {
        const invalidData = {
          name: 'John Doe',
          password: 'password123',
        };
        const { error } = authSchemas.register.validate(invalidData, { abortEarly: false });
        expect(error).toBeDefined();
      });

      it('should reject invalid email format', () => {
        const invalidData = {
          email: 'invalid-email',
          name: 'John Doe',
          password: 'password123',
        };
        const { error } = authSchemas.register.validate(invalidData);
        expect(error).toBeDefined();
      });

      it('should reject email registration without password', () => {
        const invalidData = {
          email: 'test@example.com',
          name: 'John Doe',
        };
        const { error } = authSchemas.register.validate(invalidData);
        expect(error).toBeDefined();
      });

      it('should reject phone registration without password or verification', () => {
        const invalidData = {
          phoneNumber: '+1234567890',
          name: 'John Doe',
        };
        const { error } = authSchemas.register.validate(invalidData, { abortEarly: false });
        expect(error).toBeDefined();
        expect(error?.details).toEqual(expect.arrayContaining([
          expect.objectContaining({ path: ['phoneNumber'] }),
        ]));
      });

      it('should reject short password', () => {
        const invalidData = {
          email: 'test@example.com',
          name: 'John Doe',
          password: '1'.repeat(PASSWORD_MIN_LENGTH - 1),
        };
        const { error } = authSchemas.register.validate(invalidData);
        expect(error).toBeDefined();
      });

      it('should accept password at the minimum length', () => {
        const validData = {
          email: 'test@example.com',
          name: 'John Doe',
          password: '1'.repeat(PASSWORD_MIN_LENGTH),
        };
        const { error } = authSchemas.register.validate(validData);
        expect(error).toBeUndefined();
      });

      it('should reject empty name', () => {
        const invalidData = {
          email: 'test@example.com',
          name: '',
          password: 'password123',
        };
        const { error } = authSchemas.register.validate(invalidData);
        expect(error).toBeDefined();
      });

      it('should reject too long name', () => {
        const invalidData = {
          email: 'test@example.com',
          name: 'a'.repeat(151),
          password: 'password123',
        };
        const { error } = authSchemas.register.validate(invalidData);
        expect(error).toBeDefined();
      });

      it('should allow attribution with null rawParams', () => {
        const validData = {
          email: 'test@example.com',
          name: 'John Doe',
          password: 'password123',
          attribution: {
            landingPath: '/register',
            landingUrl: '/register',
            rawParams: null,
            firstSeenAt: '2026-04-11T08:00:00.000Z',
          },
        };
        const { error } = authSchemas.register.validate(validData);
        expect(error).toBeUndefined();
      });

      it('should allow null attribution', () => {
        const validData = {
          email: 'test@example.com',
          name: 'John Doe',
          password: 'password123',
          attribution: null,
        };
        const { error } = authSchemas.register.validate(validData);
        expect(error).toBeUndefined();
      });
    });

    describe('login schema', () => {
      it('should validate correct login data', () => {
        const validData = {
          email: 'test@example.com',
          password: 'password123',
        };
        const { error } = authSchemas.login.validate(validData);
        expect(error).toBeUndefined();
      });

      it('should allow login attribution payloads', () => {
        const validData = {
          email: 'test@example.com',
          password: 'password123',
          attribution: {
            source: 'google',
            gclid: 'gclid-123',
          },
          attributionContext: {
            firstTouch: { source: 'google', gclid: 'gclid-123' },
            latestTouch: { source: 'facebook', fbclid: 'fb-1' },
            touches: [
              { source: 'google', gclid: 'gclid-123' },
              { source: 'facebook', fbclid: 'fb-1' },
            ],
          },
        };

        const { error } = authSchemas.login.validate(validData);
        expect(error).toBeUndefined();
      });

      it('should reject login without email', () => {
        const invalidData = {
          password: 'password123',
        };
        const { error } = authSchemas.login.validate(invalidData);
        expect(error).toBeDefined();
      });

      it('should reject login without password', () => {
        const invalidData = {
          email: 'test@example.com',
        };
        const { error } = authSchemas.login.validate(invalidData);
        expect(error).toBeDefined();
      });
    });

    describe('socialAuth schema', () => {
      it('should validate social auth with auth token only', () => {
        const validData = { authToken: 'token123' };
        const { error } = authSchemas.socialAuth.validate(validData);
        expect(error).toBeUndefined();
      });

      it('should allow social auth attribution payloads', () => {
        const validData = {
          authToken: 'token123',
          attribution: {
            source: 'google',
            gclid: 'gclid-123',
          },
        };

        const { error } = authSchemas.socialAuth.validate(validData);
        expect(error).toBeUndefined();
      });

      it('should validate social auth with name', () => {
        const validData = {
          authToken: 'token123',
          name: 'John Doe',
        };
        const { error } = authSchemas.socialAuth.validate(validData);
        expect(error).toBeUndefined();
      });

      it('should reject without auth token', () => {
        const invalidData = { name: 'John Doe' };
        const { error } = authSchemas.socialAuth.validate(invalidData);
        expect(error).toBeDefined();
      });
    });

    describe('password reset schemas', () => {
      it('should validate password reset request', () => {
        const validData = { email: 'test@example.com' };
        const { error } = authSchemas.passwordResetRequest.validate(validData);
        expect(error).toBeUndefined();
      });

      it('should validate password reset confirm', () => {
        const validData = {
          password: 'newpassword123',
        };
        const { error } = authSchemas.passwordResetConfirm.validate(validData);
        expect(error).toBeUndefined();
      });

      it('should reject short password in reset', () => {
        const invalidData = {
          password: '123',
        };
        const { error } = authSchemas.passwordResetConfirm.validate(invalidData);
        expect(error).toBeDefined();
      });

      it('should validate password reset confirm params', () => {
        const { error } = authSchemas.passwordResetConfirmParams.validate({
          uidb64: 'dXNlcjEyMw==',
          token: '1710000000.deadbeef',
        });

        expect(error).toBeUndefined();
      });

      it('should reject missing password reset confirm params', () => {
        const { error } = authSchemas.passwordResetConfirmParams.validate({
          uidb64: '',
          token: '',
        });

        expect(error).toBeDefined();
      });
    });
  });

  describe('userSchemas', () => {
    describe('updateProfile schema', () => {
      it('should validate profile update', () => {
        const validData = {
          name: 'John Doe',
          profilePhotoUrl: 'https://example.com/photo.jpg',
        };
        const { error } = userSchemas.updateProfile.validate(validData);
        expect(error).toBeUndefined();
      });

      it('should validate partial profile update', () => {
        const validData = { name: 'John Doe' };
        const { error } = userSchemas.updateProfile.validate(validData);
        expect(error).toBeUndefined();
      });

      it('should reject invalid URI', () => {
        const invalidData = { profilePhotoUrl: 'not-a-url' };
        const { error } = userSchemas.updateProfile.validate(invalidData);
        expect(error).toBeDefined();
      });
    });

  });

  describe('settingsSchemas', () => {
    describe('updateProfile schema', () => {
      it('should validate settings profile update', () => {
        const validData = {
          name: 'John Doe',
          bio: 'Software developer',
          birthdate: new Date('1990-01-01'),
        };
        const { error } = settingsSchemas.updateProfile.validate(validData);
        expect(error).toBeUndefined();
      });

      it('should allow empty bio', () => {
        const validData = { bio: '' };
        const { error } = settingsSchemas.updateProfile.validate(validData);
        expect(error).toBeUndefined();
      });

      it('should reject future birthdate', () => {
        const invalidData = {
          birthdate: new Date(Date.now() + 86400000), // Tomorrow
        };
        const { error } = settingsSchemas.updateProfile.validate(invalidData);
        expect(error).toBeDefined();
      });

      it('should reject too long bio', () => {
        const invalidData = { bio: 'a'.repeat(501) };
        const { error } = settingsSchemas.updateProfile.validate(invalidData);
        expect(error).toBeDefined();
      });
    });

    describe('email update schemas', () => {
      it('should validate email update request', () => {
        const validData = { newEmail: 'new@example.com' };
        const { error } = settingsSchemas.requestEmailUpdate.validate(validData);
        expect(error).toBeUndefined();
      });

      it('should validate email update verification', () => {
        const validData = { token: '550e8400-e29b-41d4-a716-446655440000' };
        const { error } = settingsSchemas.verifyEmailUpdate.validate(validData);
        expect(error).toBeUndefined();
      });

      it('should reject invalid email format', () => {
        const invalidData = { newEmail: 'invalid-email' };
        const { error } = settingsSchemas.requestEmailUpdate.validate(invalidData);
        expect(error).toBeDefined();
      });

      it('should reject invalid UUID token', () => {
        const invalidData = { token: 'not-a-uuid' };
        const { error } = settingsSchemas.verifyEmailUpdate.validate(invalidData);
        expect(error).toBeDefined();
      });
    });

    describe('connectSocial schema', () => {
      it('should validate social connection', () => {
        const validData = {
          provider: 'google',
          authToken: 'social-auth-token',
        };
        const { error } = settingsSchemas.connectSocial.validate(validData);
        expect(error).toBeUndefined();
      });

      it('should reject invalid provider', () => {
        const invalidData = {
          provider: 'twitter',
          authToken: 'social-auth-token',
        };
        const { error } = settingsSchemas.connectSocial.validate(invalidData);
        expect(error).toBeDefined();
      });
    });

  });

});

describe('attribution date limits', () => {
  it('accepts a normal attribution timestamp and rejects strings over the schema limit', () => {
    const body = { email: 'tester@example.com', password: 'synthetic-password' };
    const accepted = authSchemas.login.validate({ ...body, attribution: { firstSeenAt: '2026-04-04T12:00:00Z' } });
    expect(accepted.error).toBeUndefined();

    const rejected = authSchemas.login.validate({ ...body, attribution: { firstSeenAt: '0'.repeat(65) } });
    expect(rejected.error?.details[0].type).toBe('string.max');
  });
});
