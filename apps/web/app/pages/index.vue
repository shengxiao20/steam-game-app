<script setup lang="ts">
import type { Filters, Game, Page } from '@steam-forum/contracts';
import { formatCount, queryValue } from '~/utils/format';
const route = useRoute();
useHead({ title: '游戏目录 · Game Commons' });
const fields = reactive({ search: '', genre: '', platform: '', free: '', sort: 'reviews' });
watch(() => route.query, (query) => {
  for (const key of ['search', 'genre', 'platform', 'free'] as const) fields[key] = queryValue(query[key]);
  fields.sort = query.sort === undefined ? 'reviews' : queryValue(query.sort);
}, { immediate: true });
const { data: filters, error: filtersError, pending: filtersPending, refresh: refreshFilters } = await useApiFetch<Filters>('/api/games/filters', { key: 'game-filters' });
const { data: games, error, pending, refresh } = await useApiFetch<Page<Game>>('/api/games', { query: computed(() => route.query) });
async function search() {
  const query: Record<string, string> = {};
  for (const [key, value] of Object.entries(fields)) if (value !== '') query[key] = value;
  await navigateTo({ path: '/', query });
}
async function changePage(page: number) { await navigateTo({ path: '/', query: { ...route.query, page } }); }
</script>

<template>
  <section class="hero">
    <p class="eyebrow">EXPLORE. PLAY. DISCUSS.</p>
    <h1>找到你的游戏。<br><span>开始新的讨论。</span></h1>
    <p>从 Steam 数据集发现游戏，分享体验、攻略与问题。</p>
    <div class="hero-tags"><span>名称搜索</span><span>类型与平台筛选</span><span>每款游戏的讨论区</span></div>
  </section>
  <AsyncPanel :pending="filtersPending" :error="filtersError" @retry="refreshFilters()">
    <form v-if="filters" class="search-panel panel" @submit.prevent="search">
      <label class="search-field">搜索游戏<input v-model="fields.search" type="search" placeholder="输入至少 2 个字符" minlength="2" maxlength="100"></label>
      <label>类型<select v-model="fields.genre"><option value="">全部类型</option><option v-for="genre in filters.genres" :key="genre.id" :value="String(genre.id)">{{ genre.name }}</option></select></label>
      <label>平台<select v-model="fields.platform"><option value="">全部平台</option><option v-for="platform in filters.platforms" :key="platform.id" :value="String(platform.id)">{{ platform.name }}</option></select></label>
      <label>免费状态<select v-model="fields.free"><option value="">全部状态</option><option value="true">免费</option><option value="false">非免费</option></select></label>
      <label>排序<select v-model="fields.sort"><option value="reviews">评价数量</option><option value="name">游戏名称</option><option value="release">发行日期</option></select></label>
      <div class="search-actions"><button class="button">搜索</button><NuxtLink class="text-button" to="/">重置</NuxtLink></div>
    </form>
  </AsyncPanel>
  <section class="catalogue">
    <div class="section-heading"><h2>游戏目录</h2><span v-if="games" class="muted">{{ formatCount(games.total) }} 个匹配结果</span></div>
    <AsyncPanel :pending="pending" :error="error" @retry="refresh()">
      <template v-if="games">
        <div v-if="games.items.length" class="game-grid">
          <NuxtLink v-for="game in games.items" :key="game.steamAppid" :to="`/games/${game.steamAppid}`" class="game-card panel">
            <div class="game-card-top"><span class="game-letter" :style="{ '--game-hue': game.steamAppid % 360 }" aria-hidden="true">{{ game.name.slice(0, 1).toUpperCase() }}</span><span class="tag">{{ game.isFree ? '免费' : '非免费' }}</span></div>
            <h3>{{ game.name }}</h3><p class="muted">App {{ game.steamAppid }} · {{ game.isReleased ? game.releaseDate : '未发行' }}</p>
            <div class="game-stats"><span><strong>{{ formatCount(game.totalReviews) }}</strong> 来源评价</span><span><strong>{{ game.positivePercentage }}%</strong> 好评比例</span></div>
            <div class="game-card-bottom"><span>来源初始价格 ${{ game.sourceInitialPriceUsd }}</span><span>查看讨论 →</span></div>
          </NuxtLink>
        </div>
        <div v-else class="empty-state">没有匹配的游戏。请修改搜索词或筛选条件。</div>
        <PageNav :page="games.page" :limit="games.limit" :total="games.total" @change="changePage" />
      </template>
    </AsyncPanel>
  </section>
</template>
