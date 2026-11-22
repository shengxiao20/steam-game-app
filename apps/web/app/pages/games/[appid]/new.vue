<script setup lang="ts">
import type { GameDetail, Thread, ThreadInput } from '@steam-forum/contracts';
const route = useRoute();
const { user } = useAuth();
const { pending: submitting, message, execute } = useAction();
const { data: game, pending, error, refresh } = await useApiFetch<GameDetail>(() => `/api/games/${route.params.appid}`);
useHead({ title: '发布主题 · Game Commons' });
async function submit(input: ThreadInput) {
  await execute(async () => {
    const thread = await $fetch<Thread>(`/api/games/${route.params.appid}/threads`, { method: 'POST', body: input });
    await navigateTo(`/threads/${thread.id}`);
  });
}
</script>

<template>
  <NuxtLink class="back-link" :to="`/games/${route.params.appid}`">← 返回游戏讨论</NuxtLink>
  <AsyncPanel :pending="pending" :error="error" @retry="refresh()">
    <section v-if="game" class="editor-page panel"><p class="eyebrow">NEW DISCUSSION</p><h1>发布主题</h1><p class="muted">{{ game.name }}</p><template v-if="user"><p v-if="message" class="alert" role="alert">{{ message }}</p><ContentForm mode="thread" initial-title="" initial-body="" :pending="submitting" submit-label="发布主题" @submit="submit" /></template><p v-else class="empty-state">请先 <NuxtLink to="/login">登录</NuxtLink>，再发布主题。</p></section>
  </AsyncPanel>
</template>
