import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { publishShowcasePage, smartPageTitle } from './showcase-fixture.mjs';

const origin = new URL(process.env.ADPULSE_SHOWCASE_URL || 'http://localhost:8788');
if (origin.protocol !== 'http:' || origin.hostname !== 'localhost' || origin.href !== origin.origin + '/') {
  throw new Error('Use a localhost demo origin, including its port.');
}
const accountsFile = process.env.ADPULSE_SHOWCASE_ACCOUNTS;
if (!accountsFile) throw new Error('Set ADPULSE_SHOWCASE_ACCOUNTS to the private output of seedDemo.js.');
const password = (await readFile(accountsFile, 'utf8')).match(/^Account: demo-owner@example\.com\r?\nPassword: (\S+)$/m)?.[1];
if (!password) throw new Error('Demo owner credentials were not found.');

const output = fileURLToPath(new URL('../docs/assets/screenshots/', import.meta.url));
const browser = await chromium.launch();
const temp = await mkdtemp(join(tmpdir(), 'adpulse-capture-'));
const captures = [];
const problems = [];

async function capture(name, target, { end = target } = {}) {
  await expect(target).toBeVisible({ timeout: 60_000 });
  await expect(target.locator('.loading-skeleton:visible').first()).toBeHidden({ timeout: 60_000 });
  await expect(end).toBeVisible({ timeout: 60_000 });
  await page.evaluate(async () => {
    window.scrollTo(0, 0);
    await document.fonts.ready;
  });
  await page.mouse.move(0, 0);

  const top = await target.boundingBox();
  const bottom = await end.boundingBox();
  if (!top || !bottom || top.x < 0 || top.x + top.width > page.viewportSize().width) {
    throw new Error('Invalid capture bounds for ' + name);
  }
  const clip = {
    x: Math.floor(top.x),
    y: Math.floor(top.y),
    width: Math.floor(top.width),
    height: Math.ceil(bottom.y + bottom.height - top.y),
  };
  const png = join(temp, name + '.png');
  const filename = name + '.webp';
  await page.screenshot({ path: png, fullPage: true, clip, animations: 'disabled', caret: 'hide' });
  execFileSync('cwebp', ['-quiet', '-q', '90', '-sharp_yuv', '-metadata', 'none', png, '-o', join(temp, filename)]);
  captures.push(filename);
  console.log('Captured ' + filename);
}

async function openReport(tab, ready) {
  await page.goto(`/app/reports/${tab}`);
  await expect(ready).toBeVisible({ timeout: 60_000 });
}

const page = await browser.newPage({
  baseURL: origin.origin,
  viewport: { width: 1600, height: 1000 },
  deviceScaleFactor: 2,
  colorScheme: 'dark',
  reducedMotion: 'reduce',
  locale: 'en-US',
  timezoneId: 'UTC',
  serviceWorkers: 'block',
});
page.on('pageerror', (error) => problems.push(error.message));
page.on('response', (response) => {
  if (response.status() >= 500) problems.push(`${response.status()} ${new URL(response.url()).pathname}`);
});
await page.route('**/*', (route) => {
  const request = new URL(route.request().url());
  return request.origin !== origin.origin && /^https?:$/.test(request.protocol) ? route.abort() : route.continue();
});

try {
  await page.goto('/login');
  await page.getByLabel('Email').fill('demo-owner@example.com');
  await page.getByLabel('Password').fill(password);
  const signedIn = page.waitForResponse((response) => response.url().endsWith('/api/auth/login'));
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const login = await signedIn;
  expect(login.ok()).toBe(true);
  const { access } = await login.json();
  await expect(page).toHaveURL(/\/app\/insights/);
  await page.goto('/app/reports/general');
  await expect(page).toHaveURL(/\/app\/reports\/general/);
  await page.getByRole('button', { name: /date range/i }).click({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Last 30 days' }).click();

  await openReport('ads', page.locator('.adpulse-flow-node').first());
  await expect.poll(() => page.locator('.adpulse-flow-link__hit-area').count()).toBeGreaterThan(5);

  const flow = page.locator('.adpulse-flow-block');
  await capture('funnel', flow);
  const leads = page.getByRole('combobox', { name: 'Filter leads' });
  const lead = await leads.locator('option').filter({ hasText: /telegram/i }).first().getAttribute('value');
  if (!lead) throw new Error('The Telegram lead branch is missing from the demo.');
  await leads.selectOption(lead);
  await expect(flow.locator('.adpulse-flow-node--channel')).toHaveCount(1);
  await capture('attribution', flow, { end: flow.locator('.adpulse-flow-filter-bar') });

  await openReport('ads', page.locator('.ads-campaign-leaderboard-section tbody tr').first());
  const leaderboard = page.locator('.ads-campaign-leaderboard-section');
  await capture('campaigns', leaderboard, { end: leaderboard.locator('tbody tr').nth(7) });

  await openReport('general', page.locator('.adpulse-funnel-stage').first());
  await capture('core-funnel', page.locator('.adpulse-funnel-block'));
  const directional = page.locator('.directional-view-section');
  await openReport('business', directional.locator('[data-series-id="spend"]').first());
  await expect(directional.locator('[data-series-id="audience"]').first()).toBeVisible({ timeout: 60_000 });
  await expect(directional.locator('[data-series-id="netRevenue"]').first()).toBeVisible({ timeout: 60_000 });
  await capture('overview', directional);

  const acquisition = page.locator('.funnel-acquisition-churn-chart');
  await openReport('audience', acquisition.locator('svg').first());
  await capture('community', page.locator('.audience-impact-info-grid'), { end: acquisition });

  await openReport('sales', page.locator('.sales-summary-metric').first());
  await capture('sales', page.locator('.sales-payments-section'));

  await page.setViewportSize({ width: 1760, height: 1000 });
  await page.goto('/app/insights');
  await expect(page.getByText(/^Calculated /).first()).toBeVisible({ timeout: 60_000 });
  await capture('insights', page.locator('.insights-command-center'), { end: page.locator('.insights-action-cards') });

  const inventory = await page.request.get('/api/workspaces', { headers: { Authorization: `Bearer ${access}` } });
  expect(inventory.ok()).toBe(true);
  const { workspaces } = await inventory.json();
  expect(workspaces).toHaveLength(1);
  expect(workspaces[0]).toMatchObject({ name: 'Demo Owner', role: 'OWNER' });
  const slug = await publishShowcasePage(page.request, access, workspaces[0].id);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/p/' + slug);
  await expect(page.getByRole('heading', { name: smartPageTitle })).toBeVisible();
  await capture('smart-pages', page.locator('.public-smart-link-page__content'));
  expect(problems).toEqual([]);
  await mkdir(output, { recursive: true });
  for (const filename of captures) await copyFile(join(temp, filename), join(output, filename));
} finally {
  await browser.close();
  await rm(temp, { recursive: true, force: true });
}
