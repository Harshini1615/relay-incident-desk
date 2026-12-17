// Launch an isolated, real MongoDB process for the demo and integration tests.
import { MongoMemoryServer } from 'mongodb-memory-server-core';

export function temporaryDatabase() {
  const args = process.platform === 'win32' ? [] : ['--nounixsocket'];
  return MongoMemoryServer.create({ binary: { version: '7.0.24' }, instance: { args } });
}
