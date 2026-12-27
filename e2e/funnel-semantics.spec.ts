import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const accountFile = process.env.ADPULSE_FUNNEL_FIXTURE_ACCOUNT_FILE;
const anchor = process.env.ADPULSE_FUNNEL_FIXTURE_DATE;
test.skip(!accountFile || !anchor, 'Requires the disposable funnel-semantics.sql fixture');

function dateAt(offset: number) {
  return new Date(Date.parse(anchor!) + offset * 86_400_000).toISOString().slice(0, 10);
}

function reportUrl(report: string, offset: number, end = offset) {
  return `/app/reports/${report}?startDate=${dateAt(offset)}&endDate=${dateAt(end)}&audienceCalc=new_audience`;
}

function businessCard(page: Page, heading: string) {
  return page.locator('.business-metric-card').filter({
    has: page.locator('.business-metric-card__label').filter({ hasText: heading }),
  });
}

function audienceCard(page: Page, heading: string) {
  return page.locator('article').filter({ has: page.getByRole('heading', { name: heading, exact: true }) });
}

function payback(page: Page) {
  return page.locator('section').filter({ has: page.getByRole('heading', { name: 'Audience payback signal', exact: true }) }).last();
}

function flow(page: Page) {
  return page.locator('section').filter({ has: page.getByRole('heading', { name: 'Flow Overview', exact: true }) }).last();
}

function metricPair(section: ReturnType<typeof payback>, label: string) {
  return section.locator('.audience-metric-pair').filter({ has: section.page().getByText(label, { exact: true }) }).locator('strong');
}

test.beforeEach(async ({ page }) => {
  const match = readFileSync(accountFile!, 'utf8').match(/^Account: (\S+)\nPassword: (\S+)$/m);
  expect(match).not.toBeNull();
  await page.goto('/login');
  await page.getByLabel('Email').fill(match![1]);
  await page.getByLabel('Password').fill(match![2]);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/insights/);
});

test('General, Business and Audience use the same acquisitions, losses, cash and EUR cost', async ({ page }) => {
  const request = page.waitForResponse((response) => response.url().includes('/dashboard/core-funnel?')
    && new URL(response.url()).searchParams.get('startDate') === dateAt(0));
  await page.goto(reportUrl('general', 0));
  const result = await (await request).json();
  const spend = result.stages.find((stage: { key: string }) => stage.key === 'spend').value;
  expect(spend).toBeGreaterThan(0);
  expect(result.currency).toBe('EUR');
  expect(result.audienceMovement).toMatchObject({ status: 'exact', newAudience: 10, audienceLoss: 9, netAudienceChange: 1, endingAudience: 101 });
  expect(result.paybackSignal.metrics).toMatchObject({ paymentsCount: 1, netRevenue: -80 });
  const expectedCost = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(spend / 10);
  await expect(metricPair(payback(page), 'Cost per new audience member')).toHaveText(expectedCost);
  await expect(metricPair(payback(page), 'Acquisitions')).toHaveText('10');
  await expect(metricPair(payback(page), 'Losses')).toHaveText('9');
  await expect(metricPair(payback(page), 'Net audience change')).toHaveText('+1');
  await expect(metricPair(payback(page), 'Leakage (losses / acquisitions)')).toHaveText('90%');
  await expect(metricPair(payback(page), 'Churn (losses / opening audience)')).toHaveText('9%');
  await expect(metricPair(payback(page), 'Payments')).toHaveText('1');
  await expect(page.getByText('ARPU', { exact: true })).toHaveCount(0);

  await page.getByRole('navigation', { name: 'Report sections' }).getByRole('link', { name: 'Business', exact: true }).click();
  await expect(businessCard(page, 'Cost per new audience member')).toContainText(expectedCost);
  await expect(businessCard(page, 'Audience Loss')).toContainText('9');
  await expect(businessCard(page, 'Net Received')).toContainText('-€80.00');
  await expect(businessCard(page, 'Net cash per intent signal')).toBeVisible();

  await page.getByRole('navigation', { name: 'Report sections' }).getByRole('link', { name: 'Audience', exact: true }).click();
  await expect(page.locator('.audience-metric-pair').filter({ hasText: 'Ending audience' }).locator('strong')).toHaveText('101');
  await expect(audienceCard(page, 'Cost Per New Audience Member')).toContainText(expectedCost);
  await expect(audienceCard(page, 'Audience Churn and Leakage')).toContainText('9% churn · 90% leakage');
  await expect(audienceCard(page, 'Net Audience Change')).toContainText('+1 net audience change.');
});

test('Ads and Insights retain signed cash on negative, zero and mixed payment paths', async ({ page }) => {
  for (const [offset, amount, description] of [
    [0, '-€80.00', 'Settled refunds exceeded charges'],
    [1, '€0.00', 'Charges and settled refunds net to zero'],
    [2, '-€7.00', 'Only settled refunds were measured'],
    [3, '€40.00', 'Net refunds of €10.00 on negative paths'],
  ] as const) {
    await page.goto(reportUrl('ads', offset));
    await expect(flow(page)).toContainText(`Net cash revenue ${amount}`);
    await expect(flow(page)).toContainText(description);
    await expect(flow(page)).not.toContainText('Connect campaign, channel, and payment sources');
  }
  await page.goto(reportUrl('audience', 2));
  const sources = audienceCard(page, 'Payment sources');
  const stripe = sources.getByRole('row').filter({ hasText: 'Stripe' });
  await expect(stripe.getByRole('cell').nth(2)).toHaveText('0-€7.00');
  await expect(stripe.getByRole('cell').nth(3)).toHaveText('n/a');

  await page.goto(`/app/insights?startDate=${dateAt(0)}&endDate=${dateAt(0)}`);
  await expect(page.getByText('-€80.00', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Payments 1', { exact: true }).first()).toBeVisible();
});

test('observed zero, inferred movement, partial coverage and missing data remain distinct', async ({ page }) => {
  await page.goto(reportUrl('general', 1));
  await expect(metricPair(payback(page), 'Acquisitions')).toHaveText('4');
  await expect(metricPair(payback(page), 'Losses')).toHaveText('4');
  await expect(metricPair(payback(page), 'Net audience change')).toHaveText('0');
  await expect(metricPair(payback(page), 'Payments')).toHaveText('1');
  await expect(page.getByText('Net growth per 100 signals', { exact: true })).toBeVisible();

  await page.goto(reportUrl('audience', 1).replace('new_audience', 'net_growth'));
  const audienceSource = audienceCard(page, 'Audience sources').getByRole('row').filter({ hasText: 'Funnel fixture Instagram' });
  await expect(audienceSource.getByRole('cell').nth(2)).toHaveText('0');
  await expect(audienceSource.getByRole('cell').nth(3)).toHaveText('n/a');

  await page.goto(reportUrl('general', 3));
  await expect(metricPair(payback(page), 'Net audience change')).toHaveText('-3');
  await expect(payback(page)).toContainText('include estimates from net movement');

  await page.goto(reportUrl('general', 3, 4));
  await expect(payback(page)).toContainText('Audience movement coverage is incomplete');
  await expect(metricPair(payback(page), 'Acquisitions')).toHaveText('n/a');
  await expect(page.getByText('Net growth per 100 signals', { exact: true })).toHaveCount(0);

  await page.goto(reportUrl('general', 5));
  await expect(metricPair(payback(page), 'Payments')).toHaveText('n/a');
  await expect(page.getByText('Net cash per intent signal', { exact: true })).toHaveCount(0);
});

test('Sales displays corrected cash and downloads the same revision', async ({ page }) => {
  test.skip(process.env.ADPULSE_CASH_FX_FIXTURE !== 'true', 'Requires the disposable cash-fx-reconciliation.sql fixture');
  const payments = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/reporting/payments')
    && new URL(response.url()).searchParams.get('startDate') === dateAt(9));
  await page.goto(reportUrl('sales', 9));
  const result = await (await payments).json();
  expect(result.summary.exact).toEqual({ grossReceived: '86.018', refunds: '120', netReceived: '-33.982' });
  expect(result.comparisonAvailability.summary.exact.netReceived).toBe('158');
  const metric = (label: string) => page.locator('.sales-summary-metric')
    .filter({ has: page.getByText(label, { exact: true }) }).locator('strong');
  await expect(metric('Gross received')).toHaveText('€86.02');
  await expect(metric('Refunds')).toHaveText('€120');
  await expect(metric('Net received')).toHaveText('-€33.98');

  const exportButton = page.getByRole('button', { name: 'Download payments CSV' });
  const csvResponse = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/reporting/payments/export.csv'));
  const download = page.waitForEvent('download');
  await exportButton.click();
  const csv = await csvResponse;
  expect(new URL(csv.url()).searchParams.get('readRevision')).toBe(result.provenance.readRevision);
  const output = readFileSync((await (await download).path())!, 'utf8');
  expect(output).toContain(',EUR,86.018,120,-33.982,3,1,');
  expect(output).toContain(result.provenance.readRevision);

  await page.route(/\/reporting\/payments\/export\.csv\?/, async (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set('readRevision', '0'.repeat(64));
    await route.continue({ url: url.toString() });
  });
  const conflict = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/reporting/payments/export.csv'));
  await exportButton.click();
  expect((await conflict).status()).toBe(409);
  await expect(page.getByRole('alert')).toContainText('Cash figures changed. Reload Sales and download the updated report.');
  await expect(metric('Net received')).toHaveText('-€33.98');
});
