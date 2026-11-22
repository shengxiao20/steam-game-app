<script setup lang="ts">
import { iconPaths, type IconName } from '~/utils/icons';
withDefaults(defineProps<{ name: IconName; size?: number }>(), { size: 18 });
</script>

<template>
  <svg class="app-icon" :width="size" :height="size" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"
    aria-hidden="true" focusable="false">
    <path v-for="path in iconPaths[name]" :key="path" :d="path" />
  </svg>
</template>
