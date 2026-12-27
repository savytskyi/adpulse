import { CookieOptions, Request, Response } from 'express';

const FRONTEND_REFRESH_COOKIE_NAME = 'adpulse_refresh_token';
const ADMIN_REFRESH_COOKIE_NAME = 'adpulse_admin_refresh_token';
const CLIENT_APP_HEADER = 'x-client-app';
const REFRESH_COOKIE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const SAME_SITE_REFRESH_COOKIE: CookieOptions['sameSite'] = 'lax';
const CROSS_SITE_REFRESH_COOKIE: CookieOptions['sameSite'] = 'none';

function readClientApp(req: Request): string {
  const clientAppHeader = req.headers[CLIENT_APP_HEADER];
  return Array.isArray(clientAppHeader) ? clientAppHeader[0] : clientAppHeader || '';
}

function getRequestOrigin(req: Request): string | null {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.trim()) {
    return origin.trim();
  }

  const referer = req.headers.referer;
  if (typeof referer === 'string' && referer.trim()) {
    return referer.trim();
  }

  return null;
}

function originMatchesUrl(originValue: string, expectedUrl: string): boolean {
  try {
    const origin = new URL(originValue).origin;
    const expected = new URL(expectedUrl).origin;
    return origin === expected;
  } catch {
    return false;
  }
}

export function isAdminClientRequest(req: Request): boolean {
  if (readClientApp(req) !== 'admin') {
    return false;
  }

  const adminUrl = process.env.ADMIN_URL?.trim();
  if (!adminUrl) {
    return process.env.NODE_ENV !== 'production';
  }

  const requestOrigin = getRequestOrigin(req);
  return Boolean(requestOrigin && originMatchesUrl(requestOrigin, adminUrl));
}

function getRefreshTokenCookieName(req: Request): string {
  return isAdminClientRequest(req) ? ADMIN_REFRESH_COOKIE_NAME : FRONTEND_REFRESH_COOKIE_NAME;
}

function parseUrl(value: string | undefined): URL | null {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }

  try {
    return new URL(trimmed);
  } catch {
    return null;
  }
}

function getRegistrableDomain(hostname: string): string {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const labels = normalized.split('.').filter(Boolean);

  if (labels.length <= 2 || /:\d*$/.test(normalized) || /^\d+(\.\d+){3}$/.test(normalized)) {
    return normalized;
  }

  return labels.slice(-2).join('.');
}

function isSameSite(left: URL, right: URL): boolean {
  return left.protocol === right.protocol
    && getRegistrableDomain(left.hostname) === getRegistrableDomain(right.hostname);
}

function getClientUrl(req: Request): string | undefined {
  return isAdminClientRequest(req) ? process.env.ADMIN_URL : process.env.FRONTEND_URL;
}

function getRefreshTokenCookieSameSite(req: Request): CookieOptions['sameSite'] {
  if (process.env.NODE_ENV !== 'production') {
    return SAME_SITE_REFRESH_COOKIE;
  }

  const backendUrl = parseUrl(process.env.BACKEND_URL);
  const clientUrl = parseUrl(getClientUrl(req));

  if (!backendUrl || !clientUrl || isSameSite(backendUrl, clientUrl)) {
    return SAME_SITE_REFRESH_COOKIE;
  }

  return CROSS_SITE_REFRESH_COOKIE;
}

function getRefreshTokenCookieOptions(req: Request, includeMaxAge: boolean): CookieOptions {
  const sameSite = getRefreshTokenCookieSameSite(req);

  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production' || sameSite === CROSS_SITE_REFRESH_COOKIE,
    sameSite,
    ...(includeMaxAge ? { maxAge: REFRESH_COOKIE_MAX_AGE_MS } : {}),
    path: '/api/auth',
  };
}

function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) {
    return {};
  }

  return cookieHeader
    .split(';')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .reduce<Record<string, string>>((cookies, entry) => {
      const separatorIndex = entry.indexOf('=');

      if (separatorIndex <= 0) {
        return cookies;
      }

      const key = entry.slice(0, separatorIndex).trim();
      const value = entry.slice(separatorIndex + 1).trim();
      try {
        cookies[key] = decodeURIComponent(value);
      } catch {
        return cookies;
      }
      return cookies;
    }, {});
}

export function setRefreshTokenCookie(req: Request, res: Response, refreshToken: string): void {
  res.cookie(getRefreshTokenCookieName(req), refreshToken, getRefreshTokenCookieOptions(req, true));
}

export function clearRefreshTokenCookie(req: Request, res: Response): void {
  res.clearCookie(getRefreshTokenCookieName(req), getRefreshTokenCookieOptions(req, false));
}

export function getRefreshTokenFromRequest(req: Request): string | null {
  const cookieValue = parseCookieHeader(req.headers.cookie)[getRefreshTokenCookieName(req)];

  if (cookieValue) {
    return cookieValue;
  }

  return null;
}
