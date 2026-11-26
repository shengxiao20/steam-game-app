import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

test('source excerpts render as text without executing markup and preserve missing states', async ({ page }, info) => {
  const databaseUrl = process.env.FORUM_TEST_DATABASE_URL;
  if (!databaseUrl || new URL(databaseUrl).pathname !== '/steam_forum_test') throw new Error('A separate steam_forum_test database is required');
  const db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();
  const batchId = randomUUID();
  const text = 'Excerpt\n<img src=x onerror=window.__sourceXss=true>\nSecond paragraph';
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await db.query(`INSERT INTO steam_forum.import_batches(id,source_file,source_sha256,record_count,quality_report)
      VALUES ($1,'source-reviews.csv',$2,2,'{}')`, [batchId, 'a'.repeat(64)]);
    await db.query(`INSERT INTO steam_forum.game_source_reviews(import_batch_id,record_number,steam_appid,source_data,review_text)
      VALUES ($1,1,730,$2,$3),($1,2,1001,$4,NULL)`, [batchId,
      JSON.stringify({ app_id: '730', name: 'Counter-Strike 2', reviews: '<p>Excerpt</p>' }), text,
      JSON.stringify({ app_id: '1001', name: '100%_Puzzle', reviews: '[]' })]);
    await page.goto('/games/730');
    await expect(page.locator('.source-review-text')).toHaveText(text);
    expect(await page.evaluate(() => (window as Window & { __sourceXss?: boolean }).__sourceXss)).toBeUndefined();
    expect(await page.locator('.source-review-text img').count()).toBe(0);
    const response = await page.request.get('/api/games/730');
    expect((await response.json()).sourceReview).toEqual({ text, sourceFile: 'source-reviews.csv' });
    await page.screenshot({ path: info.outputPath('source-reviews-desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 375, height: 812 });
    await page.reload();
    await expect(page.locator('.source-review-text')).toHaveText(text);
    await page.screenshot({ path: info.outputPath('source-reviews-mobile.png'), fullPage: true });
    await page.goto('/games/1001');
    expect((await (await page.request.get('/api/games/1001')).json()).sourceReview.text).toBeNull();
    await expect(page.locator('.source-review-text')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('source-reviews-missing.png'), fullPage: true });
    await page.goto('/games/1000');
    expect((await (await page.request.get('/api/games/1000')).json()).sourceReview).toBeNull();
    await expect(page.locator('.source-review-text')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await db.query('DELETE FROM steam_forum.game_source_reviews WHERE import_batch_id=$1', [batchId]);
    await db.query('DELETE FROM steam_forum.import_batches WHERE id=$1', [batchId]);
    await db.end();
  }
});
