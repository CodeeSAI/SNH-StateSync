import { expect, test } from '@playwright/test';

test('paired devices exchange a real QR image and a checkpoint file while offline', async ({ browser, baseURL }) => {
  const laptop = await browser.newContext();
  const phone = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  try {
    const first = await laptop.newPage();
    const second = await phone.newPage();
    await first.goto(baseURL!);
    await first.getByRole('button', { name: 'Create demo workspace' }).click();
    await first.getByRole('button', { name: 'Open checklist' }).click();
    await expect(first.getByRole('status')).toHaveText('Synced across devices');
    await first.getByRole('button', { name: 'Handoff', exact: true }).click();
    await second.goto(await first.getByLabel('Private link').inputValue());
    await expect(second.getByRole('heading', { name: 'Checkout and payment' })).toBeVisible();
    await Promise.all([first, second].map(page => page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))));
    await Promise.all([laptop.setOffline(true), phone.setOffline(true)]);

    await first.getByLabel('Draft note').fill('Arrived from the offline QR.');
    await first.getByRole('combobox', { name: 'Result', exact: true }).selectOption('Passed');
    await first.getByRole('button', { name: 'Send offline' }).click();
    const qr = first.getByRole('img', { name: 'QR code for this offline checkpoint' });
    await expect(qr).toBeVisible();
    const qrData = (await qr.getAttribute('src'))!.split(',')[1];

    await second.getByRole('button', { name: 'Handoff', exact: true }).click();
    await second.getByRole('button', { name: 'Receive offline' }).click();
    await second.getByLabel('QR image').setInputFiles({ name: 'checkpoint.png', mimeType: 'image/png', buffer: Buffer.from(qrData, 'base64') });
    await expect(second.getByRole('heading', { name: 'Checkpoint preview' })).toBeVisible();
    await second.getByRole('button', { name: 'Resume here' }).click();
    await expect(second.getByLabel('Draft note')).toHaveValue('Arrived from the offline QR.');
    await expect(second.getByRole('combobox', { name: 'Result', exact: true })).toHaveValue('Passed');

    await second.evaluate(data => {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
        configurable: true,
        value: async () => {
          const image = new Image();
          image.src = `data:image/png;base64,${data}`;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = 400;
          canvas.height = 400;
          const drawing = canvas.getContext('2d')!;
          drawing.imageSmoothingEnabled = false;
          const stream = canvas.captureStream(8);
          drawing.fillStyle = 'white';
          drawing.fillRect(0, 0, 400, 400);
          const frames = setInterval(() => drawing.drawImage(image, 80, 80, 240, 240), 125);
          window.addEventListener('pagehide', () => clearInterval(frames), { once: true });
          return stream;
        },
      });
    }, qrData);
    await second.getByRole('button', { name: 'Handoff', exact: true }).click();
    await second.getByRole('button', { name: 'Receive offline' }).click();
    await second.getByRole('button', { name: 'Scan with camera' }).click();
    await expect(second.getByRole('heading', { name: 'Checkpoint preview' })).toBeVisible({ timeout: 15000 });
    await second.getByRole('button', { name: 'Resume here' }).click();

    await first.getByLabel('Draft note').fill('Arrived from the checkpoint file.');
    const downloadEvent = first.waitForEvent('download');
    await first.getByRole('button', { name: 'Download checkpoint' }).click();
    const download = await downloadEvent;
    await second.getByRole('button', { name: 'Handoff', exact: true }).click();
    await second.getByRole('button', { name: 'Receive offline' }).click();
    await second.getByLabel('Checkpoint file').setInputFiles(await download.path());
    await second.getByRole('button', { name: 'Resume here' }).click();
    await expect(second.getByRole('heading', { name: 'Resolve conflicting edits' })).toBeVisible();
    await second.getByRole('radio', { name: /Incoming checkpoint/ }).check();
    await second.getByRole('button', { name: 'Save resolution' }).click();
    await expect(second.getByRole('status')).toHaveText('Saved on this device');
    await second.reload();
    await expect(second.getByLabel('Draft note')).toHaveValue('Arrived from the checkpoint file.');
  } finally {
    await Promise.allSettled([laptop.close(), phone.close()]);
  }
});

test('history restores an earlier revision and same-browser tabs cannot overwrite a draft', async ({ context, page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create demo workspace' }).click();
  const title = page.getByRole('textbox', { name: 'Release name' });
  await title.fill('Updated release');
  await expect(page.getByRole('status')).toHaveText('Synced across devices');
  const duplicate = await context.newPage();
  await duplicate.goto(page.url());
  await expect(duplicate.getByRole('status')).toHaveText('Read-only in this tab');
  await expect(duplicate.getByRole('textbox', { name: 'Release name' })).toBeDisabled();
  await page.close();
  await duplicate.getByRole('button', { name: 'Edit in this tab' }).click();
  await expect(duplicate.getByRole('textbox', { name: 'Release name' })).toBeEnabled();

  await duplicate.getByRole('button', { name: 'History', exact: true }).click();
  await duplicate.getByRole('button', { name: 'Preview revision 1', exact: true }).click();
  await expect(duplicate.getByRole('heading', { name: 'Revision 1 preview' })).toBeVisible();
  await duplicate.getByRole('button', { name: 'Restore this checkpoint' }).click();
  await expect(duplicate.getByRole('textbox', { name: 'Release name' })).toHaveValue('Storefront release');
  await expect(duplicate.getByRole('status')).toHaveText('Synced across devices');
  await duplicate.getByRole('button', { name: 'History', exact: true }).click();
  await expect(duplicate.getByRole('button', { name: 'Preview revision 3', exact: true })).toBeVisible();
});
