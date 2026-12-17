import { test, before, after } from 'node:test';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { temporaryDatabase } from '../server/temporary.js';
import { openStore } from '../server/store.js';
import { makeApp } from '../server/app.js';

let db, store, server, base;
before(async () => {
  // This suite always uses an isolated mongod. It never reads MONGODB_URI.
  db = await temporaryDatabase();
  store = await openStore(db.getUri('relay_test'));
  server = makeApp(store).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port + '/api/incidents';
});
after(async () => {
  server?.close();
  await store?.close();
  await db?.stop();
});
async function request(path = '', body) {
  const res = await fetch(
    base + path,
    body === undefined
      ? {}
      : {
          method: 'POST',
          body: typeof body === 'string' ? body : JSON.stringify(body),
          headers: { 'Content-Type': 'application/json' },
        },
  );
  assert.match(res.headers.get('content-type'), /json/);
  return { status: res.status, data: await res.json() };
}
const example = {
  title: 'Search interrupted',
  failures: ['search'],
  owner: 'Tester',
  note: 'Routes missing.',
};

test('startup is idempotent and summaries omit event history', async () => {
  const second = await openStore(db.getUri('relay_test'));
  await second.close();
  const { data } = await request();
  assert.equal(data.length, 3);
  assert.equal(data[0].id, 'INC-1042');
  assert.ok(data.every((row) => !('events' in row) && !('_id' in row)));
});

test('bad input stays out of MongoDB and API errors have useful status codes', async () => {
  for (const body of ['{', { ...example, failures: ['unknown'] }, { ...example, owner: ' ' }]) {
    assert.equal((await request('', body)).status, 400);
  }
  assert.equal((await request('', { ...example, note: 'a'.repeat(13000) })).status, 413);
  assert.equal((await fetch(base, { method: 'POST', body: 'text' })).status, 415);
  assert.equal((await request('/bogus')).status, 400);
  assert.equal((await request('/INC-0000')).status, 404);
  assert.equal((await request()).data.length, 3);
});

test('create, hand off, monitor, resolve, reject late edits and read through a new connection', async () => {
  const created = await request('', example);
  assert.equal(created.status, 201);
  const path = '/' + created.data.id;
  assert.equal((await request(path)).data.title, example.title);
  const events = path + '/events';
  const update = {
    failures: [],
    owner: 'Next responder',
    phase: 'Resolved',
    note: 'Verified both test routes.',
    version: 1,
  };
  assert.equal((await request(events, update)).status, 400);
  const monitoring = await request(events, { ...update, phase: 'Monitoring' });
  assert.equal(monitoring.data.owner, update.owner);
  const resolved = await request(events, { ...update, version: 2 });
  assert.equal(resolved.status, 201);
  assert.equal((await request(events, { ...update, version: 3 })).status, 409);
  const second = await openStore(db.getUri('relay_test'));
  try {
    const saved = await second.get(created.data.id);
    assert.deepEqual(
      saved.events.map((e) => e.phase),
      ['Investigating', 'Monitoring', 'Resolved'],
    );
    assert.equal(saved.version, 3);
  } finally {
    await second.close();
  }
});

test('two simultaneous responders get one successful write and one conflict', async () => {
  const { data } = await request('', example);
  const path = '/' + data.id;
  const results = await Promise.all(
    ['Asha', 'Mira'].map((owner) =>
      request(path + '/events', {
        owner,
        phase: 'Mitigating',
        note: 'Rebuilding index.',
        failures: ['search'],
        version: 1,
      }),
    ),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  const row = (await request(path)).data;
  assert.equal(row.events.length, 2);
  assert.equal(row.version, 2);
  assert.equal(row.owner, results.find((r) => r.status === 201).data.owner);
});

test('a partial recovery persists only confirmed services and retains the earlier snapshot', async () => {
  const { data } = await request('', { ...example, failures: ['seats', 'queue'] });
  const path = '/' + data.id;
  const update = {
    failures: ['queue'],
    owner: 'Tester',
    phase: 'Mitigating',
    note: 'Confirmed a seat hold.',
    version: 1,
  };
  const result = await request(path + '/events', update);
  assert.equal(result.status, 201);
  const saved = (await request(path)).data;
  assert.deepEqual(saved.failures, ['queue']);
  assert.deepEqual(
    saved.events.map((e) => e.failures),
    [['seats', 'queue'], ['queue']],
  );
});
