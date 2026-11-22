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
const { data: games, error, pending, refresh } = await useApiFetch<Page<Game>>('/api/games', { query: computed(() => ({ limit: 24, ...route.query })) });
async function search() {
  const query: Record<string, string> = {};
  for (const [key, value] of Object.entries(fields)) if (value !== '') query[key] = value;
  await navigateTo({ path: '/', query });
}
async function changePage(page: number) { await navigateTo({ path: '/', query: { ...route.query, page } }); }
</script>

<template>
  <section class="hero">
    <h1>游戏目录</h1>
    <p>发现游戏，交流攻略与体验。</p>
  </section>
  <AsyncPanel :pending="filtersPending" :error="filtersError" @retry="refreshFilters()">
    <form v-if="filters" class="search-panel panel" @submit.prevent="search">
      <label class="search-field">搜索游戏
        <span class="input-control"><AppIcon name="search" :size="16" /><input v-model="fields.search" type="search" placeholder="输入至少 2 个字符" minlength="2" maxlength="100"></span>
      </label>
      <label>类型<span class="select-control"><select v-model="fields.genre"><option value="">全部类型</option><option v-for="genre in filters.genres" :key="genre.id" :value="String(genre.id)">{{ genre.name }}</option></select><AppIcon name="chevron-down" :size="15" /></span></label>
      <label>平台<span class="select-control"><select v-model="fields.platform"><option value="">全部平台</option><option v-for="platform in filters.platforms" :key="platform.id" :value="String(platform.id)">{{ platform.name }}</option></select><AppIcon name="chevron-down" :size="15" /></span></label>
      <label>免费状态<span class="select-control"><select v-model="fields.free"><option value="">全部状态</option><option value="true">免费</option><option value="false">非免费</option></select><AppIcon name="chevron-down" :size="15" /></span></label>
      <label>排序<span class="select-control"><select v-model="fields.sort"><option value="reviews">评价数量</option><option value="name">游戏名称</option><option value="release">发行日期</option></select><AppIcon name="chevron-down" :size="15" /></span></label>
      <div class="search-actions"><button class="button"><AppIcon name="search" :size="15" />搜索</button><NuxtLink class="text-button" to="/"><AppIcon name="reset" :size="15" />重置</NuxtLink></div>
    </form>
  </AsyncPanel>
  <section class="catalogue">
    <div class="section-heading"><h2>游戏列表</h2><span v-if="games" class="muted">{{ formatCount(games.total) }} 个匹配结果</span></div>
    <AsyncPanel :pending="pending" :error="error" @retry="refresh()">
      <template v-if="games">
        <div v-if="games.items.length" class="game-grid">
          <GameCard v-for="game in games.items" :key="game.steamAppid" :game="game" />
        </div>
        <div v-else class="empty-state">暂无匹配游戏</div>
        <PageNav :page="games.page" :limit="games.limit" :total="games.total" @change="changePage" />
      </template>
    </AsyncPanel>
  </section>
</template>
