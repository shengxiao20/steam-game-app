<script setup lang="ts">
import type { Filters, LibraryPage } from '@steam-forum/contracts';
import { progressLabels } from '~/utils/library';
import { formatTime } from '~/utils/format';
const props = defineProps<{ tab: string }>();
const { user } = useAuth();
const { pending: clearing, message, execute } = useAction();
const labels = { owned:'已拥有', playing:'在玩', completed:'已通关', wishlist:'愿望单', favorite:'收藏' };
const fields = reactive({ search:'', progress:'', genre:'', platform:'', sort:'updated' });
const search = ref('');
const page = ref(1);
const filters = computed(() => ({ search: search.value || undefined, progress: fields.progress || undefined,
  genre: fields.genre || undefined, platform: fields.platform || undefined, sort: fields.sort }));
watch(filters, () => { page.value = 1 }, { flush: 'sync' });
const { data: options } = await useApiFetch<Filters>('/api/games/filters', { key: 'game-filters' });
const { data, pending, error, refresh } = await useApiFetch<LibraryPage>('/api/library', {
  key: `library-${user.value?.id}-${props.tab}`,
  query: computed(() => ({ ...filters.value, tab: props.tab, page:page.value, limit:12 })),
});
async function reload() {
  await refresh();
  if (!data.value?.items.length && page.value > 1) page.value--;
}
function clearHistory() {
  if (confirm('清空全部浏览历史？游戏库和评分将保留。')) execute(async () => {
    await $fetch('/api/library/history', { method: 'DELETE' });
    await reload();
  });
}
function reset() {
  Object.assign(fields, { search:'', progress:'', genre:'', platform:'', sort:'updated' });
  search.value = '';
  page.value = 1;
}
</script>

<template>
  <div v-if="data" class="lib-stats panel">
    <div v-for="(label,key) in labels" :key="key"><span>{{ label }}</span><strong>{{ data.stats[key] }}</strong></div>
  </div>
  <form class="lib-line lib-filters" @submit.prevent="search = fields.search.trim()">
    <label>搜索我的游戏<input v-model="fields.search" type="search" maxlength="100" placeholder="输入游戏名称" @search="search = fields.search.trim()"></label>
    <label v-if="tab !== 'wishlist' && tab !== 'ignored'">游玩进度<select v-model="fields.progress">
      <option value="">全部进度</option><option v-for="(label,key) in progressLabels" :key="key" :value="key">{{ label }}</option>
    </select></label>
    <label>类型<select v-model="fields.genre"><option value="">全部类型</option>
      <option v-for="g in options?.genres" :key="g.id" :value="String(g.id)">{{ g.name }}</option></select></label>
    <label>平台<select v-model="fields.platform"><option value="">全部平台</option>
      <option v-for="p in options?.platforms" :key="p.id" :value="String(p.id)">{{ p.name }}</option></select></label>
    <label>排序<select v-model="fields.sort"><option value="updated">{{ tab === 'history' ? '最近浏览' : '最近更新' }}</option>
      <option value="added">加入时间</option><option value="rating">个人评分</option><option value="positive">好评率</option>
    </select></label>
    <button class="button">搜索</button><button type="button" class="text-button" @click="reset">重置</button>
  </form>
  <div class="section-heading">
    <span class="muted">{{ data?.total ?? 0 }} 个匹配结果</span>
    <button v-if="tab === 'history'" class="text-button danger" :disabled="clearing" @click="clearHistory">清空浏览历史</button>
  </div>
  <p v-if="message" role="alert" class="alert">{{ message }}</p>
  <AsyncPanel :pending="pending" :error="error" @retry="refresh()">
    <template v-if="data">
      <div v-if="data.items.length" class="game-grid">
        <article v-for="game in data.items" :key="game.steamAppid" class="lib-card panel">
          <GameCard :game="game" />
          <small v-if="tab === 'history' && game.lastViewedAt" class="muted lib-view">{{ formatTime(game.lastViewedAt) }} · 浏览 {{ game.viewCount }} 次</small>
          <LibraryActions :record="game" @saved="reload" />
        </article>
      </div>
      <div v-else class="empty-state">这里还没有符合条件的游戏。<NuxtLink to="/">探索游戏目录 →</NuxtLink></div>
      <PageNav :page="data.page" :total="data.total" :limit="data.limit" @change="page = $event" />
    </template>
  </AsyncPanel>
</template>
