<script setup lang="ts">
import type { NamedItem } from '@steam-forum/contracts';
defineProps<{ genres: NamedItem[] }>();
const selected = defineModel<string[]>({ required: true });
</script>

<template>
  <fieldset class="genre-filter" aria-describedby="genre-filter-help">
    <legend>类型（可多选）</legend>
    <div class="genre-filter-heading">
      <p id="genre-filter-help" class="field-help">同时匹配所有已选类型；不选则显示全部类型。</p>
      <button type="button" class="text-button" :disabled="selected.length === 0" @click="selected = []">清空类型<span v-if="selected.length">（{{ selected.length }}）</span></button>
    </div>
    <div class="genre-options">
      <label v-for="genre in genres" :key="genre.id" class="genre-option" :class="{ 'is-selected': selected.includes(String(genre.id)) }">
        <input v-model="selected" type="checkbox" :value="String(genre.id)">
        <span>{{ genre.name }}</span>
      </label>
    </div>
  </fieldset>
</template>
