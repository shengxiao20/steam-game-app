<script setup lang="ts">
import { useId } from 'vue';
const props = defineProps<{ page: number; total: number; limit: number }>();
const emit = defineEmits<{ change: [page: number] }>();
const pages = computed(() => Math.max(1, Math.ceil(props.total / props.limit)));
const targetPage = ref(String(props.page));
const error = ref('');
const errorId = useId();
watch(() => [props.page, pages.value], () => {
  targetPage.value = String(props.page);
  error.value = '';
});
function jump() {
  const value = targetPage.value.trim();
  const page = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(page) || page < 1 || page > pages.value) {
    error.value = `请输入 1–${pages.value} 的整数页码`;
    return;
  }
  error.value = '';
  targetPage.value = String(page);
  emit('change', page);
}
</script>

<template>
  <nav v-if="total > 0" class="pagination" aria-label="分页">
    <button type="button" class="button subtle small" :disabled="page <= 1" @click="$emit('change', page - 1)"><AppIcon name="chevron-left" :size="15" />上一页</button>
    <form class="page-jump" novalidate @submit.prevent="jump">
      <label class="page-jump-label">第
        <input v-model="targetPage" type="text" inputmode="numeric" aria-label="页码" :aria-invalid="Boolean(error)"
          :aria-describedby="error ? errorId : undefined" autocomplete="off" @input="error = ''">
        / {{ pages }} 页
      </label>
      <button type="submit" class="button subtle small">跳转<AppIcon name="chevron-right" :size="15" /></button>
      <span class="page-jump-total">共 {{ total.toLocaleString('zh-CN') }} 条</span>
    </form>
    <button type="button" class="button subtle small" :disabled="page >= pages" @click="$emit('change', page + 1)">下一页<AppIcon name="chevron-right" :size="15" /></button>
    <p v-if="error" :id="errorId" class="pagination-error" role="alert">{{ error }}</p>
  </nav>
</template>
