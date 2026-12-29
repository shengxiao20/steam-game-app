<script setup lang="ts">
import type { LibraryInput, LibraryRecord } from '@steam-forum/contracts';
import { progressLabels, removeRecord, saveRecord, statusLabels } from '~/utils/library';

const props = defineProps<{ record: LibraryRecord; compact?: boolean; expanded?: boolean }>();
const emit = defineEmits<{ saved: [record: LibraryRecord] }>();
const { pending, message, execute } = useAction();
const editing = ref(props.expanded);
const notice = ref('');
const note = ref('');
const rating = ref<number | null>(null);
const progress = ref<keyof typeof progressLabels>('backlog');
watch(() => props.record, record => {
  note.value = record.note;
  rating.value = record.rating;
  progress.value = record.progress ?? 'backlog';
}, { immediate: true });

const dirty = computed(() => note.value !== props.record.note || rating.value !== props.record.rating
  || progress.value !== (props.record.progress ?? 'backlog'));
function toggleFavorite() {
  if (dirty.value && !confirm('同时保存当前修改并切换收藏状态？')) return;
  return save({ ...edits(), status: props.record.status ?? 'wishlist', favorite: !props.record.favorite });
}
function save(input: Omit<LibraryInput, 'version'>) {
  notice.value = '';
  return execute(async () => {
    const row = props.record;
    const result = await saveRecord(row.steamAppid, { ...input, version: row.version });
    notice.value = '已保存';
    emit('saved', result);
  });
}
function remove(ratingOnly = false) {
  if (!confirm(ratingOnly ? '删除这款游戏的个人评分？' : '移除这条记录？进度、收藏和笔记会一并清除，个人评分将保留。')) return;
  notice.value = '';
  return execute(async () => {
    emit('saved', await removeRecord(props.record, ratingOnly));
    notice.value = '已移除';
  });
}
function edits() {
  return { note: note.value, ...(props.record.status === 'owned' ? { progress: progress.value, rating: rating.value } : {}) };
}
</script>

<template>
  <div class="library-actions">
    <div v-if="!compact && (record.status || record.rating)" class="lib-line muted">
      <span v-if="record.status">{{ statusLabels[record.status] }}</span>
      <span v-if="record.progress">{{ progressLabels[record.progress] }}</span>
      <strong v-if="record.rating">我的评分 {{ record.rating }}/10</strong>
      <span v-if="record.completedAt">通关于 {{ String(record.completedAt).slice(0, 10) }}</span>
    </div>
    <div class="lib-line">
      <button v-if="record.status !== 'owned'" class="button small" :disabled="pending"
        @click="save({ status: 'owned', note })">{{ record.status === 'wishlist' ? '转入游戏库' : '加入游戏库' }}</button>
      <NuxtLink v-else-if="compact" class="button small subtle" to="/library">已拥有</NuxtLink>
      <button v-if="!compact && !record.status" class="button small subtle" :disabled="pending"
        @click="save({status:'wishlist'})">加入愿望单</button>
      <button v-if="record.status !== 'ignored'" class="button small subtle" :disabled="pending"
        :aria-pressed="record.favorite" :title="record.status ? '切换收藏' : '收藏并加入愿望单'"
        @click="toggleFavorite">
        {{ record.favorite ? '★ 已收藏' : '☆ 收藏' }}
      </button>
      <button v-if="!compact && record.status && record.status !== 'ignored' && !expanded"
        class="text-button" @click="editing = !editing">{{ editing ? '收起' : '编辑' }}</button>
      <button v-if="!compact && record.status" class="text-button danger" :disabled="pending" @click="remove()">
        {{ record.status === 'ignored' ? '取消忽略' : '移除' }}
      </button>
      <button v-if="!compact && record.rating && record.status !== 'owned'" class="text-button danger"
        :disabled="pending" @click="remove(true)">删除评分</button>
    </div>
    <span v-if="!compact && !record.status" class="muted">首次收藏会同时加入愿望单。</span>
    <form v-if="!compact && editing && (record.status === 'owned' || record.status === 'wishlist')"
      class="lib-editor" @submit.prevent="save(edits())">
      <div v-if="record.status === 'owned'" class="lib-line">
        <label>游玩进度<select v-model="progress"><option v-for="(label, key) in progressLabels" :key="key" :value="key">{{ label }}</option></select></label>
        <label>个人评分<select v-model="rating"><option :value="null">未评分</option><option v-for="n in 10" :key="n" :value="n">{{ n }} 分</option></select></label>
      </div>
      <label>私人笔记<textarea v-model="note" maxlength="1000" rows="2" placeholder="记录下一次想做的事…" /></label>
      <div class="lib-line"><button class="button small" :disabled="pending">保存记录</button><span class="muted">{{ note.length }} / 1000</span></div>
    </form>
    <p v-if="message" class="alert" role="alert">{{ message }}</p>
    <span v-else-if="notice && !compact" role="status" class="muted">{{ notice }}</span>
  </div>
</template>
