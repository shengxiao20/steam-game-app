import { test, expect } from '@playwright/test';
import pg from 'pg';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const password = 'a-strong-browser-password';
const origin = 'http://localhost:3100';

test('interface source has no emoji or text-based icon glyphs', async () => {
  const root = resolve(__dirname, '../../apps/web/app');
  const files = await readdir(root, { recursive: true });
  const forbidden = /[\p{Emoji_Presentation}\p{Extended_Pictographic}\uFE0F\u20E3\u2190\u2192\u2197\u2198\u2713\u2714\u2715\u2716]/u;
  for (const file of files.filter(path => /\.(vue|ts|css)$/.test(path))) {
    expect(await readFile(join(root, file), 'utf8'), file).not.toMatch(forbidden);
  }
});

test('guests can browse, search, paginate and use the mobile layout', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/?limit=1');
  await expect(page.getByRole('heading', { name: 'Counter-Strike 2' })).toBeVisible();
  await page.getByRole('button', { name: '下一页' }).click();
  await expect(page.getByRole('heading', { name: 'Literal 100%_game' })).toBeVisible();
  await page.getByLabel('搜索游戏').fill('Counter');
  const searchResponse = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === '/api/games' && url.searchParams.get('search') === 'Counter';
  });
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  expect((await (await searchResponse).json()).limit).toBe(24);
  await expect(page.locator('.game-card')).toHaveCount(1);
  await page.locator('.game-card').click();
  await expect(page.getByRole('heading', { name: 'Counter-Strike 2', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '登录后发帖' })).toBeVisible();
  await expect(page.locator('.source-panel .field-help')).toHaveText('Steam 数据集中的评价与初始价格。');
  await expect(page.locator('.site-footer')).toHaveCount(0);
  await expect(page.locator('.back-link svg.app-icon')).toHaveAttribute('aria-hidden', 'true');
  await page.screenshot({ path: info.outputPath('game-detail-desktop.png'), fullPage: true });
  await page.goto('/games/999999');
  await expect(page.getByRole('alert')).toContainText('游戏不存在');
  // Use a controlled 24-item response to check full rows without changing database fixtures.
  const sampleResponse = await page.request.get('/api/games?limit=1');
  expect(sampleResponse.status()).toBe(200);
  const sample = (await sampleResponse.json()).items[0];
  const items = Array.from({ length: 24 }, (_, index) => ({ ...sample,
    steamAppid: 50000 + index, name: `Grid game ${index + 1}` }));
  items[0].name = 'A long game title with an extended definitive edition and expansion collection';
  await page.route('**/api/games?*', async route => {
    expect(new URL(route.request().url()).searchParams.get('limit')).toBe('24');
    await route.fulfill({ json: { items, total: 24, page: 1, limit: 24 } });
  });
  await page.goto('/');
  await page.getByLabel('排序').selectOption('name');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(page.locator('.game-card')).toHaveCount(24);
  expect(await page.locator('.game-grid').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length)).toBe(4);
  const desktopRow = await page.locator('.game-card').evaluateAll(cards => cards.slice(-4).map(card => card.getBoundingClientRect().top));
  expect(new Set(desktopRow).size).toBe(1);
  expect(await page.locator('.game-card').first().evaluate(element => element.getBoundingClientRect().height)).toBeLessThan(240);
  await expect(page.locator('.game-letter')).toHaveCount(0);
  await expect(page.locator('.game-card h3').first()).toHaveAttribute('title', items[0].name);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByLabel('搜索游戏').focus();
  expect(await page.getByLabel('搜索游戏').evaluate(element => getComputedStyle(element).outlineStyle)).toBe('solid');
  await page.screenshot({ path: info.outputPath('catalogue-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 1000, height: 900 });
  expect(await page.locator('.game-grid').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length)).toBe(3);
  const mediumRow = await page.locator('.game-card').evaluateAll(cards => cards.slice(-3).map(card => card.getBoundingClientRect().top));
  expect(new Set(mediumRow).size).toBe(1);
  await page.setViewportSize({ width: 800, height: 900 });
  expect(await page.locator('.game-grid').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length)).toBe(2);
  const tabletRow = await page.locator('.game-card').evaluateAll(cards => cards.slice(-2).map(card => card.getBoundingClientRect().top));
  expect(new Set(tabletRow).size).toBe(1);
  await page.screenshot({ path: info.outputPath('catalogue-tablet.png'), fullPage: true });
  await page.unroute('**/api/games?*');
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await expect(page.locator('.game-card')).toHaveCount(3);
  expect(await page.locator('.game-grid').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length)).toBe(1);
  expect(await page.locator('.app-icon').evaluateAll(icons => icons.every(icon => icon.tagName.toLowerCase() === 'svg' && icon.getAttribute('aria-hidden') === 'true'))).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('mobile-home.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('page jump supports Enter, button, validation and route synchronization', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/?limit=1&search=te&sort=positive');
  const input = page.getByRole('textbox', { name: '页码', exact: true });
  await expect(input).toHaveValue('1');
  await input.fill('3');
  await input.press('Enter');
  await expect(page.getByRole('heading', { name: 'Unreleased Test' })).toBeVisible();
  const lastPage = new URL(page.url());
  expect(lastPage.searchParams.get('page')).toBe('3');
  expect(lastPage.searchParams.get('limit')).toBe('1');
  expect(lastPage.searchParams.get('search')).toBe('te');
  expect(lastPage.searchParams.get('sort')).toBe('positive');
  await expect(page.getByRole('button', { name: '下一页' })).toBeDisabled();
  await input.fill('2');
  await page.getByRole('button', { name: '跳转', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Literal 100%_game' })).toBeVisible();
  await expect(input).toHaveValue('2');
  await page.goBack();
  await expect(input).toHaveValue('3');
  await page.goForward();
  await expect(input).toHaveValue('2');
  const unchanged = page.url();
  for (const value of ['0', '4', '1.5', '', 'abc', '1e2']) {
    await input.fill(value);
    await page.getByRole('button', { name: '跳转', exact: true }).click();
    await expect(page.locator('.pagination-error')).toHaveText('请输入 1–3 的整数页码');
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(page.url()).toBe(unchanged);
  }
  await input.fill('1');
  await input.press('Enter');
  await expect(page.getByRole('heading', { name: 'Counter-Strike 2' })).toBeVisible();
  await expect(page.getByRole('button', { name: '上一页' })).toBeDisabled();
  await expect(page.locator('.pagination-error')).toHaveCount(0);
  await page.setViewportSize({ width: 375, height: 812 });
  await input.fill('3');
  await page.getByRole('button', { name: '跳转', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Unreleased Test' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('.pagination').screenshot({ path: info.outputPath('pagination-mobile.png') });
  expect(errors).toEqual([]);
});

test('registration, SSR cookies, plaintext posts, replies, editing, deletion and login work', async ({ page }, info) => {
  const errors: string[] = [];
  const hydrationWarnings: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (/hydration/i.test(message.text())) hydrationWarnings.push(message.text()); });
  page.on('dialog', async dialog => { expect(dialog.type()).toBe('confirm'); await dialog.accept(); });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/register');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('register-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByLabel('用户名').fill('browser_user');
  await page.getByLabel('密码').fill(password);
  await page.getByRole('button', { name: '创建账号' }).click();
  await expect(page).toHaveURL(`${origin}/`);
  await expect(page.locator('.account-name')).toContainText('browser_user');
  const cookies = await page.context().cookies();
  expect(cookies.find(cookie => cookie.name === 'steam_forum_session')?.httpOnly).toBe(true);
  await page.goto('/games/730');
  await page.getByRole('link', { name: '发布主题' }).click();
  await page.getByLabel('主题标题').fill('Browser test discussion');
  await page.getByLabel('正文').fill('<script>window.__forumXss = true</script>\nPlain text body');
  await page.getByRole('button', { name: '发布主题', exact: true }).click();
  await expect(page).toHaveURL(/\/threads\/[0-9a-f-]+$/);
  const threadUrl = page.url();
  await page.reload();
  await expect(page.locator('.account-name')).toContainText('browser_user');
  await expect(page.locator('.thread-detail .plain-text')).toContainText('<script>');
  expect(await page.evaluate(() => (window as Window & { __forumXss?: boolean }).__forumXss)).toBeUndefined();
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('thread-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: '编辑主题' }).click();
  await page.locator('.thread-detail').getByLabel('主题标题').fill('Edited browser discussion');
  await page.locator('.thread-detail').getByRole('button', { name: '保存主题' }).click();
  await expect(page.getByRole('heading', { name: 'Edited browser discussion' })).toBeVisible();
  await page.locator('.reply-editor').getByLabel('正文').fill('A browser reply');
  await page.getByRole('button', { name: '发布回复' }).click();
  await expect(page.locator('.reply-card .plain-text')).toHaveText('A browser reply');
  await page.getByRole('button', { name: '编辑回复' }).click();
  await page.locator('.reply-card').getByLabel('正文').fill('An edited browser reply');
  await page.getByRole('button', { name: '保存回复' }).click();
  await expect(page.locator('.reply-card .plain-text')).toHaveText('An edited browser reply');
  await page.screenshot({ path: info.outputPath('thread-desktop.png'), fullPage: true });
  await page.getByRole('button', { name: '删除回复' }).click();
  await expect(page.locator('.reply-card')).toHaveCount(0);
  await page.getByRole('button', { name: '退出', exact: true }).click();
  await expect(page.getByRole('link', { name: '登录', exact: true }).first()).toBeVisible();
  await page.goto('/login');
  await page.getByLabel('用户名').fill('BROWSER_USER');
  await page.getByLabel('密码').fill('wrong-password-long');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('用户名或密码错误');
  await page.getByLabel('密码').fill(password);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page).toHaveURL(`${origin}/`);
  await page.goto(threadUrl);
  await page.getByRole('button', { name: '删除主题' }).click();
  await expect(page).toHaveURL(`${origin}/games/730`);
  await expect(page.getByText('暂无主题')).toBeVisible();
  expect(errors).toEqual([]);
  expect(hydrationWarnings).toEqual([]);
});

test('administrator moderation and trusted client IP controls work', async ({ page }) => {
  const author = await page.request.post('/api/auth/register', { headers: { origin }, data: { username: 'browser_author', password } });
  expect(author.status()).toBe(201);
  const created = await page.request.post('/api/games/730/threads', { headers: { origin }, data: { title: 'Moderation test', body: 'Moderated body' } });
  expect(created.status()).toBe(201);
  const thread = await created.json();
  const reply = await page.request.post(`/api/threads/${thread.id}/replies`, { headers: { origin }, data: { body: 'Moderated reply' } });
  expect(reply.status()).toBe(201);
  const admin = await page.request.post('/api/auth/register', { headers: { origin }, data: { username: 'browser_admin', password } });
  expect(admin.status()).toBe(201);
  const account = await admin.json();
  if (!process.env.FORUM_TEST_DATABASE_URL) throw new Error('FORUM_TEST_DATABASE_URL is required');
  const client = new pg.Client({ connectionString: process.env.FORUM_TEST_DATABASE_URL });
  await client.connect();
  try {
    expect((await client.query('SELECT current_database() AS name')).rows[0].name).toBe('steam_forum_test');
    await client.query("UPDATE steam_forum.users SET role='admin' WHERE id=$1", [account.user.id]);
  } finally { await client.end(); }
  page.on('dialog', async dialog => { await dialog.accept(); });
  await page.goto(`/threads/${thread.id}`);
  await expect(page.locator('.account-name')).toContainText('管理员');
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.locator('.account-name .tag')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: '隐藏回复' }).click();
  await expect(page.locator('.reply-card')).toHaveCount(0);
  await page.getByRole('button', { name: '隐藏主题' }).click();
  await expect(page).toHaveURL(`${origin}/games/730`);
  await expect(page.getByText('暂无主题')).toBeVisible();

  // Changing forwarding headers must not create a new login quota.
  const statuses: number[] = [];
  for (let index = 1; index <= 11; index++) {
    const response = await page.request.post('/api/auth/login', {
      headers: { origin, 'x-forwarded-for': `192.0.2.${index}`,
        'x-steam-forum-client-ip': `198.51.100.${index}` },
      data: { username: 'forwarded_header_probe', password },
    });
    statuses.push(response.status());
  }
  expect(statuses.every(status => status === 401 || status === 429)).toBe(true);
  expect(statuses.at(-1)).toBe(429);
});
