// Stands in for the public exchange rate service while a release is verified, in the format that the app reads. The rates
// are invented and depend only on the day of the week, so a test can calculate every total itself.
//
//   USD, EUR, GBP   known. Published on weekdays until yesterday. Nothing is published for a weekend
//   CHF             the service is down for this currency
//   others          not quoted, answered with 422 like the real service
import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Units for one US dollar, from Monday to Friday. */
export const PER_DOLLAR = { USD: [1, 1, 1, 1, 1], EUR: [0.8, 0.82, 0.84, 0.86, 0.9], GBP: [0.7, 0.71, 0.72, 0.73, 0.75] };
export const OUTAGE = 'CHF';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const shift = (day, days) => new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);
const weekday = (day) => (new Date(day).getUTCDay() + 6) % 7;

/** The rate that counts for a day. A weekend has the one of the Friday before. */
export function rateFor(day, base, quote) {
  const index = Math.min(weekday(day), 4);
  return PER_DOLLAR[quote][index] / PER_DOLLAR[base][index];
}

export function answer(url, today = new Date().toISOString().slice(0, 10)) {
  if (url.pathname === '/health') return { status: 200, body: { ok: true } };
  const value = (name) => url.searchParams.get(name) ?? '';
  const [from, to, base, quote] = ['from', 'to', 'base', 'quotes'].map(value);
  if (url.pathname !== '/v2/rates') return { status: 404, body: { message: 'not found' } };
  if (!DAY.test(from) || !DAY.test(to) || !base || !quote) return { status: 400, body: { message: 'bad request' } };
  if ([base, quote].includes(OUTAGE)) return { status: 503, body: { message: 'unavailable' } };
  if (!PER_DOLLAR[base] || !PER_DOLLAR[quote]) return { status: 422, body: { message: 'not quoted' } };
  const body = [];
  for (let day = from; day <= to && day < today; day = shift(day, 1)) if (weekday(day) < 5) body.push({ date: day, base, quote, rate: rateFor(day, base, quote) });
  return { status: 200, body };
}

export function startExchangeRates({ port = 0, host = '127.0.0.1', log = process.env.ADPULSE_EGRESS_LOG } = {}) {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://rates');
    const { status, body } = answer(url);
    if (log && url.pathname !== '/health') appendFileSync(log, `${JSON.stringify({ event: 'served', what: `${url.searchParams.get('base')}/${url.searchParams.get('quotes')} ${status}` })}\n`);
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  return new Promise((done, fail) => { server.once('error', fail).listen(port, host, () => done({ url: `http://127.0.0.1:${server.address().port}/v2`, stop: () => server.close() })); });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await startExchangeRates({ port: 3000, host: '0.0.0.0' });
