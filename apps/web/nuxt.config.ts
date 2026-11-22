import clientAddressModule from './modules/client-address';

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  modules: [clientAddressModule],
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  typescript: { strict: true },
  runtimeConfig: { apiOrigin: '' },
  app: { head: {
    title: 'Game Commons · 游戏论坛',
    htmlAttrs: { lang: 'zh-CN' },
    meta: [{ name: 'description', content: '浏览 Steam 数据集，为每一款游戏建立讨论。' }],
  } },
});
