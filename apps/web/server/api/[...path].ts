export default defineEventHandler((event) => {
  const origin = useRuntimeConfig(event).apiOrigin;
  const ip = getRequestIP(event, { xForwardedFor: false });
  if (!ip) throw createError({ statusCode: 500, statusMessage: 'Request client IP is missing' });
  // Override client-supplied forwarding headers. Nest trusts only this loopback proxy.
  return proxyRequest(event, `${origin}${event.path}`, {
    headers: { 'x-forwarded-for': ip, 'x-forwarded-host': getRequestHost(event), 'x-forwarded-proto': getRequestProtocol(event) },
  });
});
