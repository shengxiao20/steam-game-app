export default defineNitroPlugin(() => {
  const origin = useRuntimeConfig().apiOrigin;
  if (!origin) throw new Error('NUXT_API_ORIGIN is required');
  const url = new URL(origin);
  if (url.origin !== origin || url.protocol !== 'http:' || url.hostname !== '127.0.0.1') {
    throw new Error('NUXT_API_ORIGIN must be an HTTP origin on 127.0.0.1 without a trailing slash');
  }
});
