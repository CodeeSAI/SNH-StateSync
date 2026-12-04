import { chromium, expect, test } from '@playwright/test';
import { join } from 'node:path';

test('a fresh device restores the selected check, filter, and relative scroll position', async ({ browser, page }) => {
  await page.setViewportSize({ width: 390, height: 510 });
  const tablet = await browser.newContext({ viewport: { width: 460, height: 620 }, hasTouch: true });
  try {
    await page.goto('/');
    await page.getByRole('button', { name: 'Start a sample review' }).click();
    await page.getByRole('button', { name: 'Next check' }).click();
    await page.getByRole('radio', { name: 'Needs fixing', exact: true }).check();
    await page.getByLabel('Filter checks').selectOption('Failed');
    await page.getByRole('button', { name: 'Use another device' }).click();
    const link = await page.getByLabel('Private link').inputValue();
    await page.getByRole('button', { name: 'Use another device' }).click();

    const saved = page.waitForResponse(response => {
      const request = response.request();
      if (request.method() !== 'PUT' || !response.ok() || !new URL(request.url()).pathname.startsWith('/api/workspaces/')) return false;
      return Math.abs(Number(request.postDataJSON().snapshot.viewport) - 650) <= 10;
    }, { timeout: 15000 });
    await page.evaluate(() => window.scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * 0.65));
    await saved;
    await expect(page.getByRole('status')).toHaveText('Saved online');

    const other = await tablet.newPage();
    await other.goto(link);
    await expect(other.getByRole('heading', { name: 'Place a test order', exact: true })).toBeVisible();
    await expect(other.getByLabel('Filter checks')).toHaveValue('Failed');
    await expect(other.getByRole('radio', { name: 'Needs fixing', exact: true })).toBeChecked();
    await expect.poll(() => other.evaluate(() => Math.abs(100 * scrollY / (document.documentElement.scrollHeight - innerHeight) - 65)))
      .toBeLessThanOrEqual(2);

    await other.goto('/');
    const newer = page.waitForResponse(response => response.request().method() === 'PUT' && response.ok()
      && Math.abs(Number(response.request().postDataJSON().snapshot?.viewport) - 300) <= 10, { timeout: 15000 });
    await page.evaluate(() => window.scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * 0.30));
    await newer;
    await other.goto(link);
    await expect.poll(() => other.evaluate(() => Math.abs(100 * scrollY / (document.documentElement.scrollHeight - innerHeight) - 30)))
      .toBeLessThanOrEqual(2);
  } finally {
    await tablet.close();
  }
});

test('the unsynced draft survives a full browser close and an offline restart', async ({ baseURL, launchOptions }, testInfo) => {
  test.setTimeout(120000);
  const directory = join(testInfo.project.outputDir, `profile-${testInfo.workerIndex}`);
  const options = { ...launchOptions, viewport: { width: 768, height: 640 } };
  let address: string;
  const first = await chromium.launchPersistentContext(directory, options);
  try {
    const page = first.pages()[0];
    await page.goto(baseURL!);
    await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated',
      undefined, { timeout: 25000 });
    if (!await page.evaluate(() => Boolean(navigator.serviceWorker.controller))) await page.reload();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await page.getByRole('button', { name: 'Start a sample review' }).click();
    await expect(page.getByRole('status')).toHaveText('Saved online');
    await first.setOffline(true);
    await page.getByRole('button', { name: 'Next check' }).click();
    await page.getByRole('textbox', { name: /What did you notice/ }).fill('This note never reached the server.');
    await expect(page.getByRole('status')).toHaveText('Saved on this device');
    address = page.url();
  } finally {
    await first.close();
  }

  const second = await chromium.launchPersistentContext(directory, { ...options, offline: true });
  try {
    const page = second.pages()[0];
    await page.goto(address);
    await expect(page.getByRole('heading', { name: 'Place a test order', exact: true })).toBeVisible();
    await expect(page.getByRole('textbox', { name: /What did you notice/ })).toHaveValue('This note never reached the server.');
    await expect(page.getByRole('status')).toHaveText('Saved on this device');
    const cachedPaths = await page.evaluate(async () => Promise.all((await caches.keys()).map(async name => {
      const entries = await (await caches.open(name)).keys();
      return entries.map(entry => new URL(entry.url).pathname);
    })));
    expect(cachedPaths.flat()).toContain('/');
    expect(cachedPaths.flat().some(path => /^\/(api|review|view)\//.test(path))).toBe(false);
    await second.setOffline(false);
    await expect(page.getByRole('status')).toHaveText('Saved online');
  } finally {
    await second.close();
  }
});

test('another device restores exact editing context, a draft decision, estimate, and view-only access', async ({ browser, baseURL }) => {
  const laptop = await browser.newContext();
  const tablet = await browser.newContext({ viewport: { width: 768, height: 900 }, hasTouch: true });
  const observer = await browser.newContext();
  try {
    const first = await laptop.newPage();
    const second = await tablet.newPage();
    const guest = await observer.newPage();
    await first.goto(baseURL!);
    await first.getByRole('button', { name: 'Start a sample review' }).click();
    await first.getByRole('button', { name: 'Next check' }).click();
    const note = first.getByRole('textbox', { name: /What did you notice/ });
    await note.fill('Check the payment button again.');
    await note.press('Home');
    for (let i = 0; i < 5; i++) await note.press('Shift+ArrowRight');
    await first.getByText('More', { exact: true }).click();
    await first.getByRole('button', { name: 'Recovery proof' }).click();
    await expect(first.getByText(/selection 0–5/)).toBeVisible();
    await expect(first.getByRole('status')).toHaveText('Saved online');
    await first.getByRole('button', { name: 'Use another device' }).click();
    await second.goto(await first.getByLabel('Private link').inputValue());
    await expect(second.getByRole('heading', { name: 'Place a test order' })).toBeVisible();
    const restoredNote = second.getByRole('textbox', { name: /What did you notice/ });
    await expect(restoredNote).toHaveValue('Check the payment button again.');
    await expect.poll(() => restoredNote.evaluate((node: HTMLTextAreaElement) => [
      node.selectionStart, node.selectionEnd,
    ])).toEqual([0, 5]);
    await second.getByText('More', { exact: true }).click();
    await second.getByRole('button', { name: 'Recovery proof' }).click();
    await expect(second.getByText('Recovered from another device’s online save')).toBeVisible();
    await second.getByRole('button', { name: 'Jump to saved edit' }).click();
    await expect(restoredNote).toBeFocused();

    await first.getByRole('button', { name: 'Finish review' }).click();
    await first.getByText(/Estimated time left:|Estimate time left/).click();
    await first.getByRole('spinbutton', { name: 'Minutes per remaining check' }).fill('12');
    await first.getByRole('radio', { name: 'Fix issues first' }).check();
    await first.getByRole('textbox', { name: /Final note/ }).fill('Wait for the next payment test.');
    await expect(first.getByRole('status')).toHaveText('Saved online');
    await second.getByText('More', { exact: true }).click();
    await second.getByRole('button', { name: 'Check for updates' }).click();
    await expect(second.getByText('Estimated time left: 48 min')).toBeVisible();
    await expect(second.getByText('Decision still in draft')).toBeVisible();
    await expect(second.getByRole('textbox', { name: /Final note/ })).toHaveValue('Wait for the next payment test.');

    await first.getByRole('radio', { name: 'View only', exact: true }).check();
    await expect(first.getByLabel('Private link')).toHaveValue(/\/view\//);
    await guest.goto(await first.getByLabel('Private link').inputValue());
    await expect(guest.getByRole('status')).toHaveText('View only');
    await expect(guest.getByRole('radio', { name: 'Fix issues first' })).toBeDisabled();
    await expect(guest.getByRole('textbox', { name: /Final note/ })).toHaveValue('Wait for the next payment test.');
    await guest.reload();
    await expect(guest.getByRole('status')).toHaveText('View only');

    await first.getByRole('button', { name: 'Record decision' }).click();
    await expect(first.getByRole('status')).toHaveText('Saved online');
    await guest.getByText('More', { exact: true }).click();
    await guest.getByRole('button', { name: 'Check for updates' }).click();
    await expect(guest.getByText('Decision recorded')).toBeVisible();
  } finally {
    await Promise.allSettled([laptop.close(), tablet.close(), observer.close()]);
  }
});

test('the credited editor can replace a view-only link without disturbing their draft', async ({ browser, page }) => {
  const viewer = await browser.newContext();
  try {
    const response = await page.goto('/');
    await expect(page.getByRole('link', { name: 'R SAI GANESH' })).toHaveAttribute('href', 'https://github.com/CodeeSAI');
    if (process.env.RESUMEPOINT_TEST_URL) {
      expect(response?.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(response?.headers()['referrer-policy']).toBe('no-referrer');
    }
    await page.getByRole('button', { name: 'Start a sample review' }).click();
    await page.getByRole('textbox', { name: /What did you notice/ }).fill('Editor work remains available.');
    await expect(page.getByRole('status')).toHaveText('Saved online');
    await page.getByRole('button', { name: 'Use another device' }).click();
    await page.getByRole('radio', { name: 'View only', exact: true }).check();
    await expect(page.getByLabel('Private link')).toHaveValue(/\/view\//);
    const originalLink = await page.getByLabel('Private link').inputValue();
    const viewerPage = await viewer.newPage();
    await viewerPage.goto(originalLink);
    await expect(viewerPage.getByRole('status')).toHaveText('View only');
    await expect(viewerPage.getByRole('textbox', { name: /What did you notice/ })).toHaveValue('Editor work remains available.');

    await page.getByRole('button', { name: 'Replace view-only link' }).click();
    await page.getByRole('button', { name: 'Replace link', exact: true }).click();
    await expect(page.getByText('View-only link replaced.')).toBeVisible();
    const newLink = await page.getByLabel('Private link').inputValue();
    expect(newLink).not.toEqual(originalLink);
    await viewerPage.reload();
    await expect(viewerPage.getByRole('alert')).toHaveText('This view-only link no longer works. Ask for a new link.');
    await expect(viewerPage.getByRole('textbox', { name: /What did you notice/ })).toHaveCount(0);

    await viewerPage.goto(newLink);
    await expect(viewerPage.getByRole('status')).toHaveText('View only');
    await expect(viewerPage.getByRole('textbox', { name: /What did you notice/ })).toHaveValue('Editor work remains available.');
    await expect(page.getByRole('status')).toHaveText('Saved online');
  } finally {
    await viewer.close();
  }
});

test('dark mode follows the system first and survives a phone-sized offline reload', async ({ browser, baseURL }) => {
  const phone = await browser.newContext({ viewport: { width: 320, height: 780 }, colorScheme: 'dark' });
  try {
    const page = await phone.newPage();
    await page.goto(baseURL!);
    const theme = page.getByRole('button', { name: 'Dark mode' });
    await expect(theme).toHaveAttribute('aria-pressed', 'true');
    await theme.click();
    await expect(theme).toHaveAttribute('aria-pressed', 'false');
    await page.getByRole('button', { name: 'Start a sample review' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
    await theme.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await phone.setOffline(true);
    await page.reload();
    await expect(theme).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await phone.close();
  }
});
