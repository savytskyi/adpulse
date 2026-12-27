import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// Use a disposable installation that allows example.com and offers.adpulse.test as CTA destinations.
const accountFile = process.env.ADPULSE_SMART_PAGES_ACCOUNT_FILE;
test.skip(!accountFile, 'Requires a disposable installation and a local test account');

const title = (page: Page) => page.getByLabel('Title', { exact: true });
const action = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const unsaved = (page: Page) => page.getByRole('dialog', { name: 'Unsaved changes' });
const preview = (page: Page) => page.getByRole('region', { name: 'Local preview' });
const publicLink = (page: Page) => page.getByRole('link', { name: 'Open public page' });

function pageInRail(page: Page, name: string) {
  return page.locator('.smart-link-pages__list-item').filter({ has: page.getByText(name, { exact: true }) });
}

async function newDraft(page: Page) {
  const created = page.waitForResponse((response) =>
    response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/ad-pulse/smart-pages');
  await page.locator('article').filter({ has: page.getByText('Product launch', { exact: true }) })
    .getByRole('button', { name: 'Use template' }).click();
  const response = await created;
  expect(response.status()).toBe(201);
  return response.json() as Promise<{ id: string; slug: string; revision: number }>;
}

async function save(page: Page) {
  const response = page.waitForResponse((result) =>
    result.request().method() === 'PUT' && /\/smart-pages\/[^/]+$/.test(new URL(result.url()).pathname));
  await action(page, 'Save').click();
  expect((await response).status()).toBe(200);
  await expect(page.getByText('Unsaved changes', { exact: true })).toHaveCount(0);
}

test.beforeEach(async ({ page }) => {
  const account = readFileSync(accountFile!, 'utf8').match(/^Account: (\S+)\nPassword: (\S+)$/m);
  expect(account).not.toBeNull();
  await page.goto('/login');
  await page.getByLabel('Email').fill(account![1]);
  await page.getByLabel('Password').fill(account![2]);
  await action(page, 'Sign in').click();
  await expect(page).toHaveURL(/\/app\/insights$/);
  await page.getByRole('link', { name: 'Pages', exact: true }).click();
});

test('exposes only the saved public URL and previews drafts and archived pages locally', async ({ page, context }, info) => {
  const draft = await newDraft(page);
  const draftPath = `/p/${draft.slug}`;
  await expect(preview(page)).toBeVisible();
  await expect(publicLink(page)).toHaveCount(0);
  expect((await context.request.get(draftPath)).status()).toBe(404);

  await page.getByLabel('Page status').selectOption('published');
  await action(page, 'Publish').click();
  await expect(page.getByRole('alert')).toContainText('Hero title is required');
  await expect(publicLink(page)).toHaveCount(0);
  expect((await context.request.get(draftPath)).status()).toBe(404);

  const headline = `Launch preview ${info.project.name}`;
  await title(page).fill(headline);
  await expect(preview(page).getByRole('heading', { name: headline })).toBeVisible();
  await page.getByRole('button', { name: /See launch offer.*external_url/ }).click();
  await page.getByLabel('Destination URL').fill('https://offers.adpulse.test/launch');
  await page.getByRole('button', { name: /Launch updates.*custom_redirect/ }).click();
  await page.getByLabel('Destination URL').fill('https://offers.adpulse.test/updates');

  await action(page, 'Publish').click();
  await expect(publicLink(page)).toHaveAttribute('href', new RegExp(`/p/${draft.slug}$`));
  const savedUrl = (await publicLink(page).getAttribute('href'))!;
  const publicPage = await context.newPage();
  expect((await publicPage.goto(savedUrl))?.status()).toBe(200);
  await expect(publicPage.getByRole('heading', { name: headline })).toBeVisible();

  await page.getByLabel('Slug').fill(`unsaved-${info.project.name}`);
  await page.getByLabel('Page status').selectOption('draft');
  await expect(publicLink(page)).toHaveAttribute('href', savedUrl);
  await action(page, 'Archive').click();
  const archived = page.waitForResponse((response) =>
    response.request().method() === 'DELETE' && response.url().endsWith(`/smart-pages/${draft.id}`));
  await unsaved(page).getByRole('button', { name: 'Discard edits and archive' }).click();
  expect((await archived).status()).toBe(200);
  expect((await publicPage.reload())?.status()).toBe(404);
  await pageInRail(page, 'Product launch').filter({ has: page.getByText(`/${draft.slug}`, { exact: true }) }).click();
  await expect(page.getByLabel('Page status')).toHaveValue('archived');
  await expect(publicLink(page)).toHaveCount(0);
  await expect(preview(page).getByRole('heading', { name: headline })).toBeVisible();
});

test('guards page changes, history and reload, and gives distinct duplicate choices', async ({ page }, info) => {
  const source = `Source ${info.project.name}`;
  const other = `Other ${info.project.name}`;
  const copy = `${source} copy`;
  await newDraft(page);
  await page.getByLabel('Page name').fill(other);
  await save(page);
  await newDraft(page);
  await page.getByLabel('Page name').fill(source);
  await title(page).fill('Saved headline');
  await save(page);
  await title(page).fill('Unsaved headline Δ');

  await pageInRail(page, other).click();
  await unsaved(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(title(page)).toHaveValue('Unsaved headline Δ');
  await page.getByRole('link', { name: 'Insights', exact: true }).click();
  await expect(unsaved(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/app\/pages$/);
  await expect(title(page)).toHaveValue('Unsaved headline Δ');

  const reload = page.waitForEvent('dialog').then(async (dialog) => {
    expect(dialog.type()).toBe('beforeunload');
    await dialog.dismiss();
  });
  await page.evaluate(() => { window.setTimeout(() => window.location.reload(), 0); });
  await reload;
  await expect(title(page)).toHaveValue('Unsaved headline Δ');

  await action(page, 'Duplicate').click();
  await unsaved(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(title(page)).toHaveValue('Unsaved headline Δ');
  await expect(pageInRail(page, copy)).toHaveCount(0);
  await action(page, 'Duplicate').click();
  await unsaved(page).getByRole('button', { name: 'Discard edits and duplicate saved version' }).click();
  await expect(page.getByLabel('Page name')).toHaveValue(copy);
  await expect(title(page)).toHaveValue('Saved headline');

  await pageInRail(page, source).click();
  await title(page).fill('Save before copying');
  const secondCopy = page.waitForResponse((response) => response.url().endsWith('/duplicate'));
  await action(page, 'Duplicate').click();
  await unsaved(page).getByRole('button', { name: 'Save and duplicate' }).click();
  expect((await secondCopy).status()).toBe(201);
  await expect(page.getByLabel('Page name')).toHaveValue(copy);
  await expect(title(page)).toHaveValue('Save before copying');
  await pageInRail(page, source).click();
  await expect(title(page)).toHaveValue('Save before copying');

  await title(page).fill('Save before switching pages');
  await pageInRail(page, other).click();
  await unsaved(page).getByRole('button', { name: 'Save and continue' }).click();
  await expect(page.getByLabel('Page name')).toHaveValue(other);
  await pageInRail(page, source).click();
  await expect(title(page)).toHaveValue('Save before switching pages');

  await title(page).fill('Discard before going back');
  await page.evaluate(() => window.history.back());
  await expect(unsaved(page)).toBeVisible();
  await unsaved(page).getByRole('button', { name: 'Discard changes' }).click();
  await expect(page).toHaveURL(/\/app\/insights$/);
  await page.getByRole('link', { name: 'Pages', exact: true }).click();
  await pageInRail(page, source).click();
  await expect(title(page)).toHaveValue('Save before switching pages');
});

test('preserves edits when a save fails and when another editor wins the revision', async ({ page, context }, info) => {
  const name = `Contested ${info.project.name}`;
  const draft = await newDraft(page);
  await page.getByLabel('Page name').fill(name);
  await title(page).fill('First revision');
  await save(page);

  await title(page).fill('Retry this draft');
  await page.route(`**/smart-pages/${draft.id}`, async (route) => {
    if (route.request().method() === 'PUT') {
      await route.fulfill({ status: 503, json: { error: 'Temporary save failure' } });
    } else await route.continue();
  });
  await page.getByRole('link', { name: 'Insights', exact: true }).click();
  await unsaved(page).getByRole('button', { name: 'Save and continue' }).click();
  await expect(unsaved(page).getByRole('alert')).toContainText('Temporary save failure');
  await expect(page).toHaveURL(/\/app\/pages$/);
  await unsaved(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(title(page)).toHaveValue('Retry this draft');
  await page.unroute(`**/smart-pages/${draft.id}`);
  await page.getByRole('link', { name: 'Insights', exact: true }).click();
  await unsaved(page).getByRole('button', { name: 'Save and continue' }).click();
  await expect(page).toHaveURL(/\/app\/insights$/);
  await page.getByRole('link', { name: 'Pages', exact: true }).click();
  await pageInRail(page, name).click();
  await expect(title(page)).toHaveValue('Retry this draft');

  const secondEditor = await context.newPage();
  await secondEditor.goto('/app/pages');
  await pageInRail(secondEditor, name).click();
  await title(secondEditor).fill('Newer saved revision');
  await save(secondEditor);

  await title(page).fill('Stale unsaved edits');
  await action(page, 'Duplicate').click();
  await unsaved(page).getByRole('button', { name: 'Save and duplicate' }).click();
  await expect(unsaved(page).getByRole('alert')).toContainText(/changed|revision/i);
  await unsaved(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(title(page)).toHaveValue('Stale unsaved edits');
  await expect(pageInRail(page, `${name} copy`)).toHaveCount(0);
  await expect(title(secondEditor)).toHaveValue('Newer saved revision');
});

test('keeps unsaved edits tied to the original workspace when switching', async ({ page }, info) => {
  const client = `Client ${info.project.name}`;
  const name = `Workspace source ${info.project.name}`;
  await action(page, 'Open account menu').click();
  const workspace = page.getByLabel('Active workspace');
  await expect(workspace).not.toHaveValue('');
  const original = await workspace.inputValue();
  await workspace.selectOption({ label: '+ New workspace' });
  await page.getByLabel('New workspace name').fill(client);
  await action(page, 'Create workspace').click();
  await expect(workspace.locator('option:checked')).toHaveText(client);
  const clientId = await workspace.inputValue();
  await workspace.selectOption(original);
  await expect(workspace).toHaveValue(original);
  await action(page, 'Close account menu').click();

  await newDraft(page);
  await page.getByLabel('Page name').fill(name);
  await save(page);
  await title(page).fill('Unsaved in the original workspace');

  await action(page, 'Open account menu').click();
  await workspace.selectOption(clientId);
  await page.keyboard.press('Escape');
  await expect(unsaved(page)).toHaveCount(0);
  await expect(title(page)).toHaveValue('Unsaved in the original workspace');
  await expect(workspace).toHaveValue(original);
  await workspace.selectOption(clientId);
  await unsaved(page).getByRole('button', { name: 'Save and continue' }).click();
  await action(page, 'Open account menu').click();
  await expect(workspace).toHaveValue(clientId);
  await expect(pageInRail(page, name)).toHaveCount(0);
  await workspace.selectOption(original);
  await expect(workspace).toHaveValue(original);
  await action(page, 'Close account menu').click();
  await pageInRail(page, name).click();
  await expect(title(page)).toHaveValue('Unsaved in the original workspace');
});
