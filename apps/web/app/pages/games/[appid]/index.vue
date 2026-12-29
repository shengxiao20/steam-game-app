<script setup lang="ts">
import type { GameDetail, Page, ThreadSummary } from '@steam-forum/contracts';
import { formatCount, formatFree, formatGameName, formatPercent, formatPrice, formatTime, formatUserTags } from '~/utils/format';
const route = useRoute();
const { user } = useAuth();
const url = computed(() => `/api/games/${route.params.appid}`);
const { data: game, error, pending, refresh } = await useApiFetch<GameDetail>(url);
const { data: threads, error: threadsError, pending: threadsPending, refresh: refreshThreads } = await useApiFetch<Page<ThreadSummary>>(() => `${url.value}/threads`, { query: computed(() => route.query) });
useHead(() => ({ title: game.value ? `${formatGameName(game.value.name, game.value.steamAppid)} · Game Commons` : '游戏详情 · Game Commons' }));
const attributes = computed(() => {
  if (!game.value) return [];
  return [
    { label: '开发商', items: game.value.developers }, { label: '发行商', items: game.value.publishers },
    { label: '类型', items: game.value.genres }, { label: '平台', items: game.value.platforms },
    { label: 'Steam 功能', items: game.value.categories },
    { label: '用户标签', items: formatUserTags(game.value.tags) },
  ];
});
async function changePage(page: number) { await navigateTo({ path: route.path, query: { ...route.query, page } }); }
</script>

<template>
  <NuxtLink class="back-link" to="/"><AppIcon name="arrow-left" :size="16" />游戏目录</NuxtLink>
  <AsyncPanel :pending="pending" :error="error" @retry="refresh()">
    <template v-if="game">
      <section class="game-heading"><div><p class="eyebrow">STEAM APP {{ game.steamAppid }}</p><h1>{{ formatGameName(game.name, game.steamAppid) }}</h1><p class="muted">{{ game.releaseDate === null ? '发行日期未提供' : `来源发行日期 ${game.releaseDate}` }} · 发行状态未提供</p></div><a class="button subtle" :href="`https://store.steampowered.com/app/${game.steamAppid}/`" target="_blank" rel="noopener noreferrer">在 Steam 查看<AppIcon name="external" :size="15" /></a></section>
      <LibraryDetail v-if="user" :key="user.id + game.steamAppid" :appid="game.steamAppid" />
      <NuxtLink v-else class="back-link" to="/login">登录后管理游戏库、评分和笔记 →</NuxtLink>
      <div class="detail-grid">
        <section class="panel detail-panel"><h2>游戏信息</h2><dl class="attributes"><div v-for="attribute in attributes" :key="attribute.label"><dt>{{ attribute.label }}</dt><dd><div v-if="attribute.items.length" class="tag-list"><span v-for="item in attribute.items" :key="item" class="tag">{{ item }}</span></div><span v-else class="muted">未提供</span></dd></div><div><dt>成就数量</dt><dd>{{ formatCount(game.achievementCount) }}</dd></div><div><dt>附加内容数</dt><dd>{{ formatCount(game.dlcCount) }}</dd></div></dl></section>
        <section class="panel detail-panel source-panel"><h2>评价与价格</h2><div class="review-number">{{ formatPercent(game.positivePercentage) }}<small>好评率</small></div><p>{{ formatCount(game.totalReviews) }} 条评价</p><dl class="source-stats"><div><dt>正面 / 负面</dt><dd>{{ formatCount(game.positiveReviews) }} / {{ formatCount(game.negativeReviews) }}</dd></div><div><dt>免费标记</dt><dd>{{ formatFree(game.isFree) }}</dd></div><div><dt>来源价格</dt><dd>{{ formatPrice(game.sourcePrice, game.sourcePriceCurrency) }}</dd></div><div><dt>Metacritic</dt><dd>{{ formatCount(game.metacriticScore) }}</dd></div></dl><p class="field-help">价格和日期来自数据集。币种与实际发行状态未提供；好评率按正负评价数量计算。</p></section>
      </div>
      <SourceReviewPanel :review="game.sourceReview" />
      <section class="discussion-section">
        <div class="section-heading"><div><h2>游戏讨论</h2><p class="muted">交流攻略、体验和问题。</p></div><NuxtLink v-if="user" class="button" :to="`/games/${game.steamAppid}/new`"><AppIcon name="plus" :size="16" />发布主题</NuxtLink><NuxtLink v-else class="button subtle" to="/login">登录后发帖</NuxtLink></div>
        <AsyncPanel :pending="threadsPending" :error="threadsError" @retry="refreshThreads()">
          <template v-if="threads"><div v-if="threads.items.length" class="thread-list panel"><NuxtLink v-for="thread in threads.items" :key="thread.id" :to="`/threads/${thread.id}`" class="thread-row"><div><h3>{{ thread.title }}</h3><p class="muted">{{ thread.author.username }} · {{ formatTime(thread.createdAt) }} UTC</p></div><span class="reply-count"><AppIcon name="message" :size="14" />{{ thread.replyCount }} 回复</span></NuxtLink></div><div v-else class="empty-state panel">暂无主题</div><PageNav :page="threads.page" :limit="threads.limit" :total="threads.total" @change="changePage" /></template>
        </AsyncPanel>
      </section>
    </template>
  </AsyncPanel>
</template>
