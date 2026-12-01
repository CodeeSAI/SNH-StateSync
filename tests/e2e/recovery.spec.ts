import { expect, test } from '@playwright/test';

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
    await second.getByRole('button', { name: 'Recovery proof' }).click();
    await expect(second.getByText('Recovered from another device’s online save')).toBeVisible();
    await second.getByRole('button', { name: 'Jump to saved edit' }).click();
    await expect(restoredNote).toBeFocused();

    await first.getByRole('button', { name: 'Finish review' }).click();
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
