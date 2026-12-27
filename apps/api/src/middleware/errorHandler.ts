import { classifyOperationalError } from '../lib/operationalError';
import { Request, Response, NextFunction } from 'express';
import { Prisma } from '../generated/prisma/client';
import { captureHttpResponseFailure, captureServerException } from '../lib/observability';
import { logger } from '../lib/logger';
import { requestMethod, requestRoute } from '../lib/requestDiagnostics';

export interface ApiError extends Error {
  statusCode?: number;
  code?: string;
}

export class BadRequestError extends Error {
  statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = 'BadRequestError';
  }
}

export class UnauthorizedError extends Error {
  statusCode = 401;

  constructor(message: string = 'Unauthorized') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

export class ForbiddenError extends Error {
  statusCode = 403;

  constructor(message: string = 'Forbidden', readonly code?: string) {
    super(message);
    this.name = 'ForbiddenError';
  }
}

export class NotFoundError extends Error {
  statusCode = 404;

  constructor(message: string = 'Not found') {
    super(message);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends Error {
  statusCode = 409;

  constructor(message: string, readonly code?: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export class TooManyRequestsError extends Error {
  statusCode = 429;

  constructor(message: string) {
    super(message);
    this.name = 'TooManyRequestsError';
  }
}

export const errorHandler = (
  err: ApiError,
  req: Request,
  res: Response,
  _next: NextFunction
) => {
  const isPublicError = err instanceof BadRequestError || err instanceof UnauthorizedError
    || err instanceof ForbiddenError || err instanceof NotFoundError || err instanceof ConflictError
    || err instanceof TooManyRequestsError;
  let statusCode = Number.isInteger(err.statusCode) && err.statusCode! >= 400 && err.statusCode! <= 599
    ? err.statusCode! : 500;
  // The person can act on this one: it names a service that the operator has not set up.
  const isUnavailableFeature = err.name === 'EmailNotConfiguredError';
  let message = isPublicError || isUnavailableFeature ? err.message : 'Request failed';
  if (!isPublicError && !isUnavailableFeature) {
    if (statusCode === 413) message = 'Request body is too large';
    if (statusCode === 400) message = 'Invalid request';
    if (statusCode >= 500) message = 'Internal server error';
  }

  // Handle Prisma errors
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    switch (err.code) {
      case 'P2002':
        statusCode = 409;
        message = 'A record with this data already exists';
        break;
      case 'P2025':
        statusCode = 404;
        message = 'Record not found';
        break;
      case 'P2003':
        statusCode = 400;
        message = 'Invalid reference to related record';
        break;
      default:
        // Senders of webhooks repeat an event after a 5xx and drop it after a 4xx, so an outage must not look like bad data.
        if (['database_unavailable', 'database_conflict'].includes(classifyOperationalError(err))) {
          statusCode = 503;
          message = 'The service is busy. Try again in a moment.';
        } else {
          statusCode = 400;
          message = 'Database error';
        }
    }
  }

  // Handle Prisma validation errors
  if (err instanceof Prisma.PrismaClientValidationError) {
    statusCode = 400;
    message = 'Invalid data provided';
  }

  logger.error('http_request_failed', {
    requestId: req.requestId,
    method: requestMethod(req),
    route: requestRoute(req),
    statusCode,
    error: err,
  });

  const responseLocals = (res.locals || {}) as Record<string, unknown>;
  responseLocals.observabilityFailureCaptured = true;
  res.locals = responseLocals;

  if (statusCode >= 500 && !isUnavailableFeature) {
    captureServerException(err, req, { statusCode });
  } else {
    captureHttpResponseFailure({ req, statusCode, source: 'error_handler' });
  }

  if (res.headersSent) {
    res.end();
    return;
  }
  // Clients act on the code. The message is for people and may change.
  const code = err instanceof ForbiddenError || err instanceof ConflictError ? err.code : undefined;
  res.status(statusCode).json({ error: message, ...(code ? { code } : {}) });
};

// Async error wrapper
export const asyncHandler = (fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) => {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};
