<script setup lang="ts">
import type { Session } from '@steam-forum/contracts';
const props = defineProps<{ mode: 'login' | 'register' }>();
const { user } = useAuth();
const { pending, message, execute } = useAction();
const route = useRoute();
const username = ref('');
const password = ref('');
const label = computed(() => props.mode === 'login' ? '登录' : '创建账号');
async function submit() {
  await execute(async () => {
    const session = await $fetch<Session>(`/api/auth/${props.mode}`, { method: 'POST', body: { username: username.value, password: password.value } });
    if (!session.user) throw new Error('Authentication response is missing the user');
    user.value = session.user;
    await navigateTo(route.query.next === 'library' ? '/library' : '/');
  });
}
</script>

<template>
  <section class="auth-page panel">
    <span class="auth-symbol"><AppIcon name="user" :size="22" /></span>
    <h1>{{ label }}</h1>
    <p class="muted">{{ mode === 'register' ? '创建账号，参与游戏讨论。' : '登录后参与游戏讨论。' }}</p>
    <form class="stack" @submit.prevent="submit">
      <label>用户名<span class="input-control"><AppIcon name="user" :size="16" /><input v-model="username" name="username" autocomplete="username" required minlength="3" maxlength="24" pattern="[a-zA-Z0-9_]{3,24}" placeholder="3–24 位英文字母、数字或下划线" :disabled="pending"></span></label>
      <label>密码<span class="input-control"><AppIcon name="lock" :size="16" /><input v-model="password" name="password" type="password" :autocomplete="mode === 'register' ? 'new-password' : 'current-password'" required minlength="12" maxlength="128" placeholder="12–128 个字符" :disabled="pending"></span></label>
      <p v-if="message" class="alert" role="alert">{{ message }}</p>
      <button class="button" :disabled="pending">{{ pending ? '正在提交…' : label }}<AppIcon name="chevron-right" :size="16" /></button>
    </form>
    <p class="auth-switch"><template v-if="mode === 'login'">还没有账号？<NuxtLink to="/register">注册</NuxtLink></template><template v-else>已有账号？<NuxtLink to="/login">登录</NuxtLink></template></p>
  </section>
</template>
