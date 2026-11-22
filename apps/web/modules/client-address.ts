import type { IncomingMessage } from 'node:http';
import { defineNuxtModule } from 'nuxt/kit';
import { CLIENT_ADDRESS_HEADER } from '../shared/utils/client-address';

export default defineNuxtModule({
  meta: { name: 'forum-client-address' },
  setup(_options, nuxt) {
    nuxt.hook('listen', (server) => {
      function attachClientAddress(request: IncomingMessage) {
        const ip = request.socket.remoteAddress;
        if (!ip) throw new Error('Dev client IP is missing');
        request.headers[CLIENT_ADDRESS_HEADER] = ip;
      }
      server.prependListener('request', attachClientAddress);
      nuxt.hook('close', () => { server.removeListener('request', attachClientAddress); });
    });
  },
});
