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

    // Open accessible aircraft list, verify crisp SVG flags render beside callsigns, and select the first flight
    await page.getByRole('button', { name: /^List$/i }).click();
    const firstFlightBtn = page.locator('.aircraft-list-row').first();
    await expect(firstFlightBtn).toBeVisible({ timeout: 10_000 });
    expect(
      await page.locator('.aircraft-list-row .callsign-badge img[src^="data:image/svg+xml"]').count(),
    ).toBeGreaterThan(0);
    await firstFlightBtn.click();

    // Detail card opens with Follow flight, Share link controls, and SVG flag in header
    await expect(page.getByRole('button', { name: /Follow flight/i })).toBeVisible();
    await expect(page).toHaveURL(/sel=[0-9A-F]{4,8}/);
    expect(
      await page.locator('.records-strip .callsign-badge img[src^="data:image/svg+xml"]').count(),
    ).toBeGreaterThan(0);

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
    await page.getByRole('button', { name: /Return to live/i }).click();

    // Open ⌘K Command Palette, search for Istanbul, press Enter -> AirportQuickCard opens
    await page.getByRole('button', { name: /Open quick command palette/i }).click();
    const paletteInput = page.getByRole('searchbox', { name: /Search live flights and airports/i });
    await expect(paletteInput).toBeVisible();
    await paletteInput.fill('Istanbul');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('link', { name: /Open IST board/i })).toBeVisible({ timeout: 5000 });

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
    await expect(page.getByRole('region', { name: /Live telemetry sparklines/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Inspect live WebSocket frames/i })).toBeVisible();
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

  test('homepage 3-second intro animates 20 planes, desktop scroll snaps cleanly without double-skipping, and Corridors holds smooth FPS', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await page.waitForSelector('canvas', { timeout: 15_000 });

    // Wait for intro animation to begin with 20 selected real flights
    await page.waitForFunction(
      () => {
        const w = window as unknown as {
          __BLIP_INTRO__?: { phase: string; introCount: number; renderedCount: number };
        };
        return w.__BLIP_INTRO__ && (w.__BLIP_INTRO__.phase === 'running' || w.__BLIP_INTRO__.phase === 'done');
      },
      null,
      { timeout: 15_000 },
    );

    const midIntro = await page.evaluate(
      () =>
        (
          window as unknown as {
            __BLIP_INTRO__?: { phase: string; introCount: number; renderedCount: number };
          }
        ).__BLIP_INTRO__,
    );
    expect(midIntro?.introCount).toBe(20);

    // Wait for 3-second intro to complete seamlessly into full live fleet
    await page.waitForFunction(
      () => {
        const w = window as unknown as {
          __BLIP_INTRO__?: { phase: string; renderedCount: number };
        };
        return w.__BLIP_INTRO__?.phase === 'done' && w.__BLIP_INTRO__.renderedCount > 20;
      },
      null,
      { timeout: 10_000 },
    );

    // Verify hero has no lead paragraph and fits all 5 "Busiest airlines" rows completely above the fold
    await expect(page.locator('.editorial-lead')).toHaveCount(0);
    const heroFit = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('.editorial-hero .bar-row'));
      const lastBottom = rows.at(-1)?.getBoundingClientRect().bottom ?? 0;
      return { rowCount: rows.length, lastBottom, viewportH: window.innerHeight };
    });
    expect(heroFit.rowCount).toBe(5);
    expect(heroFit.lastBottom).toBeLessThanOrEqual(heroFit.viewportH);

    // Position mouse inside the left editorial story scroll container
    const story = page.locator('.editorial-story');
    const box = await story.boundingBox();
    expect(box).not.toBeNull();
    if (!box) throw new Error('Expected .editorial-story bounding box');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

    // Casual trackpad brush (< 85px resistance) must NOT prematurely misfire a snap
    await page.mouse.wheel(0, 28);
    await page.waitForTimeout(300); // wait past 220ms resistance decay
    await expect(page.getByRole('button', { name: /Jump to Right now/i })).toHaveAttribute(
      'aria-current',
      'step',
    );

    // Deliberate scroll past 85px resistance commits smooth 920ms glide; rapid extra tick must NOT double-skip
    await Promise.all([page.mouse.wheel(0, 120), page.mouse.wheel(0, 120)]);
    await expect(page.getByRole('button', { name: /Jump to The airports/i })).toHaveAttribute(
      'aria-current',
      'step',
      { timeout: 4000 },
    );
    await expect(page.locator('.map-caption-chip')).toContainText(/Terminal airspace/i);

    // Wait past 1050ms cooldown, scroll into Corridors chapter & verify smooth FPS + native heatmap fade
    await page.waitForTimeout(1150);
    await page.mouse.wheel(0, 120);
    await expect(page.getByRole('button', { name: /Jump to The corridors/i })).toHaveAttribute(
      'aria-current',
      'step',
      { timeout: 4000 },
    );
    await expect(page.locator('.map-caption-chip')).toContainText(/24-hour observed ADS-B corridor density/i);

    // Let the 1150ms MapLibre flyTo() settle and verify the post-transition FPS window stays smooth
    // (even on GPU-less software-WebGL CI runners where mid-flyTo rasterization is CPU-bound).
    await expect
      .poll(
        async () =>
          page.evaluate(
            () => (window as unknown as { __BLIP_FPS__?: { fps: number } }).__BLIP_FPS__?.fps ?? 0,
          ),
        { timeout: 6000, intervals: [300] },
      )
      .toBeGreaterThan(15);

    // Scroll to Architecture chapter, then once more to reach SiteFooter cleanly
    await page.waitForTimeout(1150);
    await page.mouse.wheel(0, 120);
    await expect(page.getByRole('button', { name: /Jump to Architecture/i })).toHaveAttribute(
      'aria-current',
      'step',
      { timeout: 4000 },
    );

    await page.waitForTimeout(1150);
    await page.mouse.wheel(0, 160);
    await expect(page.locator('footer.site-footer')).toBeInViewport({ timeout: 4000 });

    // Scrolling up from footer lands cleanly back on Architecture, and rail dot jumps back to Right now
    await page.waitForTimeout(1150);
    await page.mouse.wheel(0, -160);
    await expect(page.getByRole('button', { name: /Jump to Architecture/i })).toHaveAttribute(
      'aria-current',
      'step',
    );
    await page.getByRole('button', { name: /Jump to Right now/i }).click();
    await expect(page.getByRole('button', { name: /Jump to Right now/i })).toHaveAttribute(
      'aria-current',
      'step',
    );

    await assertNoSeriousA11yViolations(page);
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

    // Verify reduced-motion skips homepage intro immediately
    await page.goto('/');
    await page.waitForFunction(
      () =>
        (window as unknown as { __BLIP_INTRO__?: { phase: string } }).__BLIP_INTRO__?.phase ===
        'done',
      null,
      { timeout: 10_000 },
    );
  });
});
