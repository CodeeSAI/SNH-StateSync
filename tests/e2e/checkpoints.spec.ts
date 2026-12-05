import { expect, test } from '@playwright/test';

test('a tablet with an older offline copy recovers both saved and unsynced work from the laptop', async ({ browser, page, context }) => {
  const tablet = await browser.newContext({ viewport: { width: 768, height: 900 } });
  try {
    await page.goto('/');
    await page.getByRole('button', { name: 'Start a sample review' }).click();
    await page.getByRole('button', { name: 'Use another device' }).click();
    await expect(page.getByText('Ready for offline use on this device.')).toBeVisible({ timeout: 20000 });
    const other = await tablet.newPage();
    await other.goto(await page.getByLabel('Private link').inputValue());
    await expect(other.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
    await other.getByRole('button', { name: 'Use another device' }).click();
    await expect(other.getByText('Ready for offline use on this device.')).toBeVisible({ timeout: 20000 });
    await tablet.setOffline(true);

    await page.getByRole('textbox', { name: /What did you notice/ }).fill('Saved to the server after the tablet left.');
    await page.getByRole('button', { name: 'Next check' }).click();
    await expect(page.getByRole('status')).toHaveText('Saved online');
    await context.setOffline(true);
    await page.getByRole('textbox', { name: /What did you notice/ }).fill('Written while the laptop was offline.');
    await expect(page.getByRole('status')).toHaveText('Saved on this device');
    await page.getByRole('button', { name: 'Transfer without internet' }).click();
    const qr = page.getByRole('img', { name: 'QR code for this offline checkpoint' });
    await expect(qr).toBeVisible();
    const image = (await qr.getAttribute('src'))!.split(',')[1];
    await other.getByRole('button', { name: 'Transfer without internet' }).click();
    await other.getByRole('button', { name: 'Receive offline' }).click();
    await other.getByLabel('QR image').setInputFiles({ name: 'checkpoint.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') });
    await other.getByRole('button', { name: 'Resume here' }).click();
    const note = other.getByRole('textbox', { name: /What did you notice/ });
    await expect(other.getByRole('heading', { name: 'Place a test order' })).toBeVisible();
    await expect(note).toHaveValue('Written while the laptop was offline.');
    await other.getByRole('button', { name: /^Sign in/ }).click();
    await expect(note).toHaveValue('Saved to the server after the tablet left.');
    await tablet.setOffline(false);
    await expect(other.getByRole('status')).toHaveText('Saved online');
  } finally {
    await tablet.close();
  }
});

test('a fresh device opens the last online save and receives unsynced work by QR and file', async ({ browser, baseURL }) => {
  const laptop = await browser.newContext();
  const phone = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  try {
    const first = await laptop.newPage();
    const second = await phone.newPage();
    await first.goto(baseURL!);
    await first.getByRole('button', { name: 'Start a sample review' }).click();
    await first.getByRole('button', { name: 'Next check', exact: true }).click();
    await expect(first.getByRole('status')).toHaveText('Saved online');
    await first.getByRole('button', { name: 'Use another device', exact: true }).click();
    const link = await first.getByLabel('Private link').inputValue();
    await first.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await laptop.setOffline(true);

    await first.getByRole('textbox', { name: /What did you notice/ }).fill('Arrived from the offline QR.');
    await first.getByRole('radio', { name: 'Works', exact: true }).check();
    await expect(first.getByRole('status')).toHaveText('Saved on this device');
    await second.goto(link);
    await expect(second.getByRole('heading', { name: 'Place a test order' })).toBeVisible();
    await expect(second.getByRole('textbox', { name: /What did you notice/ })).toHaveValue('');
    await second.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await phone.setOffline(true);

    await first.getByRole('button', { name: 'Transfer without internet' }).click();
    const qr = first.getByRole('img', { name: 'QR code for this offline checkpoint' });
    await expect(qr).toBeVisible();
    const qrData = (await qr.getAttribute('src'))!.split(',')[1];

    await second.getByRole('button', { name: 'Use another device', exact: true }).click();
    await second.getByRole('button', { name: 'Transfer without internet' }).click();
    await second.getByRole('button', { name: 'Receive offline' }).click();
    await second.getByLabel('QR image').setInputFiles({ name: 'checkpoint.png', mimeType: 'image/png', buffer: Buffer.from(qrData, 'base64') });
    await expect(second.getByRole('heading', { name: 'Changes to bring over' })).toBeVisible();
    await expect(second.getByText(/Verified for this review/)).toBeVisible();
    await second.getByRole('button', { name: 'Resume here' }).click();
    await expect(second.getByRole('textbox', { name: /What did you notice/ })).toHaveValue('Arrived from the offline QR.');
    await expect(second.getByRole('radio', { name: 'Works', exact: true })).toBeChecked();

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
    await second.getByRole('button', { name: 'Use another device', exact: true }).click();
    await second.getByRole('button', { name: 'Transfer without internet' }).click();
    await second.getByRole('button', { name: 'Receive offline' }).click();
    await second.getByRole('button', { name: 'Scan with camera' }).click();
    await expect(second.getByRole('heading', { name: 'Changes to bring over' })).toBeVisible({ timeout: 15000 });
    await second.getByRole('button', { name: 'Resume here' }).click();

    await first.getByRole('textbox', { name: /What did you notice/ }).fill('Arrived from the checkpoint file.');
    const downloadEvent = first.waitForEvent('download');
    await first.getByRole('button', { name: 'Download checkpoint' }).click();
    const download = await downloadEvent;
    await second.getByRole('button', { name: 'Use another device', exact: true }).click();
    await second.getByRole('button', { name: 'Transfer without internet' }).click();
    await second.getByRole('button', { name: 'Receive offline' }).click();
    await second.getByLabel('Checkpoint file').setInputFiles(await download.path());
    await second.getByRole('button', { name: 'Resume here' }).click();
    await expect(second.getByRole('heading', { name: 'Which edit should we keep?' })).toBeVisible();
    await second.getByRole('radio', { name: /From the transfer/ }).check();
    await second.getByRole('button', { name: 'Save my choices' }).click();
    await expect(second.getByRole('status')).toHaveText('Saved on this device');
    await second.reload();
    await expect(second.getByRole('textbox', { name: /What did you notice/ })).toHaveValue('Arrived from the checkpoint file.');
  } finally {
    await Promise.allSettled([laptop.close(), phone.close()]);
  }
});

test('history restores an earlier revision and same-browser tabs cannot overwrite a draft', async ({ context, page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Start a sample review' }).click();
  await page.getByText('More', { exact: true }).click();
  await page.getByRole('button', { name: 'Review details' }).click();
  const title = page.getByRole('textbox', { name: 'Review name' });
  await title.fill('Updated release');
  await expect(page.getByRole('status')).toHaveText('Saved online');
  const duplicate = await context.newPage();
  await duplicate.goto(page.url());
  await expect(duplicate.getByRole('status')).toHaveText('Viewing only in this tab');
  await expect(duplicate.getByRole('textbox', { name: 'Review name' })).toBeDisabled();
  await page.close();
  await duplicate.getByRole('button', { name: 'Edit in this tab' }).click();
  await expect(duplicate.getByRole('textbox', { name: 'Review name' })).toBeEnabled();

  await duplicate.getByText('More', { exact: true }).click();
  await duplicate.getByRole('button', { name: 'Past saves', exact: true }).click();
  const previews = duplicate.getByRole('button', { name: /^Preview revision / });
  const latestBeforeRestore = (await previews.first().innerText()).match(/(\d+)$/)?.[1];
  await duplicate.getByRole('button', { name: 'Preview revision 1', exact: true }).click();
  await expect(duplicate.getByRole('heading', { name: 'Revision 1 preview' })).toBeVisible();
  await duplicate.getByRole('button', { name: 'Restore this checkpoint' }).click();
  await expect(duplicate.getByRole('heading', { name: 'Storefront release', exact: true })).toBeVisible();
  await expect(duplicate.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(duplicate.getByRole('status')).toHaveText('Saved online');
  await duplicate.getByText('More', { exact: true }).click();
  await duplicate.getByRole('button', { name: 'Past saves', exact: true }).click();
  await expect(previews.first()).toHaveText(`Preview revision ${Number(latestBeforeRestore) + 1}`);
});
