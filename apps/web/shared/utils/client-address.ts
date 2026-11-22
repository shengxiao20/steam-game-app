import { getRequestHeader, getRequestIP, type H3Event } from 'h3';

export const CLIENT_ADDRESS_HEADER = 'x-steam-forum-client-ip';

export function clientAddress(event: H3Event, development: boolean): string {
  // The Nuxt dev listener replaces this header before its Unix-socket proxy.
  // The production HTTP server ignores that header and all forwarded IPs.
  const ip = development
    ? getRequestHeader(event, CLIENT_ADDRESS_HEADER)
    : getRequestIP(event, { xForwardedFor: false });
  if (!ip) throw new Error('Request client IP is missing');
  return ip;
}
