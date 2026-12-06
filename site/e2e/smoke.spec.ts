import { expect, test } from '@playwright/test';

test.describe('HIL402 static production smoke & simulator/recorded tests', () => {
  test('hero, simulator packet workbench, recorded run, mode retention, reload offline, and zero backend calls', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const forbiddenRequests: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith('http://127.0.0.1:4173/') && !url.includes('/api/')) {
        return route.continue();
      }
      forbiddenRequests.push(`${route.request().method()} ${url}`);
      return route.abort('failed');
    });

    await page.goto('/');

    await expect(page.getByRole('heading', { name: "The chip says it's fine. The air disagrees." })).toBeVisible();
    await expect(page.getByTestId('hero-captured-bytes')).toBeVisible();
    await expect(page.getByTestId('hero-missing-name-marker')).toBeVisible();
    await expect(page.getByTestId('first-frame-recorded-summary')).toBeVisible();
    await expect(page.getByText('Scripted walkthrough · runs in your browser')).toBeVisible();

    const nameInput = page.getByLabel(/Advertised device name/i);
    await nameInput.fill('WrongName');
    await expect(page.getByTestId('sim-finding-code')).toHaveText('FAIL · ADV_NAME_MISMATCH');

    await nameInput.fill('LabSensor');
    await expect(page.getByTestId('sim-finding-code')).toHaveText('PASS · ADV_NAME_MATCH');
    await expect(page.getByTestId('sim-hex-output')).toHaveText('02 01 06 0a 09 4c 61 62 53 65 6e 73 6f 72');

    await nameInput.fill('A'.repeat(28));
    await expect(page.getByTestId('sim-oversized-warning')).toContainText('31-byte');

    await page.getByRole('button', { name: 'Reset simulator' }).click();
    await expect(nameInput).toHaveValue('');
    await expect(page.getByTestId('sim-finding-code')).toHaveText('FAIL · ADV_NAME_MISSING');

    await page.getByRole('tab', { name: 'Recorded run' }).click();
    await expect(page.getByRole('heading', { name: /M3 Paid Baseline FAIL/i })).toBeVisible();

    await page.reload();
    await expect(page.getByRole('tab', { name: 'Recorded run' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('heading', { name: /M3 Paid Baseline FAIL/i })).toBeVisible();

    expect(forbiddenRequests).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('renders immediately under reduced motion and cleanly at 390px mobile viewport', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');

    await expect(page.getByRole('heading', { name: "The chip says it's fine. The air disagrees." })).toBeVisible();
    await expect(page.getByTestId('hero-captured-bytes')).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
  });
});
