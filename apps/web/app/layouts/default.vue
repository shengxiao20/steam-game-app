<script setup lang="ts">
const { user, logout } = useAuth();
const { pending, message, execute } = useAction();
</script>

<template>
  <div class="site-shell">
    <a class="skip-link" href="#main">跳到正文</a>
    <header class="site-header">
      <NuxtLink class="brand" to="/" aria-label="Game Commons 首页"><span class="brand-mark">G</span><span>GAME <strong>COMMONS</strong></span></NuxtLink>
      <nav aria-label="主导航">
        <NuxtLink to="/">游戏目录</NuxtLink>
        <template v-if="user">
          <span class="account-name">{{ user.username }}<span v-if="user.role === 'admin'" class="tag">管理员</span></span>
          <button class="button subtle small" :disabled="pending" @click="execute(logout)">退出</button>
        </template>
        <template v-else><NuxtLink to="/login">登录</NuxtLink><NuxtLink class="button small" to="/register">注册</NuxtLink></template>
      </nav>
    </header>
    <p v-if="message" class="alert container" role="alert">{{ message }}</p>
    <main id="main" class="container"><slot /></main>
    <footer class="site-footer container"><span>GAME COMMONS · 让游戏有自己的讨论空间</span><span>游戏信息来自 CSV 数据集，非 Steam 实时数据。本站与 Valve 无隶属关系。</span></footer>
  </div>
</template>
