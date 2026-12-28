import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type Response } from '@playwright/test';

const work = join(__dirname, '../.release-verify');
const expected = JSON.parse(readFileSync(join(work, 'expected.json'), 'utf8')) as {
  startDate: string; endDate: string; spend: number; workspaceId: string;
  seededPeople: number; invalidPersonChronology: number;
};
const accounts = new Map([...readFileSync(join(work, 'demo-accounts.txt'), 'utf8')
  .matchAll(/^Account: (\S+)\nPassword: (\S+)$/gm)].map(([, email, password]) => [email, password]));
const owner = 'demo-owner@example.com';
const range = `startDate=${expected.startDate}&endDate=${expected.endDate}`;

async function signIn(page: Page, email = owner) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(accounts.get(email)!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL('**/app/insights');
  await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
}

function path(response: Response) {
  return new URL(response.url()).pathname;
}

test('opens a slim saved list, generates one preview by keyboard, and downloads the displayed run', async ({ page }) => {
  await signIn(page);
  const paths: string[] = [];
  page.on('request', (request) => paths.push(new URL(request.url()).pathname));
  const historyReady = page.waitForResponse((response) => path(response).endsWith('/reports/runs'));
  const statusReady = page.waitForResponse((response) => path(response).endsWith('/reports/status'));
  await page.goto(`/app/reports/reports?${range}`);
  const history = await historyReady;
  expect((await history.body()).length).toBeLessThan(12_000);
  const list = await history.json();
  expect(list.length).toBeGreaterThan(0);
  expect(list[0].currency).toBe('USD');
  expect(list[0].summary).not.toHaveProperty('deliveryDecision');
  expect(Object.keys(list[0].summary).sort()).toEqual(expect.arrayContaining(['cpa', 'roas', 'spend']));
  expect((await (await statusReady).body()).length).toBeLessThan(256);
  const preview = page.getByRole('button', { name: 'Preview report', exact: true });
  await expect(preview).toBeVisible();
  expect(paths.filter((value) => /\/reports\/(?:latest|trend|[^/]{36})$/.test(value))).toEqual([]);

  const previewResponse = page.waitForResponse((response) => path(response).endsWith('/reports/preview'));
  await preview.focus();
  await preview.press('Enter');
  const generated = await previewResponse;
  expect(generated.ok()).toBe(true);
  const run = await generated.json();
  const runId = run.id || run.runId;
  await expect(page.getByText('Preview ready.', { exact: true })).toBeVisible();
  expect(run.deliveredChannels || []).toEqual([]);
  await expect(page.getByText('Open the other report tabs for detailed results.', { exact: false }).last()).toBeVisible();
  const csvRequest = page.waitForRequest((request) => new URL(request.url()).pathname.endsWith('/export.csv'));
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download displayed report CSV' }).click();
  expect(new URL((await csvRequest).url()).pathname).toBe(`/api/ad-pulse/reports/${runId}/export.csv`);
  const csv = readFileSync(await (await download).path(), 'utf8');
  expect(csv).toContain(',USD,');
  expect(csv).toContain(',campaign,');
  expect(paths.filter((value) => value.endsWith('/reports/preview'))).toHaveLength(1);
  expect(paths.filter((value) => /\/reports\/(?:send-now|resend-last)$/.test(value))).toEqual([]);

  const detail = page.waitForResponse((response) => path(response) === `/api/ad-pulse/reports/${runId}`);
  await page.locator('.saved-runs-table').getByRole('button', { name: 'View details' }).first().click();
  expect((await detail).ok()).toBe(true);

  let finishDetail!: () => void;
  const waitForDetail = new Promise<void>((resolve) => { finishDetail = resolve; });
  const detailPath = `/api/ad-pulse/reports/${runId}`;
  await page.route(`**${detailPath}`, async (route) => {
    await waitForDetail;
    await route.continue();
  });
  const settingsReady = page.waitForResponse((response) => path(response).endsWith('/reports/config'));
  try {
    await page.goto(`/app/reports/reports?runId=${runId}`);
    expect((await settingsReady).ok()).toBe(true);
    await expect(page.getByRole('button', { name: 'View details' }).last()).toBeVisible();
    await expect(page).toHaveURL((url) => url.search === `?runId=${runId}`);
  } finally {
    finishDetail();
  }
  await expect(page.getByRole('button', { name: 'Download displayed report CSV' })).toBeVisible();
});

test('paginates from the first filtered page after a deep page and an empty search', async ({ page }) => {
  await signIn(page);
  await page.goto(`/app/reports/ads?${range}`);
  const next = page.getByRole('button', { name: 'Next campaign page' });
  const previous = page.getByRole('button', { name: 'Previous campaign page' });
  await expect(page.getByText('Showing 1 to 15 of 123 campaigns')).toBeVisible();
  for (const first of [16, 31, 46, 61, 76]) {
    await next.click();
    await expect(page.getByText(`Showing ${first} to ${first + 14} of 123 campaigns`)).toBeVisible();
  }
  await page.getByLabel('Platform filter').selectOption('meta');
  await expect(page.getByText('Showing 1 to 15 of 36 campaigns')).toBeVisible();
  await expect(previous).toBeDisabled();
  await next.click();
  await expect(page.getByText('Showing 16 to 30 of 36 campaigns')).toBeVisible();
  await previous.click();
  await expect(page.getByText('Showing 1 to 15 of 36 campaigns')).toBeVisible();
  const search = page.getByRole('searchbox', { name: 'Search campaigns' });
  await search.fill('no matching campaign 取');
  await expect(page.getByText('Showing 0 to 0 of 0 campaigns')).toBeVisible();
  await expect(next).toBeDisabled();
  await expect(previous).toBeDisabled();
  await search.clear();
  await page.getByLabel('Platform filter').selectOption('all');
  await expect(page.getByText('Showing 1 to 15 of 123 campaigns')).toBeVisible();
});

test('Sales retries rate limits and outages independently of campaign requests', async ({ page }) => {
  await signIn(page);
  await page.goto('about:blank');
  const isPaymentsRequest = (url: URL) => url.pathname.endsWith('/reporting/payments');
  const isSalesRead = (url: URL) => isPaymentsRequest(url)
    && url.searchParams.get('startDate') === expected.startDate && url.searchParams.get('endDate') === expected.endDate;
  let status: number | null = 429;
  const paymentResponses: Response[] = [];
  page.on('response', (response) => {
    if (isSalesRead(new URL(response.url()))) paymentResponses.push(response);
  });
  const unexpected: string[] = [];
  await page.route(/\/reports\/(?:trend|latest|runs)$/, async (route) => {
    unexpected.push(route.request().url());
    await route.abort();
  });
  await page.route(isSalesRead, async (route) => {
    if (status === null) await route.continue();
    else await route.fulfill({ status, json: { error: status === 429 ? 'Quota exhausted QA' : 'Payments temporarily offline QA' } });
  });
  await page.goto(`/app/reports/sales?${range}`);
  await expect(page.getByRole('alert').getByText(/Quota exhausted QA/)).toBeVisible();
  await expect(page.getByText(/select a valid date/i)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Download payments CSV' })).toHaveCount(0);
  status = 503;
  await page.getByRole('button', { name: 'Retry payments' }).click();
  await expect(page.getByRole('alert').getByText(/temporarily offline QA/)).toBeVisible();
  status = null;
  await page.getByRole('button', { name: 'Retry payments' }).click();
  await expect(page.getByText('Gross received', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download payments CSV' })).toBeVisible();
  expect(paymentResponses.map((response) => response.status())).toEqual([429, 503, 200]);
  expect(paymentResponses.map((response) => response.request().headers()['x-ad-pulse-workspace-id']))
    .toEqual([expected.workspaceId, expected.workspaceId, expected.workspaceId]);
  expect((await paymentResponses[2].body()).length).toBeLessThan(60_000);
  expect(unexpected).toEqual([]);

  const paymentsAfterRetry: string[] = [];
  page.on('request', (request) => {
    if (isPaymentsRequest(new URL(request.url()))) paymentsAfterRetry.push(request.url());
  });
  await page.goto(`/app/reports/sales?startDate=${expected.endDate}&endDate=${expected.startDate}`);
  await expect(page.getByText(/end date must be on or after start date/i)).toBeVisible();
  expect(paymentsAfterRetry).toEqual([]);
  await expect(page.getByRole('button', { name: 'Retry payments' })).toHaveCount(0);
});

test('validates conversation dates and sends one request pair for a settled search', async ({ page }) => {
  await signIn(page);
  const requests: string[] = [];
  const authRequest = page.waitForRequest((request) => new URL(request.url()).pathname.endsWith('/conversations/summary'));
  page.on('request', (request) => {
    if (request.url().includes('/api/ad-pulse/conversations/')) requests.push(request.url());
  });
  await page.goto('/app/conversations');
  const auth = await (await authRequest).allHeaders();
  await expect(page.getByText('Conversations started', { exact: true })).toBeVisible();
  const search = page.getByLabel('Source/campaign');
  requests.length = 0;
  await search.pressSequentially('summer-2026', { delay: 155 });
  await expect.poll(() => requests.length).toBe(2);
  await expect(page.getByText('Conversations started', { exact: true })).toBeVisible();
  expect(requests.map((url) => new URL(url).searchParams.get('source'))).toEqual(['summer-2026', 'summer-2026']);

  const start = page.getByLabel('Start date');
  const end = page.getByLabel('End date');
  await start.fill(expected.endDate);
  await end.fill(expected.startDate);
  await expect(page.getByRole('alert')).toHaveText('End date must be on or after start date.');
  await expect(page.getByText('Conversations started', { exact: true })).toHaveCount(0);
  expect(requests.some((url) => url.includes(`endDate=${expected.startDate}`))).toBe(false);
  await end.fill('');
  await expect(page.getByText('Conversations started', { exact: true })).toBeVisible();

  const headers = { authorization: auth.authorization!, 'x-ad-pulse-workspace-id': expected.workspaceId };
  for (const endpoint of ['summary', 'events']) {
    const api = `/api/ad-pulse/conversations/${endpoint}`;
    for (const [query, status] of [
      [`startDate=${expected.endDate}&endDate=${expected.startDate}`, 400],
      ['endDate=2026-02-31', 400],
      [`startDate=${expected.endDate}`, 200],
      [`endDate=${expected.endDate}`, 200],
      [`startDate=${expected.endDate}&endDate=${expected.endDate}`, 200],
    ] as const) {
      expect((await page.request.get(`${api}?${query}`, { headers })).status(), query).toBe(status);
    }
  }
});

test('shows every directly opened report tab at 320px and 375px', async ({ page }) => {
  await signIn(page);
  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 780 });
    for (const tab of ['general', 'business', 'ads', 'audience', 'sales', 'reports']) {
      await page.goto(`/app/reports/${tab}?${range}`);
      const nav = page.getByRole('navigation', { name: 'Report sections' });
      const link = nav.locator('[aria-current=page]');
      await expect(link).toHaveAttribute('href', new RegExp(`/app/reports/${tab}`));
      await expect(link).toBeInViewport({ ratio: 1 });
      await expect.poll(async () => {
        const [item, strip] = await Promise.all([link.boundingBox(), nav.locator('.business-report-tabs__links').boundingBox()]);
        return Boolean(item && strip && item.x >= strip.x - 1 && item.x + item.width <= strip.x + strip.width + 1);
      }, { message: `${tab} at ${width}px` }).toBe(true);
    }
  }
});

test('keeps the active report tab visible when the layout narrows', async ({ page }) => {
  await signIn(page);
  await page.goto(`/app/reports/reports?${range}`);
  const active = page.getByRole('navigation', { name: 'Report sections' }).getByRole('link', { name: 'Reports' });
  await expect(active).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 320, height: 780 });
  await expect(active).toBeInViewport({ ratio: 1, timeout: 3_000 });
});

test('the full seed has no reversed or future person timestamps', () => {
  expect(expected.seededPeople).toBe(610);
  expect(expected.invalidPersonChronology).toBe(0);
});

test('keeps explicit KPIs across saves and leaves Telegram inventory empty after Integrations', async ({ page }) => {
  await signIn(page);
  const name = `Workflow QA ${Date.now()}`;
  const account = page.getByRole('button', { name: 'Open account menu' });
  await account.click();
  await page.getByLabel('Active workspace').selectOption({ label: '+ New workspace' });
  await page.getByLabel('New workspace name').fill(name);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(account).toContainText(name);
  await page.goto('/app/settings');

  const emptyInventory = page.getByText('This workspace has no data from integrations.');
  await expect(emptyInventory).toBeVisible();
  const requireKpi = page.getByRole('combobox', { name: /^Primary KPI/ });
  const funnel = page.getByLabel('Funnel type');
  await expect(requireKpi).toHaveValue('auto');
  await funnel.selectOption('leadGenDelayedConversion');
  await expect(requireKpi.locator('option[value=auto]')).toHaveText('Funnel default (Lead)');
  await funnel.selectOption('directResponse');
  await requireKpi.selectOption('signup');
  const save = async () => {
    await page.getByRole('button', { name: 'Save report settings' }).click();
    await expect(page.getByText('Report settings saved.')).toBeVisible();
    await page.reload();
  };
  await save();
  await expect(requireKpi).toHaveValue('signup');
  await funnel.selectOption('leadGenDelayedConversion');
  await expect(requireKpi).toHaveValue('signup');
  await save();
  await expect(requireKpi).toHaveValue('signup');

  // An explicit choice also survives when it happened to equal the old funnel default.
  await requireKpi.selectOption('lead');
  await save();
  await funnel.selectOption('directResponse');
  await expect(requireKpi).toHaveValue('lead');

  const telegram = page.waitForResponse((response) => path(response).endsWith('/telegram/settings'));
  await page.goto('/app/integrations');
  expect((await (await telegram).json()).customerBotForwardingStatus).toBe('not_configured');
  await page.goto('/app/settings');
  await expect(emptyInventory).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete Telegram data' })).toHaveCount(0);
});
