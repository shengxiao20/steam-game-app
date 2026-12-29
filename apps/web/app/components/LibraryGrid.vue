<script setup lang="ts">
import type { Game, LibraryRecord } from '@steam-forum/contracts';
const props = defineProps<{ games: Game[] }>();
const { user } = useAuth();
const ids = computed(() => props.games.map(g => g.steamAppid).join(','));
const { data, error, refresh } = await useApiFetch<LibraryRecord[]>('/api/library/games', {
  key: `catalogue-library-${user.value?.id}`, query: computed(() => ({ ids: ids.value })),
});
const records = computed(() => new Map(data.value?.map(r => [r.steamAppid,r])));
function replace(row: LibraryRecord) {
  if (data.value) data.value = data.value.map(r => r.steamAppid === row.steamAppid ? row : r);
}
</script>
<template>
  <p v-if="error" class="alert">游戏库状态加载失败 <button class="text-button" @click="refresh()">重试</button></p>
  <div class="game-grid">
    <article v-for="game in games" :key="game.steamAppid" class="lib-card panel">
      <GameCard :game="game" />
      <LibraryActions v-if="records.has(game.steamAppid)" :record="records.get(game.steamAppid)!" compact @saved="replace" />
    </article>
  </div>
</template>
