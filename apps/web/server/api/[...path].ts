import { clientAddress } from '#shared/utils/client-address';

export default defineEventHandler((event) => {
  const origin = useRuntimeConfig(event).apiOrigin;
  const ip = clientAddress(event, import.meta.dev);
  // Override client-supplied forwarding headers. Nest trusts only this loopback proxy.
  return proxyRequest(event, `${origin}${event.path}`, {
    headers: { 'x-forwarded-for': ip, 'x-forwarded-host': getRequestHost(event), 'x-forwarded-proto': getRequestProtocol(event, { xForwardedProto: false }) },
  });
});
