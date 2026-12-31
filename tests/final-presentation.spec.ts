import { test, expect } from '@playwright/test';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const htmlUrl = pathToFileURL(path.resolve('final-presentation.html')).href;

test.describe('final-presentation.html pure WYSIWYG 16:9 poster/dashboard', () => {
  for (const vp of [
    { name: '1920x1080', width: 1920, height: 1080 },
    { name: '1280x720', width: 1280, height: 720 },
  ]) {
    test(`renders cleanly in a single 16:9 slide with zero overflow at ${vp.name}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(htmlUrl, { waitUntil: 'networkidle' });

      const metrics = await page.evaluate(() => {
        const doc = document.documentElement;
        const slide = document.querySelector('.slide') as HTMLElement | null;
        const rect = slide ? slide.getBoundingClientRect() : null;
        const cards = Array.from(document.querySelectorAll('.module-card')) as HTMLElement[];
        const overflowingCards = cards
          .filter((c) => c.scrollHeight > c.clientHeight + 2 || c.scrollWidth > c.clientWidth + 2)
          .map((c) => ({
            id: c.dataset.module || 'unknown',
            scrollH: c.scrollHeight,
            clientH: c.clientHeight,
            scrollW: c.scrollWidth,
            clientW: c.clientWidth,
          }));
        const buttonCount = document.querySelectorAll('button, [data-modal]').length;
        return {
          vw: window.innerWidth,
          vh: window.innerHeight,
          docScrollW: doc.scrollWidth,
          docScrollH: doc.scrollHeight,
          slideRect: rect
            ? { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height }
            : null,
          overflowingCards,
          buttonCount,
        };
      });

      expect(metrics.buttonCount, 'Pure WYSIWYG poster must have no nested buttons/modals').toBe(0);
      expect(metrics.docScrollW).toBeLessThanOrEqual(metrics.vw + 1);
      expect(metrics.docScrollH).toBeLessThanOrEqual(metrics.vh + 1);
      expect(metrics.slideRect).not.toBeNull();
      expect(metrics.slideRect!.left).toBeGreaterThanOrEqual(-1);
      expect(metrics.slideRect!.top).toBeGreaterThanOrEqual(-1);
      expect(metrics.slideRect!.right).toBeLessThanOrEqual(metrics.vw + 1);
      expect(metrics.slideRect!.bottom).toBeLessThanOrEqual(metrics.vh + 1);
      expect(metrics.slideRect!.width / metrics.slideRect!.height).toBeCloseTo(16 / 9, 1);
      expect(metrics.overflowingCards).toEqual([]);

      await page.screenshot({ path: `/tmp/presentation-check/slide-${vp.name}.png` });
    });
  }

  test('directly displays all key merged data from both PPTX files', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(htmlUrl, { waitUntil: 'networkidle' });

    const text = await page.locator('.slide').innerText();
    for (const token of [
      'steam-game-app',
      '第六组',
      '151,175',
      'pg_trgm',
      'GIN',
      '2,718',
      '31.6',
      '5,255.7',
      'Index Only Scan',
      '10,362.7',
      '8,835.8',
      '70.2',
      '9.4',
      '52,933.5',
      '4,236.0',
      '2,770.5',
      '40,168.4',
      '14.5',
      '4.08',
      'Stream',
      'Watchdog',
      'user_games',
      'user_ratings',
      'user_game_history',
      'library_version',
      'CTE',
      '40%',
      '25%',
      '15%',
      'Redis',
    ]) {
      expect(text, `Missing expected data token: ${token}`).toContain(token);
    }
  });
});
