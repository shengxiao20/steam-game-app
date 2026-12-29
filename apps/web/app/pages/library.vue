<script setup lang="ts">
const { user } = useAuth();
const route = useRoute();
const tabs = { owned: '已拥有', wishlist: '愿望单', favorite: '我的收藏', rated: '已评分', history: '最近浏览', ignored: '不感兴趣', recommendations: '为我推荐' };
const tab = computed(() => typeof route.query.tab === 'string' && Object.hasOwn(tabs,route.query.tab) ? route.query.tab : 'owned');
useHead({ title: '我的游戏库 · Game Commons' });
watchEffect(() => {
  if (import.meta.client && !user.value) navigateTo('/login?next=library', { replace: true });
});
</script>

<template>
  <section v-if="user" :key="user.id">
    <div class="hero">
      <h1>我的游戏库</h1>
      <p>管理游玩进度、评分和私人笔记。<NuxtLink to="/">去游戏目录添加 →</NuxtLink></p>
    </div>
    <nav class="lib-tabs" aria-label="游戏库分类">
      <NuxtLink v-for="(label, key) in tabs" :key="key" :to="{ path:'/library', query:{tab:key} }"
        :aria-current="tab === key ? 'page' : undefined">{{ label }}</NuxtLink>
    </nav>
    <LibrarySuggestions v-if="tab === 'recommendations'" />
    <LibraryList v-else :key="tab" :tab="tab" />
  </section>
</template>
