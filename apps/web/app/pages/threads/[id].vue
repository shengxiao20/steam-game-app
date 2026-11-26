<script setup lang="ts">
import type { Page, Reply, Thread, ThreadInput } from '@steam-forum/contracts';
import { formatGameName, formatTime } from '~/utils/format';
const route = useRoute();
const { user } = useAuth();
const { pending: submitting, message, execute } = useAction();
const url = computed(() => `/api/threads/${route.params.id}`);
const { data: thread, pending, error, refresh } = await useApiFetch<Thread>(url);
const { data: replies, pending: repliesPending, error: repliesError, refresh: refreshReplies } = await useApiFetch<Page<Reply>>(() => `${url.value}/replies`, { query: computed(() => route.query) });
const editing = ref(false);
const replyFormVersion = ref(0);
useHead(() => ({ title: thread.value ? `${thread.value.title} · Game Commons` : '游戏讨论 · Game Commons' }));
async function changePage(page: number) { await navigateTo({ path: route.path, query: { ...route.query, page } }); }
async function reload() { await Promise.all([refresh(), refreshReplies()]); }
async function save(input: ThreadInput) {
  await execute(async () => { await $fetch(url.value, { method: 'PATCH', body: input }); editing.value = false; await refresh(); });
}
async function remove() {
  if (!thread.value) throw new Error('Thread data is missing');
  if (!window.confirm('确认删除这个主题？主题下的回复也将不可见。')) return;
  const appid = thread.value.steamAppid;
  await execute(async () => { await $fetch(url.value, { method: 'DELETE' }); await navigateTo(`/games/${appid}`); });
}
async function hide() {
  if (!thread.value) throw new Error('Thread data is missing');
  if (!window.confirm('确认隐藏这个主题？主题下的回复也将不可见。')) return;
  const appid = thread.value.steamAppid;
  await execute(async () => { await $fetch(`${url.value}/hide`, { method: 'POST' }); await navigateTo(`/games/${appid}`); });
}
async function reply(input: ThreadInput) {
  await execute(async () => {
    if (!replies.value) throw new Error('Reply page data is missing');
    const limit = replies.value.limit;
    await $fetch(`${url.value}/replies`, { method: 'POST', body: { body: input.body } });
    await refresh();
    if (!thread.value) throw new Error('Thread data is missing');
    replyFormVersion.value++;
    await changePage(Math.ceil(thread.value.replyCount / limit));
    await refreshReplies();
  });
}
</script>

<template>
  <AsyncPanel :pending="pending" :error="error" @retry="refresh()">
    <template v-if="thread">
      <NuxtLink class="back-link" :to="`/games/${thread.steamAppid}`"><AppIcon name="arrow-left" :size="16" />{{ formatGameName(thread.gameName, thread.steamAppid) }}</NuxtLink>
      <article class="thread-detail panel">
        <h1>{{ thread.title }}</h1>
        <div class="content-meta"><strong><AppIcon name="user" :size="15" />{{ thread.author.username }}</strong><time :datetime="thread.createdAt">{{ formatTime(thread.createdAt) }} UTC</time><span class="reply-count"><AppIcon name="message" :size="14" />{{ thread.replyCount }} 回复</span></div>
        <ContentForm v-if="editing" mode="thread" :initial-title="thread.title" :initial-body="thread.body" :pending="submitting" submit-label="保存主题" @submit="save" />
        <p v-else class="plain-text">{{ thread.body }}</p>
        <div class="content-actions">
          <template v-if="user?.id === thread.author.id">
            <button class="text-button" :disabled="submitting" @click="editing = !editing"><AppIcon :name="editing ? 'close' : 'edit'" :size="15" />{{ editing ? '取消编辑' : '编辑主题' }}</button>
            <button class="text-button danger" :disabled="submitting" @click="remove"><AppIcon name="trash" :size="15" />删除主题</button>
          </template>
          <button v-if="user?.role === 'admin'" class="text-button danger" :disabled="submitting" @click="hide"><AppIcon name="eye-off" :size="15" />隐藏主题</button>
        </div>
      </article>
      <p v-if="message" class="alert" role="alert">{{ message }}</p>
      <section class="replies-section"><div class="section-heading"><h2>回复</h2><span class="muted">最早优先</span></div><AsyncPanel :pending="repliesPending" :error="repliesError" @retry="refreshReplies()"><template v-if="replies"><div v-if="replies.items.length" class="reply-list"><ReplyCard v-for="item in replies.items" :key="item.id" :reply="item" @changed="reload" /></div><p v-else class="empty-state panel">暂无回复</p><PageNav :page="replies.page" :limit="replies.limit" :total="replies.total" @change="changePage" /></template></AsyncPanel></section>
      <section v-if="user && replies" class="panel reply-editor"><h2>参与讨论</h2><ContentForm :key="replyFormVersion" mode="reply" initial-title="" initial-body="" :pending="submitting" submit-label="发布回复" @submit="reply" /></section><p v-else-if="!user" class="empty-state panel"><NuxtLink to="/login">登录</NuxtLink>后回复。</p>
    </template>
  </AsyncPanel>
</template>
