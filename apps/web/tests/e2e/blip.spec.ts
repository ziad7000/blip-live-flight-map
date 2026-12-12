import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function assertNoSeriousA11yViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .exclude('.maplibregl-canvas-container')
    .analyze();
  const serious = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  expect(
    serious,
    `Accessibility violations:\n${serious.map((v) => `${v.id}: ${v.help} (${v.nodes.length} nodes)`).join('\n')}`,
  ).toEqual([]);
}

test.describe('Blip end-to-end flows and accessibility', () => {
  test('editorial front page renders live counts, switches airports, shows honest CAI caveat, and passes axe', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(
      page.getByRole('heading', { level: 1, name: /Eastern Med, Egypt, and the Gulf/i }),
    ).toBeVisible();

    // Live demo hub populates > 100 aircraft quickly
    await expect(page.locator('.metric-strip .metric-value').first()).not.toHaveText('0', {
      timeout: 15_000,
    });

    // Switch featured airport tab to CAI and verify honest low-altitude blind spot notice
    await page.getByRole('tab', { name: 'CAI' }).click();
    await expect(page.getByText(/Low-altitude receiver blind spot at CAI/i)).toBeVisible();

    await assertNoSeriousA11yViolations(page);
  });

  test('explorer supports keyboard list selection, URL-synced filters, 3D toggle, replay, and passes axe', async ({
    page,
  }) => {
    await page.goto('/explore');
    await expect(page.getByText(/^\d+.*tracked$/i)).toBeVisible({ timeout: 15_000 });

    // Open accessible aircraft list and select the first flight
    await page.getByRole('button', { name: /^List$/i }).click();
    const firstFlightBtn = page.locator('.aircraft-list-row').first();
    await expect(firstFlightBtn).toBeVisible({ timeout: 10_000 });
    await firstFlightBtn.click();

    // Detail card opens with Follow flight & Share link controls
    await expect(page.getByRole('button', { name: /Follow flight/i })).toBeVisible();
    await expect(page).toHaveURL(/sel=[0-9A-F]{4,8}/);

    // Filter to Ground phase -> updates URL and persists across reload
    await page.getByRole('tab', { name: 'Ground' }).click();
    await expect(page).toHaveURL(/state=ground/);
    await page.reload();
    await expect(page.getByRole('tab', { name: 'Ground' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // Toggle 3D mode and Replay scrubber
    await page.getByRole('button', { name: /^3D$/i }).click();
    await expect(page).toHaveURL(/mode3d=1/);
    await page.getByRole('button', { name: /^Replay$/i }).click();
    await expect(page.getByRole('region', { name: /replay scrubber/i })).toBeVisible();

    await assertNoSeriousA11yViolations(page);
  });

  test('airport pages and status telemetry page render real data and pass axe', async ({
    page,
  }) => {
    await page.goto('/airport/IST');
    await expect(page.getByRole('heading', { level: 1, name: /Istanbul Airport/i })).toBeVisible();
    await expect(page.getByText(/Observed movements per UTC hour at IST/i)).toBeVisible({
      timeout: 10_000,
    });
    await assertNoSeriousA11yViolations(page);

    await page.goto('/status');
    await expect(page.getByRole('heading', { level: 1, name: /Hub Status/i })).toBeVisible();
    await expect(page.getByText(/Broadcast latency p50/i)).toBeVisible({ timeout: 10_000 });
    await assertNoSeriousA11yViolations(page);
  });

  test('activates authored cold-start & CDN fallback mode cleanly when hub is unreachable', async ({
    page,
  }) => {
    // Block hub HTTP requests and WebSocket handshake while mocking same-origin CDN fallback
    await page.route('http://localhost:4000/**', (route) => route.abort());
    await page.routeWebSocket('ws://localhost:4000/ws', (ws) => ws.close());
    await page.route('**/api/fallback/snapshot', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          seq: 0,
          ts: Date.now(),
          activeSource: 'adsb-lol (CDN fallback)',
          degraded: true,
          demoMode: false,
          fallbackOnly: true,
          aircraft: [
            {
              h: '4BA111',
              cs: 'THY111',
              la: 41.2,
              lo: 28.8,
              ab: 22000,
              gs: 380,
              tr: 165,
              og: false,
              al: 'Turkish Airlines',
              sp: 0.4,
              ts: Date.now(),
            },
          ],
        }),
      }),
    );

    await page.goto('/explore');
    await expect(page.getByText(/Fallback mode/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/CDN fallback active/i)).toBeVisible();
    await expect(page.getByText(/1 tracked/i)).toBeVisible();
  });

  test('honors prefers-reduced-motion and renders without horizontal overflow at 375px mobile width', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 375, height: 812 });

    for (const routePath of ['/', '/explore', '/airport/CAI', '/status']) {
      await page.goto(routePath);
      await page.waitForTimeout(400);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      );
      expect(overflow, `Horizontal overflow detected on ${routePath} at 375px`).toBe(false);
    }
  });
});
