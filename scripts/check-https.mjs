import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';

// Used by `verify-release.sh https`. Checks the proxy with the certificate authority that signed its certificate.
const [origin, redirectOrigin, caFile, accountFile] = process.argv.slice(2);
const ca = readFileSync(caFile);
const password = readFileSync(accountFile, 'utf8').match(/^Password: (\S+)$/m)?.[1];

function request(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https:') ? https : http;
    const call = client.request(url, { method, headers, ca }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { text += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, text }));
    });
    call.on('error', reject);
    call.end(body);
  });
}

function check(condition, message) {
  if (!condition) throw new Error(`Failed: ${message}`);
  console.log(`ok  ${message}`);
}

const health = await request(`${origin}/health`);
check(health.status === 200, 'the health check answers over verified HTTPS');
check(Boolean(health.headers['strict-transport-security']), 'responses carry Strict-Transport-Security');

const redirect = await request(`${redirectOrigin}/login`);
check([301, 308].includes(redirect.status) && redirect.headers.location?.startsWith('https://'), 'HTTP redirects to HTTPS');

const login = await request(`${origin}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: origin },
  body: JSON.stringify({ email: 'owner@example.com', password }),
});
check(login.status === 200, 'the owner can sign in');
const cookies = login.headers['set-cookie'] || [];
check(cookies.length > 0 && cookies.every((cookie) => /;\s*Secure/i.test(cookie) && /;\s*HttpOnly/i.test(cookie)), 'session cookies are Secure and HttpOnly');

const refresh = await request(`${origin}/api/auth/refresh`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookies.map((cookie) => cookie.split(';')[0]).join('; ') },
  body: '{}',
});
check(refresh.status === 200, 'the session refreshes');

const foreign = await request(`${origin}/api/auth/refresh`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: 'https://attacker.example', Cookie: cookies.map((cookie) => cookie.split(';')[0]).join('; ') },
  body: '{}',
});
check(foreign.status === 403, 'another origin cannot refresh the session');
