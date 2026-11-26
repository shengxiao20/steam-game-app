<script setup lang="ts">
import type { SourceReview } from '@steam-forum/contracts';
defineProps<{ review: SourceReview | null }>();
</script>

<template>
  <section class="panel detail-panel source-review-panel">
    <h2>来源评测摘录</h2>
    <p class="field-help">数据集中的媒体或创作者评测摘录，按游戏保存。</p>
    <p v-if="review?.text" class="plain-text source-review-text">{{ review.text }}</p>
    <p v-else class="muted">未提供评测文本</p>
    <p v-if="review" class="field-help">数据来源：{{ review.sourceFile }}</p>
  </section>
</template>
