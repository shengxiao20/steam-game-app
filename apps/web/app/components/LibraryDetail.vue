<script setup lang="ts">
import type { LibraryRecord } from '@steam-forum/contracts';
const props = defineProps<{ appid: number }>();
const { user } = useAuth();
const { data, pending, error, refresh } = await useApiFetch<LibraryRecord>(`/api/library/games/${props.appid}`,
  { key: `record-${user.value?.id}-${props.appid}` });
const historyFailed = ref(false);
onMounted(async () => {
  try { await $fetch(`/api/library/history/${props.appid}`, { method: 'POST' }); }
  catch { historyFailed.value = true; }
});
</script>
<template>
  <section class="panel lib-detail">
    <div class="section-heading"><h2>我的游戏记录</h2><NuxtLink to="/library">我的游戏库 →</NuxtLink></div>
    <AsyncPanel :pending="pending" :error="error" @retry="refresh()">
      <LibraryActions v-if="data" :record="data" expanded @saved="data = $event" />
    </AsyncPanel>
    <small v-if="historyFailed" class="muted">本次浏览未记录</small>
  </section>
</template>
