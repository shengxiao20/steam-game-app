<script setup lang="ts">
import type { Game } from '@steam-forum/contracts';
import { formatCount } from '~/utils/format';
defineProps<{ game: Game }>();
</script>

<template>
  <NuxtLink :to="`/games/${game.steamAppid}`" class="game-card panel">
    <div class="game-card-title">
      <h3 :title="game.name">{{ game.name }}</h3>
      <span class="tag" :class="{ 'tag-free': game.isFree }">{{ game.isFree ? '免费' : '非免费' }}</span>
    </div>
    <p class="game-meta">
      <span>App {{ game.steamAppid }}</span>
      <span><AppIcon name="calendar" :size="13" />{{ game.isReleased ? game.releaseDate : '未发行' }}</span>
    </p>
    <div class="game-stats">
      <div><span>Steam 评价</span><strong>{{ formatCount(game.totalReviews) }}</strong></div>
      <div><span>好评率</span><strong>{{ game.positivePercentage }}%</strong></div>
    </div>
    <div class="game-card-bottom">
      <span>初始价 <strong>${{ game.sourceInitialPriceUsd }}</strong></span>
      <span class="card-action">讨论<AppIcon name="chevron-right" :size="15" /></span>
    </div>
  </NuxtLink>
</template>
