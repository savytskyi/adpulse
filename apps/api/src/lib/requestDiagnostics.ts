import type { NextFunction, Request, Response } from 'express';

const routes = new WeakMap<Request, string>();

export function requestRoutePrefix(prefix: string) {
  return (req: Request, _res: Response, next: NextFunction) => {
    routes.set(req, prefix);
    next();
  };
}

const methods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

export function requestMethod(req?: Request): string {
  return req && methods.has(req.method) ? req.method : 'OTHER';
}

export function requestRoute(req?: Request): string {
  // Express sets route.path from the registered handler. baseUrl, path and originalUrl come from the request.
  const path: unknown = req?.route?.path;
  if (typeof path !== 'string' || !req) return 'unmatched';
  const prefix = routes.get(req);
  return prefix ? prefix + (path === '/' ? '' : path) : path;
}
