import express from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeApp } from './app.js';
import { openStore } from './store.js';

const dev = process.argv.includes('--dev');
const demo = process.argv.includes('--demo') || process.env.RELAY_DEMO === '1';
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
let temporary, store, vite, http;
async function close() {
  http?.close();
  await vite?.close();
  await store?.close();
  await temporary?.stop();
}

async function main() {
  if (!dev && !existsSync(dist + 'index.html')) throw new Error('Run npm run build before npm start.');
  let uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/relay';
  if (demo) {
    const { temporaryDatabase } = await import('./temporary.js');
    temporary = await temporaryDatabase();
    uri = temporary.getUri('relay_demo');
    console.log('Temporary MongoDB. Changes last until this process stops.');
  }
  store = await openStore(uri);
  const app = makeApp(store);
  if (dev) {
    const { createServer } = await import('vite');
    vite = await createServer({ server: { middlewareMode: true, hmr: false } });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(dist));
  }
  http = app.listen(port, host, () => console.log('Relay: http://' + host + ':' + port));
  http.on('error', async (error) => {
    console.error('Unable to listen:', error.code);
    await close();
    process.exitCode = 1;
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, close);
}

main().catch(async (error) => {
  console.error(
    'Startup failed:',
    error.name,
    error.code || '',
    'Check MongoDB and your build. See the troubleshooting section of README.md.',
  );
  await close();
  process.exitCode = 1;
});
