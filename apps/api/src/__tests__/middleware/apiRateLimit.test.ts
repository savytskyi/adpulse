import express from 'express';
import request from 'supertest';
import { API_RATE_LIMIT_MAX, createApiLimiter, createWebhookLimiter, USER_API_RATE_LIMIT_MAX, WEBHOOK_RATE_LIMIT_MAX } from '../../middleware/rateLimits';
import { TokenService } from '../../services/tokenService';

/** The real limiter, with its limits read from the answer headers instead of by thousands of requests. */
const app = express();
app.set('trust proxy', true);
app.use('/hook', createWebhookLimiter(), (_req, res) => { res.json({}); });
app.use(createApiLimiter());
app.use((_req, res) => { res.json({}); });

const token = (id: string) => TokenService.generateTokens({ id } as never).access;
const get = async (ip: string, bearer?: string, path = '/api/x') => {
  const call = request(app).get(path).set('X-Forwarded-For', ip);
  const { headers, status } = await (bearer ? call.set('Authorization', `Bearer ${bearer}`) : call);
  return { status, limit: Number(headers['x-ratelimit-limit']), left: Number(headers['x-ratelimit-remaining']) };
};

// The hosted service gives anonymous requests a lower limit than signed-in people.
beforeAll(() => { process.env.ADPULSE_DEPLOYMENT = 'hosted'; process.env.JWT_SECRET = 'fixture-access-token-secret'; process.env.REFRESH_TOKEN_SECRET = 'fixture-refresh-token-secret'; });
afterAll(() => { delete process.env.ADPULSE_DEPLOYMENT; });

it('counts signed-in people behind one address separately, and one person across addresses together', async () => {
  const [ada, bob] = [token('ada'), token('bob')];
  expect(await get('10.0.0.1', ada)).toEqual({ status: 200, limit: USER_API_RATE_LIMIT_MAX, left: USER_API_RATE_LIMIT_MAX - 1 });
  expect((await get('10.0.0.1', bob)).left).toBe(USER_API_RATE_LIMIT_MAX - 1);
  expect((await get('10.0.0.2', ada)).left).toBe(USER_API_RATE_LIMIT_MAX - 2);
  expect(await get('10.0.0.1')).toEqual({ status: 200, limit: API_RATE_LIMIT_MAX, left: API_RATE_LIMIT_MAX - 1 });
});

it('gives no new allowance for an invented, foreign or refresh token', async () => {
  const forged = `${token('ada').split('.').slice(0, 2).join('.')}.AAAA`;
  const refresh = TokenService.generateTokens({ id: 'ada' } as never).refresh;
  let left = API_RATE_LIMIT_MAX;
  for (const bearer of ['invented', forged, refresh]) {
    left -= 1;
    expect(await get('10.0.0.9', bearer)).toEqual({ status: 200, limit: API_RATE_LIMIT_MAX, left });
  }
});

it('still stops a signed-in person at the limit', async () => {
  process.env.ADPULSE_API_RATE_LIMIT = '3';
  try {
    const eve = token('eve');
    const answers = [];
    for (let index = 0; index < 4; index += 1) answers.push((await get('10.0.0.3', eve)).status);
    expect(answers).toEqual([200, 200, 200, 429]);
  } finally {
    delete process.env.ADPULSE_API_RATE_LIMIT;
  }
});

it('leaves room for the webhooks that a provider sends for all workspaces from one address', async () => {
  expect((await get('10.0.0.4', undefined, '/hook/integration-1')).limit).toBe(WEBHOOK_RATE_LIMIT_MAX);
});
