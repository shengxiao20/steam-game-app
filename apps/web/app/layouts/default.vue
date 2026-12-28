<script setup lang="ts">
const { user, logout } = useAuth();
const { pending, message, execute } = useAction();
</script>

<template>
  <div class="site-shell">
    <a class="skip-link" href="#main">跳到正文</a>
    <header class="site-header">
      <div class="header-inner">
        <NuxtLink class="brand" to="/" aria-label="Game Commons 首页">
          <span class="brand-mark"><AppIcon name="library" :size="18" /></span>
          <span>GAME <strong>COMMONS</strong></span>
        </NuxtLink>
        <nav aria-label="主导航">
          <NuxtLink class="nav-item catalogue-nav" to="/"><AppIcon name="library" :size="15" />游戏目录</NuxtLink>
          <NuxtLink class="nav-item" to="/library">我的游戏库</NuxtLink>
          <NuxtLink class="nav-item" to="/seckill">限量秒杀</NuxtLink>
          <template v-if="user">
            <span class="account-name">
              <AppIcon name="user" :size="15" />
              <span class="account-label" :title="user.username">{{ user.username }}</span>
              <span v-if="user.role === 'admin'" class="tag">管理员</span>
            </span>
            <button class="button subtle small" :disabled="pending" @click="execute(logout)"><AppIcon name="log-out" :size="15" />退出</button>
          </template>
          <template v-else>
            <NuxtLink class="nav-item" to="/login">登录</NuxtLink>
            <NuxtLink class="button small" to="/register">注册</NuxtLink>
          </template>
        </nav>
      </div>
    </header>
    <p v-if="message" class="alert container" role="alert">{{ message }}</p>
    <main id="main" class="container"><slot /></main>
  </div>
</template>
