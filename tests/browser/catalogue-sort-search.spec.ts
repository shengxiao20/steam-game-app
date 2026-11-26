import { test, expect } from '@playwright/test';

test('catalogue sorts by positive rate and accepts a one-character search', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');

  const sort = page.getByRole('combobox', { name: '排序', exact: true });
  await sort.selectOption('positive');
  const sortedResponse = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === '/api/games' && url.searchParams.get('sort') === 'positive';
  });
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  const sorted = await (await sortedResponse).json();
  expect(sorted.items.map((game: { steamAppid: number }) => game.steamAppid)).toEqual([730, 1000, 1001]);
  await expect(page.locator('.game-card h3')).toHaveText(['Counter-Strike 2', 'Literal 100%_game', 'Unreleased Test']);
  await page.screenshot({ path: info.outputPath('catalogue-positive-desktop.png'), fullPage: true });

  const search = page.getByRole('searchbox', { name: '搜索游戏', exact: true });
  await search.fill('l');
  const searchResponse = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === '/api/games' && url.searchParams.get('search') === 'l';
  });
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  const searched = await (await searchResponse).json();
  expect(searched.items.map((game: { steamAppid: number }) => game.steamAppid)).toEqual([1000, 1001]);
  await expect(page.locator('.game-card h3')).toHaveText(['Literal 100%_game', 'Unreleased Test']);

  await page.setViewportSize({ width: 375, height: 812 });
  await page.screenshot({ path: info.outputPath('catalogue-one-character-search-mobile.png'), fullPage: true });
  expect(errors).toEqual([]);
});
