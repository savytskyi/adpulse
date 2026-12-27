import express from 'express';
import request from 'supertest';
import { requestLogger } from '../../middleware/logger';
import { errorHandler } from '../../middleware/errorHandler';
import { requestRoutePrefix } from '../../lib/requestDiagnostics';
import { captureHttpResponseFailure } from '../../lib/observability';

jest.mock('../../lib/observability', () => ({
  captureHttpResponseFailure: jest.fn(),
  captureServerException: jest.fn(),
}));

describe('HTTP credential boundaries', () => {
  afterEach(() => jest.restoreAllMocks());

  it('keeps path params, query, headers, body and response data out of HTTP logs and failure inputs', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const app = express();
    app.use(requestLogger, express.json());
    const auth = express.Router();
    auth.post('/password-reset/confirm/:uid/:token', (_req, res) => {
      res.status(401).json({ error: 'synthetic-response-secret' });
    });
    auth.post('/callback', () => {
      throw new Error('synthetic-provider-secret');
    });
    app.use('/api/auth', requestRoutePrefix('/api/auth'), auth);
    app.use(errorHandler);

    const reset = await request(app)
      .post('/api/auth/password-reset/confirm/synthetic-uid/synthetic-reset-token?webhookToken=synthetic-webhook&state=synthetic-state')
      .set('Authorization', 'Bearer synthetic-bearer')
      .set('Cookie', 'refresh=synthetic-cookie')
      .set('X-Request-Id', 'synthetic-correlation')
      .send({ password: 'synthetic-password' });
    expect(reset.status).toBe(401);
    expect(reset.headers['x-request-id']).toMatch(/^[a-f0-9-]{36}$/);

    const failed = await request(app).post('/api/auth/callback?code=synthetic-oauth-code');
    expect(failed.body).toEqual({ error: 'Internal server error' });

    await request(app).get('/synthetic-unmatched?value=synthetic-query').expect(404);
    const output = JSON.stringify([...log.mock.calls, ...error.mock.calls]);
    expect(output).not.toContain('synthetic-');
    expect(output).toContain('/api/auth/password-reset/confirm/:uid/:token');
    expect(output).toContain('unmatched');
    expect(captureHttpResponseFailure).toHaveBeenCalledWith({
      req: expect.anything(),
      statusCode: 401,
    });
  });
});
