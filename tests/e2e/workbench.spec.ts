import { expect, test } from '@playwright/test';

test('a second device recovers the selected template, custom check, board order, and a paused draft', async ({ browser, page }) => {
  const tablet = await browser.newContext({ viewport: { width: 840, height: 720 } });
  try {
    await page.goto('/');
    await page.getByLabel('Choose a review template').selectOption('accessibility');
    await expect(page.getByRole('heading', { name: 'Accessibility review' })).toBeVisible();
    await page.getByRole('button', { name: 'Start a sample review' }).click();
    await expect(page.getByRole('heading', { name: 'Read at 200% zoom' })).toBeVisible();
    await page.getByText('More', { exact: true }).click();
    await page.getByRole('button', { name: 'Review details' }).click();
    await page.getByText('Edit checklist names and instructions', { exact: true }).click();
    await page.getByRole('textbox', { name: 'Check name', exact: true }).first().fill('Verify text at 200%');
    await page.getByRole('textbox', { name: 'Instructions', exact: true }).first().fill('Confirm no important content is clipped.');
    await page.getByRole('button', { name: 'Review board' }).click();
    const todo = page.getByRole('region', { name: 'To do', exact: true });
    await page.getByRole('button', { name: 'Move Verify text at 200% later' }).click();
    await expect(todo.locator('.board-title').first()).toHaveText('Check form errors');
    await page.getByRole('combobox', { name: 'Status for Check touch controls' }).selectOption('Failed');
    await expect(page.getByRole('region', { name: 'Needs fixing', exact: true })).toContainText('Check touch controls');
    await expect(page.getByRole('status')).toHaveText('Saved online');
    await page.getByRole('button', { name: 'Use another device' }).click();
    const other = await tablet.newPage();
    await other.goto(await page.getByLabel('Private link').inputValue());
    await expect(other.getByRole('region', { name: 'Review board' })).toBeVisible();
    await expect(other.getByRole('region', { name: 'To do', exact: true }).locator('.board-title').first()).toHaveText('Check form errors');
    await expect(other.getByRole('region', { name: 'Needs fixing', exact: true })).toContainText('Check touch controls');

    await page.getByRole('button', { name: 'Pause sync' }).click();
    await expect(page.getByRole('status')).toHaveText('Sync paused');
    await page.getByRole('button', { name: 'Verify text at 200%', exact: true }).click();
    await expect(page.getByText('Confirm no important content is clipped.')).toBeVisible();
    await page.getByRole('textbox', { name: /What did you notice/ }).fill('Kept on the laptop while sync was paused.');
    await expect(page.getByRole('status')).toHaveText('Sync paused');
    await page.reload();
    await expect(page.getByRole('status')).toHaveText('Sync paused');
    await expect(page.getByRole('textbox', { name: /What did you notice/ })).toHaveValue('Kept on the laptop while sync was paused.');
    await other.getByText('More', { exact: true }).click();
    await other.getByRole('button', { name: 'Check for updates' }).click();
    await expect(other.getByRole('region', { name: 'Review board' })).toBeVisible();
    await page.getByRole('button', { name: 'Resume sync' }).click();
    await expect(page.getByRole('status')).toHaveText('Saved online');
    await other.getByText('More', { exact: true }).click();
    await other.getByRole('button', { name: 'Check for updates' }).click();
    await expect(other.getByRole('textbox', { name: /What did you notice/ })).toHaveValue('Kept on the laptop while sync was paused.');
  } finally {
    await tablet.close();
  }
});

test('a renderer crash restores the saved offline draft and scroll position in the same browser', async ({ context, page }) => {
  await page.setViewportSize({ width: 390, height: 540 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Start a sample review' }).click();
  await page.getByRole('button', { name: 'Recovery proof' }).click();
  await page.getByRole('textbox', { name: /What did you notice/ }).fill('Recovered after the browser tab crashed.');
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(page.getByText('100% down the page')).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Saved on this device');
  const address = page.url();
  const reopened = await context.newPage();
  await reopened.setViewportSize({ width: 390, height: 540 });
  const session = await context.newCDPSession(page);
  const crash = page.waitForEvent('crash', { timeout: 10000 });
  void session.send('Page.crash').catch(() => {});
  await crash;

  await reopened.goto(address);
  await expect(reopened.getByRole('textbox', { name: /What did you notice/ })).toHaveValue('Recovered after the browser tab crashed.');
  await expect.poll(() => reopened.evaluate(() => window.scrollY)).toBeGreaterThan(0);
});
