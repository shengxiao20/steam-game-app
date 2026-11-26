import { defineEventHandler, type H3Event } from 'h3';
import { addDevServerHandler, defineNuxtModule } from 'nuxt/kit';
import { CLIENT_ADDRESS_HEADER } from '../shared/utils/client-address';

export function attachClientAddress(event: H3Event): void {
  const ip = event.node.req.socket.remoteAddress;
  if (!ip) throw new Error('Dev client IP is missing');
  event.node.req.headers[CLIENT_ADDRESS_HEADER] = ip;
}

export default defineNuxtModule({
  meta: { name: 'forum-client-address' },
  setup() {
    // Run before the Unix-socket proxy, including requests queued during startup.
    addDevServerHandler({ handler: defineEventHandler(attachClientAddress) });
  },
});
