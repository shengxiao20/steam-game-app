<script setup lang="ts">
import type { GameDetail, Page, ThreadSummary } from '@steam-forum/contracts';
import { formatCount, formatTime } from '~/utils/format';
const route = useRoute();
const { user } = useAuth();
const url = computed(() => `/api/games/${route.params.appid}`);
const { data: game, error, pending, refresh } = await useApiFetch<GameDetail>(url);
const { data: threads, error: threadsError, pending: threadsPending, refresh: refreshThreads } = await useApiFetch<Page<ThreadSummary>>(() => `${url.value}/threads`, { query: computed(() => route.query) });
useHead(() => ({ title: game.value ? `${game.value.name} · Game Commons` : '游戏详情 · Game Commons' }));
const attributes = computed(() => {
  if (!game.value) return [];
  return [
    { label: '开发商', items: game.value.developers }, { label: '发行商', items: game.value.publishers },
    { label: '类型', items: game.value.genres }, { label: '平台', items: game.value.platforms },
    { label: 'Steam 功能', items: game.value.categories },
  ];
});
async function changePage(page: number) { await navigateTo({ path: route.path, query: { ...route.query, page } }); }
</script>

<template>
  <NuxtLink class="back-link" to="/"><AppIcon name="arrow-left" :size="16" />游戏目录</NuxtLink>
  <AsyncPanel :pending="pending" :error="error" @retry="refresh()">
    <template v-if="game">
      <section class="game-heading"><div><p class="eyebrow">STEAM APP {{ game.steamAppid }}</p><h1>{{ game.name }}</h1><p class="muted">{{ game.isReleased ? `发行日期 ${game.releaseDate}` : '未发行' }}</p></div><a class="button subtle" :href="`https://store.steampowered.com/app/${game.steamAppid}/`" target="_blank" rel="noopener noreferrer">在 Steam 查看<AppIcon name="external" :size="15" /></a></section>
      <div class="detail-grid">
        <section class="panel detail-panel"><h2>游戏信息</h2><dl class="attributes"><div v-for="attribute in attributes" :key="attribute.label"><dt>{{ attribute.label }}</dt><dd><div v-if="attribute.items.length" class="tag-list"><span v-for="item in attribute.items" :key="item" class="tag">{{ item }}</span></div><span v-else class="muted">—</span></dd></div><div><dt>成就数量</dt><dd>{{ formatCount(game.achievementCount) }}</dd></div></dl></section>
        <section class="panel detail-panel source-panel"><h2>评价与价格</h2><div class="review-number">{{ game.positivePercentage }}<small>% 好评</small></div><p>{{ game.reviewScoreDescription }} · {{ formatCount(game.totalReviews) }} 条评价</p><dl class="source-stats"><div><dt>正面 / 负面</dt><dd>{{ formatCount(game.positiveReviews) }} / {{ formatCount(game.negativeReviews) }}</dd></div><div><dt>免费标记</dt><dd>{{ game.isFree ? '免费' : '非免费' }}</dd></div><div><dt>初始价格（USD）</dt><dd>${{ game.sourceInitialPriceUsd }}</dd></div><div><dt>Metacritic</dt><dd>{{ game.metacriticScore }}</dd></div></dl><p class="field-help">Steam 数据集中的评价与初始价格。</p></section>
      </div>
      <details v-if="game.additionalContent.length" class="panel additional-content"><summary>附加内容名称 · {{ formatCount(game.additionalContent.length) }} 条</summary><ol><li v-for="(name, index) in game.additionalContent" :key="index">{{ name }}</li></ol></details>
      <section class="discussion-section">
        <div class="section-heading"><div><h2>游戏讨论</h2><p class="muted">交流攻略、体验和问题。</p></div><NuxtLink v-if="user" class="button" :to="`/games/${game.steamAppid}/new`"><AppIcon name="plus" :size="16" />发布主题</NuxtLink><NuxtLink v-else class="button subtle" to="/login">登录后发帖</NuxtLink></div>
        <AsyncPanel :pending="threadsPending" :error="threadsError" @retry="refreshThreads()">
          <template v-if="threads"><div v-if="threads.items.length" class="thread-list panel"><NuxtLink v-for="thread in threads.items" :key="thread.id" :to="`/threads/${thread.id}`" class="thread-row"><div><h3>{{ thread.title }}</h3><p class="muted">{{ thread.author.username }} · {{ formatTime(thread.createdAt) }} UTC</p></div><span class="reply-count"><AppIcon name="message" :size="14" />{{ thread.replyCount }} 回复</span></NuxtLink></div><div v-else class="empty-state panel">暂无主题</div><PageNav :page="threads.page" :limit="threads.limit" :total="threads.total" @change="changePage" /></template>
        </AsyncPanel>
      </section>
    </template>
  </AsyncPanel>
</template>
