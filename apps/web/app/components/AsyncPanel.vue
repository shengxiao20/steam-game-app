<script setup lang="ts">
import { errorMessage } from '~/utils/format';
defineProps<{ pending: boolean; error: Error | null | undefined }>();
defineEmits<{ retry: [] }>();
</script>

<template>
  <div v-if="pending" class="empty-state" role="status">正在加载…</div>
  <div v-else-if="error" class="alert" role="alert"><p>{{ errorMessage(error) }}</p><button class="button small" @click="$emit('retry')"><AppIcon name="reset" :size="15" />重试</button></div>
  <slot v-else />
</template>
