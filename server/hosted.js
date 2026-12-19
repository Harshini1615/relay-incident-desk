import { MongoClient } from 'mongodb';
import { spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { mkdtemp, rm, copyFile, chmod, access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { makeApp } from './app.js';
import { publicAccess, workspaces } from './workspace.js';

// One temporary MongoDB server per warm function instance, bound to loopback.
// An explicitly provisioned hosted database can replace it without a client change.
export async function startDatabase({ uri, binary, onExit = () => {} }) {
  let child, folder, client;
  const local = !uri;
  async function close() {
    await client?.close();
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      child.ref();
      const done = once(child, 'exit');
      child.kill('SIGTERM');
      await done;
    }
    if (folder) await rm(folder, { recursive: true, force: true });
  }
  try {
    if (local) {
      folder = await mkdtemp(join(tmpdir(), 'relay-'));
      const port = randomInt(23000, 31000);
      uri = 'mongodb://127.0.0.1:' + port + '/relay_demo?directConnection=true';
      try {
        await access(binary, constants.X_OK);
      } catch {
        const executable = join(folder, 'mongod');
        await copyFile(binary, executable);
        await chmod(executable, 0o700);
        binary = executable;
      }
      child = spawn(binary, [
        '--dbpath', folder, '--bind_ip', '127.0.0.1', '--port', String(port),
        '--nounixsocket', '--wiredTigerCacheSizeGB', '0.25',
        '--setParameter', 'diagnosticDataCollectionEnabled=false',
        '--quiet',
      ], { stdio: ['ignore', 'ignore', 'inherit'] });
      child.once('exit', onExit);
      await once(child, 'spawn');
      child.unref();
    }
    client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 8000, connectTimeoutMS: 4500, maxPoolSize: 5, maxIdleTimeMS: 25000,
    });
    await client.connect();
    const sessions = await workspaces(client.db('relay_demo'));
    return { sessions, close };
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
}

let ready;
async function getDatabase() {
  if (!ready) {
    const pending = startDatabase({
      uri: process.env.RELAY_MONGODB_URI,
      binary: join(process.cwd(), 'runtime', 'mongod'),
      onExit: () => {
        if (ready === pending) ready = undefined;
        pending.then(db => db.close()).catch(() => {});
      },
    });
    ready = pending;
    pending.catch(() => {
      if (ready === pending) ready = undefined;
    });
  }
  return (await ready).sessions;
}

export function hostedApp(database = getDatabase) {
  const app = makeApp(null, publicAccess(database));
  // Use a single function so all operations share the same database client.
  return function handle(req, res) {
    const path = new URL(req.url, 'https://relay.invalid').searchParams.get('path') || '';
    if (path === 'reset') req.url = '/api/reset';
    else if (/^(?:\/INC-[0-9A-F]{4,8}(?:\/events)?)?$/.test(path)) req.url = '/api/incidents' + path;
    else req.url = '/api/invalid';
    return app(req, res);
  };
}

export const handler = hostedApp();
