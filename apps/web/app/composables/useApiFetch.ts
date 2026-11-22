import { clientAddress } from '#shared/utils/client-address';

// SSR uses a real HTTP request to Nest. Browsers use the same-origin Nuxt proxy.
// This avoids treating Nitro's in-process requests as network clients.
export const useApiFetch = createUseFetch(() => {
  if (import.meta.server) {
    const event = useRequestEvent();
    if (!event) throw new Error('SSR request event is missing');
    const ip = clientAddress(event, import.meta.dev);
    return {
      baseURL: useRuntimeConfig().apiOrigin,
      headers: { ...useRequestHeaders(['cookie']), 'x-forwarded-for': ip },
    };
  }
  return {};
});
