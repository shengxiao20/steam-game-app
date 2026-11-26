<script setup lang="ts">
import type { GenreOption } from '@steam-forum/contracts';
defineProps<{ genres: GenreOption[] }>();
const selected = defineModel<string[]>({ required: true });
function isSelected(genre: GenreOption) {
  return genre.ids.some(id => selected.value.includes(String(id)));
}
function toggle(genre: GenreOption, event: Event) {
  const ids = new Set(genre.ids.map(String));
  const next = selected.value.filter(id => !ids.has(id));
  if ((event.target as HTMLInputElement).checked) next.push(String(genre.id));
  selected.value = next;
}
</script>

<template>
  <fieldset class="genre-filter" aria-describedby="genre-filter-help">
    <legend>类型（可多选）</legend>
    <div class="genre-filter-heading">
      <p id="genre-filter-help" class="field-help">同时匹配所有已选类型；不选则显示全部类型。</p>
      <button type="button" class="text-button" :disabled="selected.length === 0" @click="selected = []">清空类型<span v-if="selected.length">（{{ selected.length }}）</span></button>
    </div>
    <div class="genre-options">
      <label v-for="genre in genres" :key="genre.id" class="genre-option" :class="{ 'is-selected': isSelected(genre) }">
        <input type="checkbox" :checked="isSelected(genre)" @change="toggle(genre, $event)">
        <span>{{ genre.name }}</span>
      </label>
    </div>
  </fieldset>
</template>
