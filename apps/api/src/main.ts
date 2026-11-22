import { createApp } from './app';
import { readConfig } from './config';

async function main() {
  const config = readConfig(process.env);
  const app = await createApp(config);
  app.enableShutdownHooks();
  await app.listen(config.port, config.host);
  console.log(`API listening at http://${config.host}:${config.port}/api`);
}
void main();
