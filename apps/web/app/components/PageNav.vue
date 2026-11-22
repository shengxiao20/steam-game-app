<script setup lang="ts">
const props = defineProps<{ page: number; total: number; limit: number }>();
defineEmits<{ change: [page: number] }>();
const pages = computed(() => Math.max(1, Math.ceil(props.total / props.limit)));
</script>

<template>
  <nav v-if="total > 0" class="pagination" aria-label="分页">
    <button class="button subtle small" :disabled="page <= 1" @click="$emit('change', page - 1)"><AppIcon name="chevron-left" :size="15" />上一页</button>
    <span>第 {{ page }} / {{ pages }} 页 · 共 {{ total.toLocaleString('zh-CN') }} 条</span>
    <button class="button subtle small" :disabled="page >= pages" @click="$emit('change', page + 1)">下一页<AppIcon name="chevron-right" :size="15" /></button>
  </nav>
</template>
