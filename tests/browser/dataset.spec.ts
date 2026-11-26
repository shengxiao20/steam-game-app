import { test, expect } from '@playwright/test';
import pg from 'pg';
test('missing source values render as unknown and tags remain separate from genres', async ({ page }, info) => {
  const databaseUrl = process.env.FORUM_TEST_DATABASE_URL;
  if (!databaseUrl || new URL(databaseUrl).pathname !== '/steam_forum_test') throw new Error('A separate steam_forum_test database is required');
  const db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const [original] = (await db.query('SELECT name, achievement_count, is_free, source_price, metacritic_score, price_status FROM steam_forum.games WHERE steam_appid=1001')).rows;
  const [reviews] = (await db.query('SELECT positive_percentage FROM steam_forum.game_steam_review_stats WHERE steam_appid=1001')).rows;
  let tagId: number | undefined;
  try {
    await db.query("UPDATE steam_forum.games SET name=NULL, achievement_count=NULL, is_free=NULL, source_price=NULL, metacritic_score=NULL, price_status='unavailable' WHERE steam_appid=1001");
    await db.query('UPDATE steam_forum.game_steam_review_stats SET positive_percentage=NULL WHERE steam_appid=1001');
    tagId = (await db.query("INSERT INTO steam_forum.tags(name) VALUES ('Dataset tag') RETURNING id")).rows[0].id;
    await db.query('INSERT INTO steam_forum.game_tags(steam_appid,tag_id) VALUES (1001,$1)', [tagId]);
    await page.goto('/?genre=3');
    await expect(page.locator('.game-card')).toHaveCount(1);
    await expect(page.getByRole('heading', { name: '名称未提供（App 1001）' })).toBeVisible();
    await expect(page.locator('.game-card')).toContainText('免费状态未提供');
    await page.locator('.game-card').click();
    await expect(page.getByRole('heading', { name: '名称未提供（App 1001）' })).toBeVisible();
    await expect(page.locator('.review-number')).toContainText('未提供');
    const response = await page.request.get('/api/games/1001');
    expect(response.status()).toBe(200);
    const game = await response.json();
    expect(game.sourcePrice).toBeNull();
    expect(game.achievementCount).toBeNull();
    expect(game.tags).toEqual([{ name: 'Dataset tag', votes: null }]);
    expect(game.genres).toEqual(['Strategy']);
    await expect(page.locator('.attributes')).toContainText('Dataset tag');
    expect(await page.locator('.source-panel').innerText()).not.toMatch(/undefined|NaN|\$0/);
    await page.screenshot({ path: info.outputPath('missing-data-desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 375, height: 812 });
    await page.screenshot({ path: info.outputPath('missing-data-mobile.png'), fullPage: true });
    expect(errors).toEqual([]);
  } finally {
    await db.query('UPDATE steam_forum.games SET name=$1,achievement_count=$2,is_free=$3,source_price=$4,metacritic_score=$5,price_status=$6 WHERE steam_appid=1001',
      [original.name, original.achievement_count, original.is_free, original.source_price, original.metacritic_score, original.price_status]);
    await db.query('UPDATE steam_forum.game_steam_review_stats SET positive_percentage=$1 WHERE steam_appid=1001', [reviews.positive_percentage]);
    if (tagId !== undefined) {
      await db.query('DELETE FROM steam_forum.game_tags WHERE tag_id=$1', [tagId]);
      await db.query('DELETE FROM steam_forum.tags WHERE id=$1', [tagId]);
    }
    await db.end();
  }
});
