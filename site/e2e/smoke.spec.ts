import { expect, test } from '@playwright/test';

test.describe('HIL402 static production smoke test', () => {
  test('hero, simulator, and bundled recordings remain usable with all API requests blocked', async ({ page }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith('http://127.0.0.1:4173/') && !url.includes('/api/')) {
        return route.continue();
      }
      return route.abort('failed');
    });

    await page.goto('/');

    await expect(page.getByRole('heading', { name: "The chip says it's fine. The air disagrees." })).toBeVisible();
    await expect(page.getByTestId('hero-captured-bytes')).toBeVisible();
    await expect(page.getByTestId('hero-missing-name-marker')).toBeVisible();
    await expect(page.getByTestId('first-frame-recorded-summary')).toBeVisible();

    await expect(page.getByRole('tab', { name: 'Simulator' })).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('tab', { name: 'Recorded run' }).click();
    await expect(page.getByText('M3 Paid Baseline FAIL (Session 3 · Run 3)')).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('renders cleanly at 390px mobile viewport without horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');

    await expect(page.getByRole('heading', { name: "The chip says it's fine. The air disagrees." })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow).toBe(false);
  });
});
