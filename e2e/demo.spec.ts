import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test as base, type Page } from './isolated';

// Run `sh scripts/verify-release.sh demo` first. It starts the demo and writes these files.
const work = join(__dirname, '../.release-verify');
const expected = JSON.parse(readFileSync(join(work, 'expected.json'), 'utf8')) as {
  workspaceId: string; workspaceName: string; startDate: string; endDate: string;
  gross: number; refunds: number; net: number; spend: number;
  paymentCount: number; refundCount: number; snapshotDays: number;
  days: Array<{ date: string; gross: number; refunds: number; spend: number }>;
};
const accounts = new Map([...readFileSync(join(work, 'demo-accounts.txt'), 'utf8')
  .matchAll(/^Account: (\S+)\nPassword: (\S+)$/gm)].map(([, email, password]) => [email, password] as const));
const owner = 'demo-owner@example.com';
const guest = 'demo-guest@example.com';

// The demo needs no provider, so a request to another origin is a defect. So is any server or page error.
const test = base.extend<{ watch: void }>({
  watch: [async ({ page, baseURL }, use) => {
    const problems: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.protocol.startsWith('http') && url.origin !== new URL(baseURL!).origin) problems.push(`request to ${url.origin}`);
    });
    page.on('response', (response) => {
      if (response.status() >= 500 || response.status() === 429) problems.push(`${response.status()} from ${new URL(response.url()).pathname}`);
    });
    page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
    await use();
    expect(problems).toEqual([]);
  }, { auto: true }],
});

function readAmount(text: string | null) {
  return Number((text || '').replace(/[^\d.-]/g, ''));
}

async function signIn(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(accounts.get(email)!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/insights/);
}

async function setCurrency(page: Page, currency: string) {
  await page.goto('/app/settings');
  const select = page.getByLabel('Preferred currency');
  await expect(select).toBeEnabled();
  // This line loads later and moves the button down. A click at that moment would miss it.
  await expect(page.getByText('Report timezone:')).toBeVisible();
  await select.selectOption(currency);
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByText('Profile updated.')).toBeVisible();
}

async function selectLast30Days(page: Page) {
  await page.getByRole('button', { name: /date range/i }).click();
  await page.getByRole('button', { name: 'Last 30 days' }).click();
}

function metric(page: Page, label: string) {
  return page.locator('.metric-card').filter({ has: page.locator('.metric-card__label', { hasText: label }) }).locator('.metric-card__value strong').first();
}

function salesMetric(page: Page, label: string) {
  return page.locator('.sales-summary-metric').filter({ has: page.getByText(label, { exact: true }) }).locator('strong');
}

test('keeps navigation and date and account controls usable at narrow widths', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await signIn(page, owner);
  const header = page.locator('.adpulse-top-nav');
  const navigation = header.getByRole('navigation', { name: 'Primary' });
  await expect(header.getByRole('button', { name: /date range/i })).toBeVisible();
  for (const width of [320, 375, 480]) {
    await page.setViewportSize({ width, height: 640 });
    const bounds = await header.boundingBox();
    expect(bounds?.width).toBe(width);
    expect(bounds?.height).toBeLessThanOrEqual(100);
    expect(await navigation.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(width);
    for (const name of ['Insights', 'Reports', 'Audience', 'Conversations', 'Pages']) {
      const link = navigation.getByRole('link', { name, exact: true });
      await expect(link).toBeInViewport();
      const bounds = await link.boundingBox();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    }
    await expect(header.getByRole('button', { name: '+ Change' })).toBeInViewport();
    await header.getByRole('button', { name: /date range/i }).click();
    const calendar = await header.getByRole('dialog', { name: /date range/i }).boundingBox();
    expect(calendar!.x).toBeGreaterThanOrEqual(0);
    expect(calendar!.x + calendar!.width).toBeLessThanOrEqual(width);
    await page.keyboard.press('Escape');
    await header.getByRole('button', { name: 'Open account menu' }).click();
    await expect(header.getByRole('combobox', { name: 'Active workspace' })).toBeVisible();
    await page.keyboard.press('Escape');
  }
  await navigation.getByRole('link', { name: 'Audience', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'People and customer journeys' })).toBeVisible();
});

test('uses the entire global calendar on phones, tablets and desktops', async ({ page, browserName }) => {
  await signIn(page, owner);
  const trigger = page.getByRole('button', { name: /date range/i });
  const calendar = page.getByRole('dialog', { name: /date range/i });
  const days = calendar.getByRole('group', { name: /use the arrow keys/i });
  const previous = calendar.getByRole('button', { name: 'Previous month' });
  const next = calendar.getByRole('button', { name: 'Next month' });
  const apply = calendar.getByRole('button', { name: 'Apply' });
  const cancel = calendar.getByRole('button', { name: 'Cancel' });
  // macOS WebKit uses Option-Tab to move through buttons with its default keyboard settings.
  const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  const presetLabel = await page.evaluate(([startDate, endDate]) => {
    const dateLabel = new Intl.DateTimeFormat('en-IE', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    return [startDate, endDate].map((date) => dateLabel.format(new Date(date))).join(' to ');
  }, [expected.startDate, expected.endDate]);

  for (const width of [320, 375, 480, 768, 1440]) {
    await page.setViewportSize({ width, height: width <= 480 ? 640 : 900 });
    await trigger.click();
    await expect(days.locator('[tabindex="0"]')).toBeFocused();
    // Include all 42 dates and disabled controls in the geometry check.
    const clipped = await calendar.evaluate((dialog) => {
      const bounds = dialog.getBoundingClientRect();
      return [...dialog.querySelectorAll('button')].filter((button) => {
        const { left, right, top, bottom } = button.getBoundingClientRect();
        return left < Math.max(0, bounds.left) || right > Math.min(innerWidth, bounds.right)
          || top < Math.max(0, bounds.top) || bottom > Math.min(innerHeight, bounds.bottom);
      }).map((button) => button.getAttribute('aria-label') || button.textContent);
    });
    expect(clipped, `calendar controls at ${width}px`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    await calendar.getByRole('button', { name: 'Last 30 days' }).click();
    await expect(calendar).toBeHidden();
    await expect(trigger).toHaveText(presetLabel);
    await expect(trigger).toBeEnabled();
    await trigger.click();
    await next.click();
    await next.click();
    const futureDay = days.locator('button[aria-disabled="true"]').last();
    const rangeBefore = await calendar.getByRole('status').textContent();
    await futureDay.focus();
    await page.keyboard.press('Enter');
    await expect(calendar.getByRole('status')).toHaveText(rangeBefore!);

    await previous.click();
    await previous.click();
    await previous.click();
    const monthDays = days.locator('button:not(.is-outside-month)');
    await monthDays.nth(1).click();
    await expect(apply).toBeDisabled();
    await monthDays.nth(1).focus();
    await page.keyboard.press('ArrowRight');
    await expect(monthDays.nth(2)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(apply).toBeEnabled();
    await expect(calendar.getByRole('status')).not.toHaveText(rangeBefore!);
    const confirmedRange = await calendar.getByRole('status').textContent();
    await page.keyboard.press(tab);
    await expect(cancel).toBeFocused();
    await page.keyboard.press(tab);
    await expect(apply).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(calendar).toBeHidden();
    await expect(trigger).not.toHaveText(presetLabel);
    await expect(trigger).toBeEnabled();

    await trigger.click();
    await expect(calendar.getByRole('status')).toHaveText(confirmedRange!);
    await cancel.click();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await page.keyboard.press('Escape');
    await expect(calendar).toBeHidden();
    await expect(trigger).toBeFocused();
  }

  await page.setViewportSize({ width: 320, height: 400 });
  await trigger.click();
  expect(await calendar.evaluate((dialog) => dialog.scrollHeight > dialog.clientHeight)).toBe(true);
  await cancel.click();
  await expect(calendar).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('reports 30 days of spend and cash that match the stored rows', async ({ page }) => {
  expect(expected.snapshotDays).toBe(30);
  await signIn(page, owner);
  await page.goto('/app/reports/general');

  const funnelResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname.endsWith('/dashboard/core-funnel') && url.searchParams.get('startDate') === expected.startDate;
  });
  await selectLast30Days(page);
  const funnel = await funnelResponse;
  expect(funnel.status()).toBe(200);
  expect(new URL(funnel.url()).searchParams.get('endDate')).toBe(expected.endDate);
  const funnelBody = await funnel.json();
  expect(funnelBody.currency).toBe('USD');
  expect(funnelBody.paybackSignal.metrics.paymentsCount).toBe(expected.paymentCount);
  expect(funnelBody.paybackSignal.metrics.netRevenue).toBeCloseTo(expected.net, 2);

  await expect.poll(async () => readAmount(await metric(page, 'Net cash revenue').textContent())).toBeCloseTo(expected.net, 1);
  await expect.poll(async () => readAmount(await metric(page, 'Spend').textContent())).toBeCloseTo(expected.spend, 1);
  await expect(page.getByText('Synthetic demo data').first()).toBeVisible();
});

test('exports the same payments that the Sales tab shows', async ({ page }) => {
  await signIn(page, owner);
  await page.goto('/app/reports/sales');
  await selectLast30Days(page);
  await expect.poll(async () => readAmount(await salesMetric(page, 'Gross received').textContent())).toBeCloseTo(expected.gross, 1);
  expect(readAmount(await salesMetric(page, 'Refunds').textContent())).toBeCloseTo(expected.refunds, 1);
  expect(readAmount(await salesMetric(page, 'Net received').textContent())).toBeCloseTo(expected.net, 1);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download payments CSV' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe(`adpulse-payments-${expected.startDate}-${expected.endDate}.csv`);
  const rows = readFileSync(await file.path(), 'utf8').split('\n').map((line) => line.split(','));
  const column = (name: string) => rows[0]!.indexOf(name);
  const summary = rows.find((row) => row[0] === 'summary')!;
  const days = rows.filter((row) => row[0] === 'day');
  expect(Number(summary[column('grossReceived')])).toBeCloseTo(expected.gross, 2);
  expect(Number(summary[column('refunds')])).toBeCloseTo(expected.refunds, 2);
  expect(Number(summary[column('netReceived')])).toBeCloseTo(expected.net, 2);
  expect(Number(summary[column('paymentCount')])).toBe(expected.paymentCount);
  expect(days).toHaveLength(30);
  expect(days.reduce((total, row) => total + Number(row[column('netReceived')]), 0)).toBeCloseTo(expected.net, 1);
});

test('keeps the session after a reload and ends it on sign-out', async ({ page }) => {
  await signIn(page, owner);
  const refresh = page.waitForResponse((response) => response.url().endsWith('/api/auth/refresh'));
  await page.reload();
  expect((await refresh).status()).toBe(200);
  await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();

  await page.goto('/app/settings');
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto('/app/insights');
  await expect(page).toHaveURL(/\/login/);
});

test('shows the stored insights again after a reload while the data is unchanged', async ({ page }) => {
  const nextInsights = async () => {
    const response = await page.waitForResponse((item) => new URL(item.url()).pathname.endsWith('/ad-pulse/insights'));
    expect(response.status()).toBe(200);
    return response.json();
  };
  const [first] = await Promise.all([nextInsights(), signIn(page, owner)]);
  await expect(page.getByText(/^Calculated /).first()).toBeVisible();
  const [second] = await Promise.all([nextInsights(), page.reload()]);

  expect(first.insights.length).toBeGreaterThan(0);
  expect(second.provenance.generatedAt).toBe(first.provenance.generatedAt);
  expect(second.insights).toEqual(first.insights);
});

test('switches workspaces without showing the other workspace\'s figures', async ({ page }) => {
  await signIn(page, owner);
  await page.goto('/app/reports/sales');
  await selectLast30Days(page);
  await expect.poll(async () => readAmount(await salesMetric(page, 'Net received').textContent())).toBeCloseTo(expected.net, 1);

  const name = `Empty workspace ${Date.now()}`;
  await page.getByRole('button', { name: 'Open account menu' }).click();
  const active = page.getByLabel('Active workspace');
  await active.selectOption({ label: '+ New workspace' });
  await page.getByLabel('New workspace name').fill(name);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('button', { name: 'Open account menu' })).toContainText(name);
  await page.goto('/app/reports/sales');
  await expect(page.getByRole('button', { name: 'Open account menu' })).toContainText(name);
  await expect(page.getByRole('heading', { name: /payments received/i }).first()).toBeVisible();
  await expect(page.getByRole('status').getByText('No payment source is configured.')).toBeVisible();
  await expect(salesMetric(page, 'Net received')).toHaveCount(0);
  const emptyDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download payments CSV' }).click();
  const [columns, emptySummary] = readFileSync(await (await emptyDownload).path(), 'utf8').split('\n').map((line) => line.split(','));
  expect(emptySummary![columns!.indexOf('netReceived')]).toBe('');
  expect(emptySummary![columns!.indexOf('availability')]).toBe('no_source');

  await page.getByRole('button', { name: 'Open account menu' }).click();
  await page.getByLabel('Active workspace').selectOption(expected.workspaceId);
  await expect(page.getByRole('button', { name: 'Open account menu' })).toContainText(expected.workspaceName);
  await page.goto('/app/reports/sales');
  await selectLast30Days(page);
  await expect.poll(async () => readAmount(await salesMetric(page, 'Net received').textContent())).toBeCloseTo(expected.net, 1);
});

test('recovers workspace creation after a lost response and retries the failed inventory read', async ({ page }) => {
  await signIn(page, owner);
  const name = `Workspace retry ${Date.now()}`;
  let posts = 0;
  let failedRead = false;
  const keys: string[] = [];
  await page.route(/\/api\/workspaces$/, async (route) => {
    if (route.request().method() === 'POST') {
      posts += 1;
      keys.push(route.request().postDataJSON().creationKey);
      if (posts === 1) {
        expect((await route.fetch()).status()).toBe(201);
        await route.abort();
        return;
      }
    } else if (posts === 2 && !failedRead) {
      failedRead = true;
      await route.fulfill({ status: 422, json: { error: 'Injected inventory failure' } });
      return;
    }
    await route.continue();
  });
  const accountMenu = page.getByRole('button', { name: 'Open account menu' });
  await accountMenu.click();
  await page.getByLabel('Active workspace').selectOption({ label: '+ New workspace' });
  await page.getByLabel('New workspace name').fill(name);
  const create = page.getByRole('button', { name: 'Create workspace' });
  await create.click();
  await expect(create).toBeEnabled();
  await create.click();
  await expect(accountMenu).toContainText(name);
  const retry = page.getByRole('button', { name: 'Retry workspace list' });
  if (await accountMenu.getAttribute('aria-expanded') === 'false') await accountMenu.click();
  await retry.click();
  await expect(page.getByLabel('Active workspace').locator('option').filter({ hasText: name })).toHaveCount(1);
  expect(posts).toBe(2);
  expect(new Set(keys).size).toBe(1);
});

test('retries person detail and clears it when a search has no matches', async ({ page }) => {
  await signIn(page, owner);
  await page.goto('/app/audience');
  let detailCalls = 0;
  await page.route(/\/api\/audience\/people\/[^/?]+$/, async (route) => {
    detailCalls += 1;
    if (detailCalls === 1) {
      await route.fulfill({ status: 422, json: { error: 'Injected person detail failure' } });
      return;
    }
    await route.continue();
  });
  await page.getByRole('button', { name: 'People', exact: true }).click();
  await page.locator('.integration-account-row').first().getByRole('button').first().click();
  await expect(page.getByText('Injected person detail failure')).toBeVisible();
  await page.getByRole('button', { name: 'Retry person detail' }).click();
  await expect(page.getByRole('link', { name: 'Open full profile' })).toBeVisible();
  await expect(page.getByText('Injected person detail failure')).toHaveCount(0);
  const search = page.getByRole('textbox', { name: 'Search people' });
  await search.fill('不存在 - no matching person');
  await search.press('Enter');
  await expect(page.getByText('No people found.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open full profile' })).toHaveCount(0);
  expect(detailCalls).toBe(2);
});

test('refuses another account\'s workspace and has no billing', async ({ page }) => {
  await signIn(page, guest);
  await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Billing' })).toHaveCount(0);

  const session = await page.request.post('/api/auth/login', { data: { email: guest, password: accounts.get(guest) } });
  const body = await session.json();
  expect(body.access).toEqual(expect.any(String));
  const headers = { Authorization: `Bearer ${body.access}`, 'X-Ad-Pulse-Workspace-Id': expected.workspaceId };
  const range = `startDate=${expected.startDate}&endDate=${expected.endDate}`;
  for (const path of [`/api/ad-pulse/reporting/payments?${range}`, `/api/ad-pulse/reporting/payments/export.csv?${range}`]) {
    expect((await page.request.get(path, { headers })).status(), path).toBe(403);
  }
  for (const path of ['/api/subscriptions/plans', '/api/payments/payment-methods']) {
    expect((await page.request.get(path, { headers })).status(), path).toBe(404);
  }
});

const paths = ['insights', 'audience', 'conversations', 'pages', 'integrations', 'settings',
  ...['general', 'business', 'ads', 'audience', 'sales', 'reports'].map((tab) => `reports/${tab}`)];

test('opens every page without errors or outside requests', async ({ page }) => {
  await signIn(page, owner);
  for (const path of paths) {
    await page.goto(`/app/${path}`);
    await expect(page.getByRole('heading').first(), path).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(page.getByText(/something went wrong|request failed/i), path).toHaveCount(0);
  }
});

test('never scrolls sideways on a phone', async ({ page }) => {
  await signIn(page, owner);
  for (const path of paths) {
    await page.goto(`/app/${path}`);
    await expect(page.getByRole('heading').first(), path).toBeVisible();
    await page.waitForLoadState('networkidle');
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${path} at ${width}`).toBeLessThanOrEqual(width);
    }
  }
});

test('fits a phone screen while a Smart Page is open', async ({ page }) => {
  await signIn(page, owner);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/app/pages');
  await page.getByRole('button', { name: 'Use template' }).first().click();
  await expect(page.getByRole('button', { name: 'Archive', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  // The header must leave most of the first screen to the page.
  expect((await page.locator('header').first().boundingBox())!.height).toBeLessThan(200);

  // An incomplete template stays a draft on a phone.
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
});

test('previews authored Smart Page copy and confirms taking the publication offline', async ({ page, context }) => {
  await signIn(page, owner);
  await page.goto('/app/pages');
  const template = page.locator('article').filter({ has: page.getByText('Product launch', { exact: true }) });
  await template.getByRole('button', { name: 'Use template' }).click();
  const heading = 'Build your first campaign';
  const launch = page.getByRole('button', { name: /See launch offer.*external_url/ });
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue('');
  await expect(page.getByText('Name your product and the problem it solves.')).toHaveCount(0);
  await launch.click();
  await page.getByLabel('Destination URL').fill('https://offers.adpulse.test/launch');
  await page.getByRole('button', { name: /Launch updates.*custom_redirect/ }).click();
  await page.getByLabel('Destination URL').fill('https://offers.adpulse.test/updates');

  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Hero title is required');
  await page.getByRole('button', { name: /1\. Headline/ }).click();
  await page.getByLabel('Title', { exact: true }).fill(heading);
  await expect(page.getByRole('heading', { name: heading })).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText(/All recorded history through/)).toBeVisible();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByLabel('Page status')).toHaveValue('published');

  const url = await page.getByRole('link', { name: 'Open public page' }).getAttribute('href');
  expect(url).toBeTruthy();
  const publicPage = await context.newPage();
  expect((await publicPage.goto(url!))?.status()).toBe(200);
  const alias = new URL(url!, page.url());
  alias.pathname = alias.pathname.replace(/^\/p\//, '/s/');
  expect((await context.request.get(alias.href)).status()).toBe(200);
  await expect(publicPage.getByRole('heading', { name: heading })).toBeVisible();
  const archive = page.getByRole('button', { name: 'Archive', exact: true });
  const confirmation = page.waitForEvent('dialog').then(async (dialog) => {
    const message = dialog.message();
    await dialog.dismiss();
    return message;
  });
  await archive.click();
  expect(await confirmation).toMatch(/Archive.*Product launch.*public landing page will go offline/);
  await expect(page.getByLabel('Page status')).toHaveValue('published');
  await publicPage.reload();
  await expect(publicPage.getByRole('heading', { name: heading })).toBeVisible();

  page.once('dialog', (dialog) => dialog.accept());
  const archived = page.waitForResponse((response) =>
    response.request().method() === 'DELETE' && /\/smart-pages\/[^/]+$/.test(new URL(response.url()).pathname));
  await archive.click();
  expect((await archived).status()).toBe(200);
  const unavailable = publicPage.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/render'));
  expect((await publicPage.reload())?.status()).toBe(404);
  expect((await unavailable).status()).toBe(404);
  expect((await context.request.get(alias.href)).status()).toBe(404);
  expect((await context.request.get('/p/nonexistent-demo-fixture')).status()).toBe(404);
  await publicPage.close();
});

test('keeps the cards of Business memory apart', async ({ page }) => {
  await signIn(page, owner);
  await page.getByRole('link', { name: 'Business memory' }).click();
  await expect(page.locator('.insight-card').first()).toBeVisible();
  for (const width of [1440, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    const overflowing = await page.locator('.insight-card').evaluateAll((cards) => cards.flatMap((card) => {
      const box = card.getBoundingClientRect();
      return [...card.querySelectorAll('*')].filter((element) => {
        const inner = element.getBoundingClientRect();
        return inner.width > 0 && (inner.left < box.left - 1 || inner.right > box.right + 1);
      }).map((element) => element.textContent);
    }));
    expect(overflowing, `at ${width}`).toEqual([]);
  }
});

test('paints every node of the flow chart where the layout puts it', async ({ page }) => {
  await signIn(page, owner);
  await page.goto(`/app/reports/ads?startDate=${expected.startDate}&endDate=${expected.endDate}`);
  const nodes = page.locator('.adpulse-flow-node');
  await expect(nodes.first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  // WebKit reports the right boxes and paints elsewhere, but only when a part of a node has its own layer.
  const layered = await nodes.evaluateAll((items) => items.flatMap((item) => [item, ...item.querySelectorAll('*')]).filter((element) => {
    const style = getComputedStyle(element);
    return style.position !== 'static' || style.transform !== 'none' || style.filter !== 'none' || style.opacity !== '1';
  }).map((element) => element.outerHTML.slice(0, 80)));
  expect(layered).toEqual([]);
  // So look at the picture: every box holds the white letters of its label.
  await page.mouse.move(0, 0);
  const picture = (await page.locator('.adpulse-flow-svg').screenshot()).toString('base64');
  const labels = await page.evaluate(async (data) => {
    const image = Object.assign(new Image(), { src: `data:image/png;base64,${data}` });
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const chart = document.querySelector('.adpulse-flow-svg')!.getBoundingClientRect();
    return [...document.querySelectorAll('.adpulse-flow-node')].map((node) => {
      const box = node.getBoundingClientRect();
      const { data: values } = context.getImageData(box.x - chart.x, box.y - chart.y, box.width, box.height);
      let whitePixels = 0;
      for (let index = 0; index < values.length; index += 4) if (Math.min(values[index]!, values[index + 1]!, values[index + 2]!) > 225) whitePixels += 1;
      return { name: node.getAttribute('aria-label'), whitePixels };
    });
  }, picture);
  expect(labels.length).toBeGreaterThan(10);
  expect(labels.filter(({ whitePixels }) => whitePixels < 200)).toEqual([]);
});

test('credits the same revenue with every attribution model', async ({ page }) => {
  await signIn(page, owner);
  await page.goto('/app/reports/general');
  await selectLast30Days(page);
  const seen = new Set<number>();
  for (const model of ['last_click', 'last_touch', 'first_touch', 'linear', 'community_aware']) {
    const answer = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/reports/trend')
      && (response.request().postDataJSON()?.attributionModel ?? 'last_click') === model
      && response.request().postDataJSON()?.startDate === expected.startDate);
    // The first answer arrived before this test listened, so choose the model again.
    if (model === 'last_click') await page.getByLabel(/attribution model/i).selectOption('linear').then(() => page.getByLabel(/attribution model/i).selectOption(model));
    else await page.getByLabel(/attribution model/i).selectOption(model);
    const body = await (await answer).json();
    expect(body.summary.revenue, model).toBeGreaterThan(0);
    expect(body.summary.revenue + body.attribution.unassigned, model).toBeCloseTo(expected.gross, 1);
    seen.add(body.summary.revenue);
  }
  // Equal results would mean that the demo has nothing to split.
  expect(seen.size).toBeGreaterThan(3);
});

test('shows one new audience figure on every report', async ({ page }) => {
  await signIn(page, owner);
  const read = async (tab: string) => {
    await page.goto(`/app/reports/${tab}?startDate=${expected.startDate}&endDate=${expected.endDate}`);
    // The value is the first number after the label "New audience".
    const value = page.locator('.business-hero-metric-strip article, .audience-metric-pair').filter({ hasText: /^New audience/ }).locator('strong').first();
    await expect(value).toHaveText(/\d/);
    return readAmount(await value.textContent());
  };
  const business = await read('business');
  const audience = await read('audience');
  expect(business).toBeGreaterThan(0);
  expect(audience).toBe(business);
});

test('never shows a failed audience request as zero', async ({ page }) => {
  await signIn(page, owner);
  // A 4xx, because the fixture above treats every 5xx as a defect of the server.
  await page.route('**/reporting/audience-growth-vs-spend*', (route) => route.fulfill({ status: 422, json: { error: 'refused' } }));
  await page.goto(`/app/reports/audience?startDate=${expected.startDate}&endDate=${expected.endDate}`);
  await expect(page.getByText('Audience and spend data could not be loaded')).toBeVisible();
  await expect(page.locator('.audience-metric-pair')).toHaveCount(0);
});

test('answers a wrong password and an empty form in plain words', async ({ page }) => {
  await page.goto('/login');
  await expect(page).toHaveTitle('Sign in · AdPulse');
  await page.getByLabel('Email').fill(owner);
  await page.getByLabel('Password').fill('not-the-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('alert')).not.toContainText(/"|allowed types|undefined/);
  await expect(page).toHaveURL(/\/login/);
});

test('fits a phone screen and works from the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/login');
  await page.getByLabel('Email').fill(owner);
  await page.keyboard.press('Tab');
  await page.keyboard.type(accounts.get(owner)!);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/app\/insights/);
  await page.goto('/app/reports/general');
  await expect(metric(page, 'Net cash revenue')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

for (const mode of ['with browser locks', 'without browser locks'] as const) {
  test(`keeps five tabs signed in when they refresh the session together, ${mode}`, async ({ page, context }) => {
    if (mode === 'without browser locks') {
      // Older browsers and plain-HTTP addresses have no lock manager. Then the server alone decides.
      await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'locks', { value: undefined }));
    }
    await signIn(page, owner);
    const sessionCookie = async () => (await context.cookies()).find(({ name }) => name === 'adpulse_refresh_token')?.value;
    const tabs = [page, ...await Promise.all(Array.from({ length: 4 }, () => context.newPage()))];
    const answers: number[] = [];
    context.on('response', (response) => {
      if (new URL(response.url()).pathname === '/api/auth/refresh') answers.push(response.status());
    });

    for (let round = 0; round < 3; round += 1) {
      const before = await sessionCookie();
      answers.length = 0;
      // A reload drops the access token from memory, so every tab needs the one shared cookie at the same moment.
      await Promise.all(tabs.map((tab) => tab.goto('/app/settings')));
      await Promise.all(tabs.map((tab) => expect(tab.getByRole('heading', { name: 'Danger zone' })).toBeVisible()));
      for (const tab of tabs) expect(new URL(tab.url()).pathname).toBe('/app/settings');
      expect(answers.filter((status) => status === 200)).toHaveLength(5);
      expect(answers.filter((status) => ![200, 409].includes(status))).toEqual([]);
      if (mode === 'with browser locks') expect(answers).toEqual([200, 200, 200, 200, 200]);
      expect(await sessionCookie()).not.toBe(before);
    }
  });
}

test('deletes a workspace after its name is typed, and leaves the other one', async ({ page }) => {
  await signIn(page, owner);
  const token = await page.evaluate(async () => (await (await fetch('/api/auth/refresh', { method: 'POST' })).json()).access as string);
  const created = await page.request.post('/api/workspaces', { headers: { Authorization: `Bearer ${token}` }, data: { name: 'Throwaway' } });
  expect(created.status()).toBe(201);
  const { id } = await created.json() as { id: string };
  await page.evaluate((workspaceId) => {
    Object.keys(localStorage).filter((key) => key.startsWith('ad-pulse-workspace-id')).forEach((key) => localStorage.setItem(key, workspaceId));
  }, id);
  await page.goto('/app/settings');
  const button = page.getByRole('button', { name: 'Delete workspace' });
  await expect(button).toBeDisabled();
  await page.getByLabel('Type the workspace name to confirm').fill('Throwaway');
  await page.getByLabel(/Password for workspace deletion/).fill(accounts.get(owner)!);
  await button.click();

  await expect.poll(async () => {
    const response = await page.request.get('/api/workspaces', { headers: { Authorization: `Bearer ${token}` } });
    return (await response.json() as { workspaces: Array<{ id: string }> }).workspaces.map((workspace) => workspace.id);
  }).toEqual(expect.not.arrayContaining([id]));
  await page.goto('/app/insights');
  await expect(page.getByText(expected.workspaceName).first()).toBeVisible();
});

test('reopens and downloads the saved report in its original currency after a profile change', async ({ page }) => {
  const request = page.waitForRequest((item) => new URL(item.url()).pathname === '/api/ad-pulse/reports/config'
    || new URL(item.url()).pathname === '/api/ad-pulse/insights');
  await signIn(page, owner);
  const credentials = await (await request).allHeaders();
  const response = await page.request.post('/api/ad-pulse/reports/preview', {
    headers: { authorization: credentials.authorization!, 'x-ad-pulse-workspace-id': expected.workspaceId },
    data: { startDate: expected.startDate, endDate: expected.endDate, includeComparison: false },
  });
  expect(response.status()).toBe(200);
  const original = await response.json();
  expect(original.currency).toBe('USD');
  expect(original.summary.spend).toBeCloseTo(expected.spend, 5);
  const formatted = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'USD' }).format(expected.spend);

  try {
    await setCurrency(page, 'EUR');
    await page.goto(`/app/reports/reports?runId=${original.runId}`);
    const table = page.locator('.saved-runs-table');
    const runsControl = page.getByRole('button', { name: /(?:expand|collapse) recent runs/i });
    await expect(runsControl).toBeVisible();
    if (await runsControl.getAttribute('aria-expanded') === 'false') await runsControl.click();
    const saved = table.getByRole('row').filter({ hasText: formatted }).first();
    await expect(saved).toBeVisible();
    await saved.getByRole('button', { name: 'View details' }).click();
    const deliveryControl = page.getByRole('button', { name: /(?:expand|collapse) delivery preview/i });
    if (await deliveryControl.getAttribute('aria-expanded') === 'false') await deliveryControl.click();
    await expect(page.getByText(`Saved spend ${formatted}`, { exact: false })).toBeVisible();
    const download = page.waitForEvent('download');
    await saved.getByRole('button', { name: 'Export CSV' }).click();
    const csv = readFileSync(await (await download).path(), 'utf8');
    const [header, ...rows] = csv.split('\n');
    const campaignRows = rows.filter((row) => row.includes(',campaign,'));
    expect(header).toContain('currency');
    expect(campaignRows.length).toBeGreaterThan(0);
    expect(campaignRows.every((row) => row.includes(',USD,'))).toBe(true);
    const column = header!.split(',').indexOf('spend');
    const spend = campaignRows.reduce((total, row) => {
      const cells = row.match(/("([^"]|"")*"|[^,]*)(,|$)/g)?.map((cell) => cell.replace(/,$/, ''));
      return total + Number(cells?.[column]);
    }, 0);
    expect(spend).toBeCloseTo(expected.spend, 5);
    expect(csv).toContain(',cash,');
    expect(csv).toContain(`,${expected.net},`);
  } finally {
    await setCurrency(page, 'USD');
  }
});

// The rates come from scripts/verification/exchange-rates.mjs. Each weekday has its own, and a weekend has the one of the
// Friday before, so a total that used one rate, no rate or the rate of the wrong day is far away from the expected one.
test('converts with the rate of each day, and says what is missing instead of guessing', async ({ page }) => {
  test.slow();
  const { rateFor } = await import(pathToFileURL(join(__dirname, '../scripts/verification/exchange-rates.mjs')).href) as { rateFor: (day: string, base: string, quote: string) => number };
  const weekends = expected.days.filter(({ date, gross, spend }) => [0, 6].includes(new Date(date).getUTCDay()) && gross > 0 && spend > 0);
  expect(weekends.length).toBeGreaterThan(0);
  const inEuro = (amount: (day: typeof expected.days[number]) => number) => expected.days.reduce((total, day) => total + amount(day) * rateFor(day.date, 'USD', 'EUR'), 0);

  await signIn(page, owner);
  const loadFunnel = async (currency: string) => {
    await setCurrency(page, currency);
    const answer = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname.endsWith('/dashboard/core-funnel') && url.searchParams.get('startDate') === expected.startDate;
    });
    await page.goto(`/app/reports/general?startDate=${expected.startDate}&endDate=${expected.endDate}`);
    const response = await answer;
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body.currency).toBe(currency);
    return body;
  };
  try {
    const { metrics } = (await loadFunnel('EUR')).paybackSignal;
    expect(metrics.totalSpend).toBeCloseTo(inEuro(({ spend }) => spend), 2);
    expect(metrics.netRevenue).toBeCloseTo(inEuro(({ gross, refunds }) => gross - refunds), 2);
    expect(metrics.paymentsCount).toBe(expected.paymentCount);
    await expect.poll(async () => readAmount(await metric(page, 'Net cash revenue').textContent())).toBeCloseTo(inEuro(({ gross, refunds }) => gross - refunds), 1);

    // The source does not quote the first one, and is down for the second one.
    for (const currency of ['ISK', 'CHF']) {
      const missing = await loadFunnel(currency);
      expect(missing.paybackSignal.metrics).toMatchObject({ totalSpend: null, netRevenue: null, paymentsCount: null, paybackRatio: null });
      const warning = missing.warnings.find(({ code }: { code: string }) => code === 'missing_fx_rate');
      expect(warning?.message).toContain(`USD/${currency}`);
      await expect(page.getByText(`exchange rates were unavailable for USD/${currency}`, { exact: false }).first()).toBeVisible();
      expect(await metric(page, 'Net cash revenue').textContent()).not.toMatch(/\d/);
    }
  } finally {
    await setCurrency(page, 'USD');
  }
});
