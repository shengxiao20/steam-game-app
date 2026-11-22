<script setup lang="ts">
import type { Reply, ThreadInput } from '@steam-forum/contracts';
import { formatTime } from '~/utils/format';
const props = defineProps<{ reply: Reply }>();
const emit = defineEmits<{ changed: [] }>();
const { user } = useAuth();
const { pending, message, execute } = useAction();
const editing = ref(false);
async function save(input: ThreadInput) {
  await execute(async () => {
    await $fetch(`/api/replies/${props.reply.id}`, { method: 'PATCH', body: { body: input.body } });
    editing.value = false;
    emit('changed');
  });
}
async function remove() {
  if (!window.confirm('确认删除这条回复？')) return;
  await execute(async () => { await $fetch(`/api/replies/${props.reply.id}`, { method: 'DELETE' }); emit('changed'); });
}
async function hide() {
  if (!window.confirm('确认隐藏这条回复？')) return;
  await execute(async () => { await $fetch(`/api/replies/${props.reply.id}/hide`, { method: 'POST' }); emit('changed'); });
}
</script>

<template>
  <article class="reply-card panel">
    <header class="content-meta"><strong>{{ reply.author.username }}</strong><time :datetime="reply.createdAt">{{ formatTime(reply.createdAt) }} UTC</time></header>
    <ContentForm v-if="editing" mode="reply" initial-title="" :initial-body="reply.body" :pending="pending" submit-label="保存回复" @submit="save" />
    <p v-else class="plain-text">{{ reply.body }}</p>
    <p v-if="message" class="alert" role="alert">{{ message }}</p>
    <div class="content-actions">
      <template v-if="user?.id === reply.author.id"><button class="text-button" :disabled="pending" @click="editing = !editing">{{ editing ? '取消编辑' : '编辑回复' }}</button><button class="text-button danger" :disabled="pending" @click="remove">删除回复</button></template>
      <button v-if="user?.role === 'admin'" class="text-button danger" :disabled="pending" @click="hide">隐藏回复</button>
    </div>
  </article>
</template>
