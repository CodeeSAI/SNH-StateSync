import { expect, test } from '@playwright/test';

test('a reviewer can recover offline, switch devices, and resolve a conflicting edit', async ({ browser, baseURL }) => {
  const laptop = await browser.newContext();
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const guest = await browser.newContext();
  try {
    const first = await laptop.newPage();
    const second = await phone.newPage();
    await first.goto(baseURL!);
    await first.getByRole('button', { name: 'Create demo workspace' }).click();
    await first.getByRole('button', { name: 'Open checklist' }).click();
    await first.getByLabel('Draft note').fill('Payment opens on desktop.');
    await expect(first.getByRole('status')).toHaveText('Synced across devices');
    await first.getByRole('button', { name: 'Handoff', exact: true }).click();
    const link = await first.getByLabel('Private link').inputValue();
    await second.goto(link);
    await expect(second.getByRole('heading', { name: 'Checkout and payment' })).toBeVisible();
    await expect(second.getByLabel('Draft note')).toHaveValue('Payment opens on desktop.');
    await first.waitForFunction(() => Boolean(navigator.serviceWorker.controller));

    await laptop.setOffline(true);
    await first.getByRole('combobox', { name: 'Result', exact: true }).selectOption('Failed');
    await first.getByLabel('Draft note').fill('Payment button fails on iOS.');
    await expect(first.getByRole('status')).toHaveText('Saved on this device');
    await first.reload();
    await expect(first.getByLabel('Draft note')).toHaveValue('Payment button fails on iOS.');
    await expect(first.getByRole('combobox', { name: 'Result', exact: true })).toHaveValue('Failed');
    await expect(second.getByLabel('Draft note')).toHaveValue('Payment opens on desktop.');

    await second.getByLabel('Draft note').fill('Payment button works on Android.');
    await expect(second.getByRole('status')).toHaveText('Synced across devices');
    await laptop.setOffline(false);
    await expect(first.getByRole('heading', { name: 'Resolve conflicting edits' })).toBeVisible();
    await first.getByRole('radio', { name: /This device/ }).check();
    await first.getByRole('button', { name: 'Save resolution' }).click();
    await expect(first.getByRole('status')).toHaveText('Synced across devices');
    await second.getByRole('button', { name: 'Sync now' }).click();
    await expect(second.getByLabel('Draft note')).toHaveValue('Payment button fails on iOS.');
    await expect(second.getByRole('combobox', { name: 'Result', exact: true })).toHaveValue('Failed');
    expect(await second.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    const unauthorized = await guest.newPage();
    const address = new URL(link);
    address.hash = '';
    await unauthorized.goto(address.toString());
    await expect(unauthorized.getByRole('alert')).toHaveText('Open the private handoff link to access this workspace.');
  } finally {
    await Promise.allSettled([laptop.close(), phone.close(), guest.close()]);
  }
});
