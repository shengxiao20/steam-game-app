// SSR uses a real HTTP request to Nest. Browsers use the same-origin Nuxt proxy.
// This avoids treating Nitro's in-process requests as network clients.
export const useApiFetch = createUseFetch(() => {
  if (import.meta.server) {
    const event = useRequestEvent();
    if (!event) throw new Error('SSR request event is missing');
    const ip = event.node.req.socket.remoteAddress;
    if (!ip) throw new Error('SSR client IP is missing');
    return {
      baseURL: useRuntimeConfig().apiOrigin,
      headers: { ...useRequestHeaders(['cookie']), 'x-forwarded-for': ip },
    };
  }
  return {};
});
