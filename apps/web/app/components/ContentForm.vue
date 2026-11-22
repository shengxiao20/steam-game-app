<script setup lang="ts">
import type { ThreadInput } from '@steam-forum/contracts';
const props = defineProps<{ mode: 'thread' | 'reply'; initialTitle: string; initialBody: string; pending: boolean; submitLabel: string }>();
const emit = defineEmits<{ submit: [input: ThreadInput] }>();
const title = ref(props.initialTitle);
const body = ref(props.initialBody);
function submit() { emit('submit', { title: title.value, body: body.value }); }
</script>

<template>
  <form class="stack" @submit.prevent="submit">
    <label v-if="mode === 'thread'">主题标题<input v-model="title" required maxlength="120" placeholder="用一句话描述你的话题" :disabled="pending"></label>
    <label>正文<textarea v-model="body" required maxlength="10000" :rows="mode === 'thread' ? 10 : 5" placeholder="分享问题、攻略或体验。首版仅支持纯文本。" :disabled="pending" /></label>
    <div class="form-bottom"><span class="muted">{{ body.length.toLocaleString('zh-CN') }} / 10,000 字符 · 纯文本</span><button class="button" :disabled="pending">{{ pending ? '正在提交…' : submitLabel }}</button></div>
  </form>
</template>
