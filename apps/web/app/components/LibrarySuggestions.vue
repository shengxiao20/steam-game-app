<script setup lang="ts">
import type { Suggestions } from '@steam-forum/contracts';
import { saveRecord } from '~/utils/library';
const { user } = useAuth();
const { pending: saving, message, execute } = useAction();
const { data, pending, error, refresh } = await useApiFetch<Suggestions>('/api/library/recommendations',
  { key: `recommendations-${user.value?.id}` });
const batch = ref(0);
const visible = computed(() => data.value?.items.slice(batch.value*8, batch.value*8+8) ?? []);
const notice = ref('');
function choose(id: number, status: 'wishlist' | 'ignored') {
  return execute(async () => {
    await saveRecord(id, { version: '0', status });
    notice.value = status === 'wishlist' ? '已加入愿望单' : '已从推荐中移除，可在「不感兴趣」中恢复';
    await refresh();
    if (!visible.value.length) batch.value = 0;
  });
}
</script>
<template>
  <AsyncPanel :pending="pending" :error="error" @retry="refresh()">
    <template v-if="data">
      <div class="panel lib-detail">
        <div class="section-heading">
          <h2>{{ data.personalized ? '你的游戏偏好' : '从高口碑游戏开始' }}</h2>
          <button v-if="data.items.length > 8" class="button small subtle" :disabled="saving"
            @click="batch = (batch+1) % Math.ceil(data.items.length/8)">换一批</button>
        </div>
        <div v-if="data.personalized" class="tag-list"><span v-for="item in data.preferences" :key="item" class="tag">{{ item }}</span></div>
        <span v-else class="muted">收藏、评分或浏览游戏后，这里会根据你的偏好推荐。</span>
        <p v-if="notice" role="status" class="muted">{{ notice }}</p>
        <p v-if="message" role="alert" class="alert">{{ message }}</p>
      </div>
      <div v-if="visible.length" class="game-grid">
        <article v-for="game in visible" :key="game.steamAppid" class="lib-card panel">
          <GameCard :game="game" />
          <div class="library-actions">
            <strong class="lib-score">{{ data.personalized ? '匹配度' : '口碑分' }} {{ game.score }} / 100</strong>
            <span class="muted">{{ game.reasons.join('、') }}</span>
            <div class="lib-line">
              <button class="button small" :disabled="saving" @click="choose(game.steamAppid,'wishlist')">加入愿望单</button>
              <button class="text-button" :disabled="saving" @click="choose(game.steamAppid,'ignored')">不感兴趣</button>
            </div>
          </div>
        </article>
      </div>
      <div v-else class="empty-state">暂无更多推荐</div>
    </template>
  </AsyncPanel>
</template>
