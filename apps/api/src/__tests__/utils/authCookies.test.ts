import { jest } from '@jest/globals';
import { Request, Response } from 'express';
import {
  clearRefreshTokenCookie,
  getRefreshTokenFromRequest,
  isAdminClientRequest,
  setRefreshTokenCookie,
} from '../../utils/authCookies';

describe('authCookies', () => {
  let mockReq: Partial<Request>;
  let mockRes: Partial<Response>;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalFrontendUrl = process.env.FRONTEND_URL;
  const originalBackendUrl = process.env.BACKEND_URL;

  beforeEach(() => {
    process.env.ADMIN_URL = 'https://admin.example.com';
    mockReq = {
      body: {},
      headers: {},
    };
    mockRes = {
      cookie: jest.fn(),
      clearCookie: jest.fn(),
    };
  });

  afterEach(() => {
    delete process.env.ADMIN_URL;
    if (originalFrontendUrl === undefined) {
      delete process.env.FRONTEND_URL;
    } else {
      process.env.FRONTEND_URL = originalFrontendUrl;
    }
    if (originalBackendUrl === undefined) {
      delete process.env.BACKEND_URL;
    } else {
      process.env.BACKEND_URL = originalBackendUrl;
    }
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
  });

  it('uses the frontend refresh cookie by default', () => {
    setRefreshTokenCookie(mockReq as Request, mockRes as Response, 'refresh-token');

    expect(mockRes.cookie).toHaveBeenCalledWith(
      'adpulse_refresh_token',
      'refresh-token',
      expect.objectContaining({
        httpOnly: true,
        sameSite: 'lax',
        path: '/api/auth',
      }),
    );
  });

  it('uses the admin refresh cookie for admin requests', () => {
    mockReq.headers = {
      'x-client-app': 'admin',
      origin: 'https://admin.example.com',
    };

    setRefreshTokenCookie(mockReq as Request, mockRes as Response, 'refresh-token');
    clearRefreshTokenCookie(mockReq as Request, mockRes as Response);

    expect(mockRes.cookie).toHaveBeenCalledWith(
      'adpulse_admin_refresh_token',
      'refresh-token',
      expect.objectContaining({
        httpOnly: true,
        sameSite: 'lax',
        path: '/api/auth',
      }),
    );
    expect(mockRes.clearCookie).toHaveBeenCalledWith(
      'adpulse_admin_refresh_token',
      expect.objectContaining({
        httpOnly: true,
        sameSite: 'lax',
        path: '/api/auth',
      }),
    );
  });

  it('does not trust the admin client header from a non-admin origin', () => {
    mockReq.headers = {
      'x-client-app': 'admin',
      origin: 'https://app.example.com',
    };

    expect(isAdminClientRequest(mockReq as Request)).toBe(false);

    setRefreshTokenCookie(mockReq as Request, mockRes as Response, 'refresh-token');

    expect(mockRes.cookie).toHaveBeenCalledWith(
      'adpulse_refresh_token',
      'refresh-token',
      expect.any(Object),
    );
  });

  it('trusts admin requests from the configured admin referer and reads only the admin cookie', () => {
    mockReq.headers = {
      'x-client-app': ['admin'],
      referer: 'https://admin.example.com/users/user-1',
      cookie: 'adpulse_refresh_token=frontend-token; invalid-cookie; =ignored; adpulse_admin_refresh_token=admin%20token',
    };

    expect(isAdminClientRequest(mockReq as Request)).toBe(true);
    expect(getRefreshTokenFromRequest(mockReq as Request)).toBe('admin token');
  });

  it('does not treat malformed admin origins as trusted admin requests', () => {
    mockReq.headers = {
      'x-client-app': 'admin',
      origin: 'not-a-url',
      cookie: 'adpulse_admin_refresh_token=admin-token',
    };
    mockReq.body = {
      refreshToken: 'body-token',
    };

    expect(isAdminClientRequest(mockReq as Request)).toBe(false);
    expect(getRefreshTokenFromRequest(mockReq as Request)).toBeNull();
  });

  it('allows admin client requests without ADMIN_URL only outside production', () => {
    delete process.env.ADMIN_URL;
    mockReq.headers = {
      'x-client-app': 'admin',
    };

    process.env.NODE_ENV = 'test';
    expect(isAdminClientRequest(mockReq as Request)).toBe(true);

    process.env.NODE_ENV = 'production';
    expect(isAdminClientRequest(mockReq as Request)).toBe(false);
  });

  it('marks refresh cookies secure in production and omits maxAge when clearing them', () => {
    process.env.NODE_ENV = 'production';

    setRefreshTokenCookie(mockReq as Request, mockRes as Response, 'refresh-token');
    clearRefreshTokenCookie(mockReq as Request, mockRes as Response);

    expect(mockRes.cookie).toHaveBeenCalledWith(
      'adpulse_refresh_token',
      'refresh-token',
      expect.objectContaining({
        secure: true,
        maxAge: 14 * 24 * 60 * 60 * 1000,
      }),
    );
    expect(mockRes.clearCookie).toHaveBeenCalledWith(
      'adpulse_refresh_token',
      expect.not.objectContaining({ maxAge: expect.any(Number) }),
    );
  });

  it('keeps SameSite lax for same-site production frontend and API subdomains', () => {
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'https://app.example.com';
    process.env.BACKEND_URL = 'https://api.example.com';

    setRefreshTokenCookie(mockReq as Request, mockRes as Response, 'refresh-token');

    expect(mockRes.cookie).toHaveBeenCalledWith(
      'adpulse_refresh_token',
      'refresh-token',
      expect.objectContaining({
        secure: true,
        sameSite: 'lax',
      }),
    );
  });

  it('uses SameSite none for cross-site production frontend and API deployments', () => {
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'https://app.adpulse.io';
    process.env.BACKEND_URL = 'https://adpulse-api.example.net';

    setRefreshTokenCookie(mockReq as Request, mockRes as Response, 'refresh-token');
    clearRefreshTokenCookie(mockReq as Request, mockRes as Response);

    expect(mockRes.cookie).toHaveBeenCalledWith(
      'adpulse_refresh_token',
      'refresh-token',
      expect.objectContaining({
        secure: true,
        sameSite: 'none',
        maxAge: 14 * 24 * 60 * 60 * 1000,
      }),
    );
    expect(mockRes.clearCookie).toHaveBeenCalledWith(
      'adpulse_refresh_token',
      expect.objectContaining({
        secure: true,
        sameSite: 'none',
        path: '/api/auth',
      }),
    );
  });

  it('uses the admin URL when choosing admin refresh cookie SameSite behavior', () => {
    process.env.NODE_ENV = 'production';
    process.env.ADMIN_URL = 'https://admin.adpulse.io';
    process.env.BACKEND_URL = 'https://api.example.net';
    mockReq.headers = {
      'x-client-app': 'admin',
      origin: 'https://admin.adpulse.io',
    };

    setRefreshTokenCookie(mockReq as Request, mockRes as Response, 'refresh-token');

    expect(mockRes.cookie).toHaveBeenCalledWith(
      'adpulse_admin_refresh_token',
      'refresh-token',
      expect.objectContaining({
        sameSite: 'none',
        secure: true,
      }),
    );
  });

  it('reads the refresh token from the matching cookie', () => {
    mockReq.headers = {
      cookie: 'adpulse_refresh_token=refresh-cookie; another=value',
    };

    expect(getRefreshTokenFromRequest(mockReq as Request)).toBe('refresh-cookie');
  });

  it('ignores malformed cookie values instead of failing refresh token lookup', () => {
    mockReq.headers = {
      cookie: 'tracking=%E0%A4%A; adpulse_refresh_token=refresh-cookie',
    };

    expect(getRefreshTokenFromRequest(mockReq as Request)).toBe('refresh-cookie');

    mockReq.headers = {
      cookie: 'adpulse_refresh_token=%E0%A4%A',
    };
    mockReq.body = {
      refreshToken: 'refresh-body',
    };

    expect(getRefreshTokenFromRequest(mockReq as Request)).toBeNull();
  });

  it('does not read refresh tokens from the request body', () => {
    mockReq.body = {
      refreshToken: 'refresh-body',
    };

    expect(getRefreshTokenFromRequest(mockReq as Request)).toBeNull();
  });

  it('returns null for blank body refresh tokens and malformed cookie entries', () => {
    mockReq.headers = {
      cookie: 'missing-value; =ignored',
    };
    mockReq.body = {
      refreshToken: '   ',
    };

    expect(getRefreshTokenFromRequest(mockReq as Request)).toBeNull();
  });
});
