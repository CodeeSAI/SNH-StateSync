import { expect, test } from '@playwright/test';

test('a reviewer can recover offline, switch devices, and resolve a conflicting edit', async ({ browser, baseURL }) => {
  const laptop = await browser.newContext();
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const guest = await browser.newContext();
  try {
    const first = await laptop.newPage();
    const second = await phone.newPage();
    await first.goto(baseURL!);
    await first.getByRole('button', { name: 'Start a sample review' }).click();
    await first.getByRole('button', { name: 'Next check', exact: true }).click();
    await first.getByRole('textbox', { name: /What did you notice/ }).fill('Payment opens on desktop.');
    await expect(first.getByRole('status')).toHaveText('Saved online');
    await first.getByRole('button', { name: 'Use another device', exact: true }).click();
    const link = await first.getByLabel('Private link').inputValue();
    await second.goto(link);
    await expect(second.getByRole('heading', { name: 'Place a test order' })).toBeVisible();
    await expect(second.getByRole('textbox', { name: /What did you notice/ })).toHaveValue('Payment opens on desktop.');
    await first.waitForFunction(() => Boolean(navigator.serviceWorker.controller));

    await laptop.setOffline(true);
    await first.getByRole('radio', { name: 'Needs fixing', exact: true }).check();
    await first.getByRole('textbox', { name: /What did you notice/ }).fill('Payment button fails on iOS.');
    await expect(first.getByRole('status')).toHaveText('Saved on this device');
    await first.reload();
    await expect(first.getByRole('textbox', { name: /What did you notice/ })).toHaveValue('Payment button fails on iOS.');
    await expect(first.getByRole('radio', { name: 'Needs fixing', exact: true })).toBeChecked();
    await expect(second.getByRole('textbox', { name: /What did you notice/ })).toHaveValue('Payment opens on desktop.');

    await second.getByRole('textbox', { name: /What did you notice/ }).fill('Payment button works on Android.');
    await expect(second.getByRole('status')).toHaveText('Saved online');
    await laptop.setOffline(false);
    await expect(first.getByRole('heading', { name: 'Which edit should we keep?' })).toBeVisible();
    await first.getByRole('radio', { name: /This device/ }).check();
    await first.getByRole('button', { name: 'Save my choices' }).click();
    await expect(first.getByRole('status')).toHaveText('Saved online');
    await second.getByText('More', { exact: true }).click();
    await second.getByRole('button', { name: 'Check for updates' }).click();
    await expect(second.getByRole('textbox', { name: /What did you notice/ })).toHaveValue('Payment button fails on iOS.');
    await expect(second.getByRole('radio', { name: 'Needs fixing', exact: true })).toBeChecked();
    expect(await second.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    const unauthorized = await guest.newPage();
    const address = new URL(link);
    address.hash = '';
    await unauthorized.goto(address.toString());
    await expect(unauthorized.getByRole('alert')).toHaveText('Open your private link to continue this review.');
  } finally {
    await Promise.allSettled([laptop.close(), phone.close(), guest.close()]);
  }
});

test('a first-time reviewer can follow the checks and save a decision', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Start a sample review' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  await page.getByRole('radio', { name: 'Works', exact: true }).check();
  await expect(page.getByRole('progressbar')).toHaveAttribute('value', '1');
  await page.getByRole('button', { name: 'Next check' }).click();
  await expect(page.getByRole('heading', { name: 'Place a test order' })).toBeFocused();
  await page.getByRole('radio', { name: 'Needs fixing', exact: true }).check();
  await page.getByRole('button', { name: 'Finish review' }).click();
  await page.getByRole('radio', { name: 'Fix issues first' }).check();
  await page.getByRole('textbox', { name: /Final note/ }).fill('Try checkout on a phone again.');
  await expect(page.getByRole('status')).toHaveText('Saved online');
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Fix issues first' })).toBeChecked();
  await expect(page.getByRole('textbox', { name: /Final note/ })).toHaveValue('Try checkout on a phone again.');
});
