import type { Session, User } from '@steam-forum/contracts';

export function useAuth() {
  const user = useState<User | null>('auth-user', () => null);
  async function initialize() {
    const { data, error } = await useApiFetch<Session>('/api/auth/session', { key: 'auth-session' });
    if (error.value) throw createError(error.value);
    if (!data.value) throw createError({ statusCode: 502, statusMessage: 'Session response is missing' });
    user.value = data.value.user;
  }
  async function logout() {
    await $fetch('/api/auth/logout', { method: 'POST' });
    user.value = null;
  }
  return { user, initialize, logout };
}
