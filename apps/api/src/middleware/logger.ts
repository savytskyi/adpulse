import type { Request, Response, NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import { logger } from '../lib/logger';
import { captureHttpResponseFailure } from '../lib/observability';
import { requestMethod, requestRoute } from '../lib/requestDiagnostics';

export const requestLogger = (req: Request, res: Response, next: NextFunction) => {
  const startedAt = Date.now();
  // Client-supplied correlation headers can contain arbitrary values.
  const requestId = randomUUID();
  req.requestId = requestId;
  res.setHeader('x-request-id', requestId);

  res.on('finish', () => {
    logger.info('http_request_finished', {
      requestId,
      method: requestMethod(req),
      route: requestRoute(req),
      statusCode: res.statusCode,
      durationMs: Date.now() - startedAt,
    });

    if (res.statusCode >= 400 && !res.locals.observabilityFailureCaptured) {
      captureHttpResponseFailure({ req, statusCode: res.statusCode });
    }
  });

  next();
};
