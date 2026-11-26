<script setup lang="ts">
import type { Game } from '@steam-forum/contracts';
import { formatCount, formatFree, formatGameName, formatPercent, formatPrice } from '~/utils/format';
defineProps<{ game: Game }>();
</script>

<template>
  <NuxtLink :to="`/games/${game.steamAppid}`" class="game-card panel">
    <div class="game-card-title">
      <h3 :title="formatGameName(game.name, game.steamAppid)">{{ formatGameName(game.name, game.steamAppid) }}</h3>
      <span class="tag" :class="{ 'tag-free': game.isFree === true }">{{ formatFree(game.isFree) }}</span>
    </div>
    <p class="game-meta">
      <span>App {{ game.steamAppid }}</span>
      <span><AppIcon name="calendar" :size="13" />{{ game.releaseDate === null ? '日期未提供' : game.releaseDate }}</span>
    </p>
    <div class="game-stats">
      <div><span>Steam 评价</span><strong>{{ formatCount(game.totalReviews) }}</strong></div>
      <div><span>好评率</span><strong>{{ formatPercent(game.positivePercentage) }}</strong></div>
    </div>
    <div class="game-card-bottom">
      <span>来源价 <strong>{{ formatPrice(game.sourcePrice, game.sourcePriceCurrency) }}</strong></span>
      <span class="card-action">讨论<AppIcon name="chevron-right" :size="15" /></span>
    </div>
  </NuxtLink>
</template>
